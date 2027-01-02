import { Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { db } from '~/server/db';
import { pgTimeZone } from '~/server/pgTimeZone';
import { isValidTimeZone } from '~/utils/recurrence';
import { callerMembership, knownPhotosFor, withMemberImage } from './images';
import {
  MAX_STATS_END,
  STATS_PERIODS,
  STATS_SECTIONS,
  type StatsPeriod,
  type StatsRange,
  type StatsRow,
  type StatsSection,
  type StatsView,
  addDays,
  buildStatsView,
  daysBetween,
  isDayKey,
  localToday,
  sectionCategories,
  sectionTotals,
  statsRange,
} from '~/utils/stats';

const day = z.string().refine(isDayKey, 'Expected a date as YYYY-MM-DD');
const currency = z.string().min(1).max(10);
const timeZone = z.string().max(100).refine(isValidTimeZone);

export const statsInput = z.object({
  timeZone,
  period: z.enum(STATS_PERIODS),
  /** Any day in the period. Omitted: today. */
  date: day.optional(),
  /** Omitted: the currency used most in this group, or by you. */
  currency: currency.optional(),
});

export const statsExpensesInput = z.object({
  timeZone,
  currency,
  from: day,
  /** Exclusive. Only this boundary may fall after the last four-digit date. */
  to: z.union([day, z.literal(MAX_STATS_END)]),
  /** All-time drill-downs still respect the list limit. */
  all: z.literal(true).optional(),
  section: z.enum(STATS_SECTIONS).optional(),
  /** Group stats only: list every expense (`spent`) or the ones you have a share in. */
  mode: z.enum(['spent', 'share']).default('spent'),
});

type Scope = { userId: number; groupId?: number };

/**
 * Your share of an expense: what you paid minus your net credit. The same as balances: a
 * participant's `amount` is paid minus share, and single-payer expenses leave `paid` null.
 */
const PAID = Prisma.sql`COALESCE(p.paid, CASE WHEN e."paidBy" = p."userId" THEN e.amount ELSE 0 END)::bigint`;
// In bigint before subtracting: both columns are int4, and paid − net can be just outside it.
const SHARE = Prisma.sql`(${PAID} - p.amount)`;
const COUNTED = Prisma.sql`e."deletedAt" IS NULL AND NOT e."scheduled"
  AND e."splitType"::text NOT IN ('SETTLEMENT', 'CURRENCY_CONVERSION')`;
const localDay = (tz: Prisma.Sql) =>
  Prisma.sql`(e."expenseDate" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date`;
/** Local midnight of `day` as the stored UTC timestamp, so the date filter stays a range. */
const utcBound = (tz: Prisma.Sql, value: string) =>
  Prisma.sql`((${value}::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC')`;
const dateRange = (tz: Prisma.Sql, from: string, to: string) =>
  Prisma.sql`AND e."expenseDate" >= ${utcBound(tz, from)} AND e."expenseDate" < ${utcBound(tz, to)}`;
const periodFilter = (tz: Prisma.Sql, range: StatsRange) =>
  range.compare ? dateRange(tz, range.start, range.end) : Prisma.empty;

/**
 * Group scope: every expense of the group, with your participant row when you have one.
 * Personal scope: expenses you have a non-zero share in, in groups and with friends.
 */
const scopeFrom = ({ userId, groupId }: Scope) =>
  undefined === groupId
    ? Prisma.sql`FROM "Expense" e JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
        WHERE p."userId" = ${userId} AND ${SHARE} <> 0 AND ${COUNTED}`
    : Prisma.sql`FROM "Expense" e
        LEFT JOIN "ExpenseParticipant" p ON p."expenseId" = e.id AND p."userId" = ${userId}
        WHERE e."groupId" = ${groupId} AND ${COUNTED}`;

const sectionFilter = (section: StatsSection | undefined) => {
  if (!section) return Prisma.empty;
  if ('general' !== section) {
    return Prisma.sql`AND e.category IN (${Prisma.join(sectionCategories(section))})`;
  }
  const others = STATS_SECTIONS.filter((s) => 'general' !== s).flatMap(sectionCategories);
  return Prisma.sql`AND e.category NOT IN (${Prisma.join(others)})`;
};

type CurrencyUse = { currency: string; count: number; first: string; last: string };

const currencyUse = ({ userId, groupId }: Scope, tz: Prisma.Sql) =>
  db.$queryRaw<CurrencyUse[]>`
    SELECT e.currency, COUNT(*)::int AS count,
           MIN(${localDay(tz)})::text AS first, MAX(${localDay(tz)})::text AS last
    ${scopeFrom({ userId, groupId })}
    GROUP BY e.currency
    ORDER BY count DESC, e.currency`;

type DayRow = {
  currency: string;
  day: string;
  category: string;
  spent: bigint;
  spentCount: number;
  share: bigint;
  shareCount: number;
};

const dayRows = (scope: Scope, tz: Prisma.Sql, dates: Prisma.Sql) =>
  db.$queryRaw<DayRow[]>`
    SELECT e.currency, ${localDay(tz)}::text AS day, e.category,
           SUM(e.amount)::bigint AS spent, COUNT(*)::int AS "spentCount",
           COALESCE(SUM(${SHARE}), 0)::bigint AS share,
           (COUNT(*) FILTER (WHERE ${SHARE} <> 0))::int AS "shareCount"
    ${scopeFrom(scope)} ${dates}
    GROUP BY 1, 2, 3`;

type ExpenseRow = {
  id: string;
  name: string;
  category: string;
  amount: number;
  share: bigint;
  day: string;
  hasReceipt: boolean;
  groupId: number | null;
  groupName: string | null;
  paidBy: number;
  payerName: string | null;
  payerEmail: string | null;
  multiPayer: boolean;
  splitType: string;
};

const MEASURE = { spent: Prisma.sql`e.amount`, share: Prisma.sql`COALESCE(${SHARE}, 0)` };

const expenseRows = ({
  scope,
  tz,
  currency,
  dates,
  section,
  measure,
  order,
  limit,
}: {
  scope: Scope;
  tz: Prisma.Sql;
  currency: string;
  dates: Prisma.Sql;
  section?: StatsSection;
  measure: 'spent' | 'share';
  order: 'date' | 'amount';
  limit: number;
}) =>
  db.$queryRaw<ExpenseRow[]>`
    SELECT e.id, e.name, e.category, e.amount, COALESCE(${SHARE}, 0)::bigint AS share,
           ${localDay(tz)}::text AS day, e."fileKey" IS NOT NULL AS "hasReceipt",
           e."groupId", g.name AS "groupName", e."paidBy", u.name AS "payerName",
           u.email AS "payerEmail", e."splitType"::text AS "splitType",
           payer.paid IS NOT NULL AS "multiPayer"
    FROM (SELECT e.* ${scopeFrom(scope)}
            AND e.currency = ${currency} ${dates} ${sectionFilter(section)}
            ${'share' === measure && undefined !== scope.groupId ? Prisma.sql`AND COALESCE(${SHARE}, 0) <> 0` : Prisma.empty}
         ) AS e
    LEFT JOIN "ExpenseParticipant" p ON p."expenseId" = e.id AND p."userId" = ${scope.userId}
    -- Expenses paid by several people store what everyone paid, the main payer included.
    LEFT JOIN "ExpenseParticipant" payer ON payer."expenseId" = e.id AND payer."userId" = e."paidBy"
    LEFT JOIN "Group" g ON g.id = e."groupId"
    JOIN "User" u ON u.id = e."paidBy"
    ORDER BY ${'amount' === order ? Prisma.sql`${MEASURE[measure]} DESC,` : Prisma.empty}
             e."expenseDate" DESC, e."createdAt" DESC
    LIMIT ${limit}`;

const toExpense = (row: ExpenseRow) => ({
  id: row.id,
  name: row.name,
  category: row.category,
  amount: BigInt(row.amount),
  share: row.share,
  day: row.day,
  hasReceipt: row.hasReceipt,
  groupId: row.groupId,
  groupName: row.groupName,
  payer: row.multiPayer ? null : { id: row.paidBy, name: row.payerName, email: row.payerEmail },
});

export type StatsExpense = ReturnType<typeof toExpense>;

/** The biggest expense in a section and range: what drove a change. */
const driverOf = async (
  scope: Scope,
  tz: Prisma.Sql,
  currency: string,
  view: StatsView,
  range: StatsRange,
  measure: 'spent' | 'share',
) => {
  const change = view.change;
  if (!range.compare || !change?.section || 0n === change.delta) return null;
  const [from, to] =
    0n < change.delta
      ? [range.start, addDays(range.today, 1) < range.end ? addDays(range.today, 1) : range.end]
      : [range.compare.start, range.compare.end];
  const [row] = await expenseRows({
    scope,
    tz,
    currency,
    dates: dateRange(tz, from, to),
    section: change.section,
    measure,
    order: 'amount',
    limit: 1,
  });
  return row ? toExpense(row) : null;
};

const toRows = (
  rows: DayRow[],
  currency: string,
  measure: 'spent' | 'share',
  period: StatsPeriod,
): StatsRow[] =>
  rows
    .filter((row) => row.currency === currency)
    .map((row) => ({
      day: row.day,
      category: row.category,
      amount: 'spent' === measure ? row.spent : row.share,
      count: 'spent' === measure ? row.spentCount : row.shareCount,
    }))
    // Both All charts need the same years, including years where only others spent.
    .filter(({ amount, count }) => 'all' === period || 0n !== amount || 0 < count);

/** The busiest day is still a day when All condenses several years into a few bars. */
const dailyTotals = (rows: StatsRow[]) => {
  const days = new Map<string, { key: string; count: number; total: bigint }>();
  rows.forEach(({ day, count, amount }) => {
    const unit = days.get(day) ?? { key: day, count: 0, total: 0n };
    unit.count += count;
    unit.total += amount;
    days.set(day, unit);
  });
  return [...days.values()];
};

const highlightsOf = async (
  period: StatsPeriod,
  scope: Scope,
  tz: Prisma.Sql,
  currency: string,
  view: StatsView,
  range: StatsRange,
  measure: 'spent' | 'share',
  rows: StatsRow[],
) => {
  const counted = 'all' === period ? dailyTotals(rows) : view.buckets;
  const busiest = counted.reduce<(typeof counted)[number] | null>((best, bucket) => {
    if (!bucket.count) return best;
    if (!best || bucket.count > best.count) return bucket;
    return bucket.count === best.count && bucket.key < best.key ? bucket : best;
  }, null);
  const common = [...view.sections].sort((a, b) => b.count - a.count)[0] ?? null;
  const [[biggest], [receipts]] = await Promise.all([
    expenseRows({
      scope,
      tz,
      currency,
      dates: periodFilter(tz, range),
      measure,
      order: 'amount',
      limit: 1,
    }),
    db.$queryRaw<{ count: number }[]>`
      SELECT COUNT(*)::int AS count ${scopeFrom(scope)}
        AND e.currency = ${currency} ${periodFilter(tz, range)}
        AND e."fileKey" IS NOT NULL
        ${'share' === measure ? Prisma.sql`AND COALESCE(${SHARE}, 0) <> 0` : Prisma.empty}`,
  ]);
  // Months the count is spread over: full months, plus the elapsed part of the current one.
  const months = view.buckets.reduce((sum, bucket) => {
    if ('past' === bucket.state) return sum + 1;
    if ('current' !== bucket.state) return sum;
    const [y = 0, m = 1] = bucket.key.split('-').map(Number);
    const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return sum + Number(range.today.slice(8, 10)) / length;
  }, 0);
  return {
    count: view.count,
    withReceipts: receipts?.count ?? 0,
    perMonth: 'year' === period && 0 < months ? Math.round(view.count / months) : null,
    /** The month (year) or day (week, month) with the most expenses. */
    busiest: busiest ? { key: busiest.key, count: busiest.count, total: busiest.total } : null,
    mostCommon: common ? { section: common.section, count: common.count } : null,
    biggest: biggest ? toExpense(biggest) : null,
  };
};

const pickCurrency = (uses: CurrencyUse[], wanted: string | undefined) =>
  uses.find(({ currency }) => currency === wanted) ?? uses[0] ?? null;

/** Totals of the period in the currencies not shown, for "you also spent …". */
const otherCurrencies = (
  rows: DayRow[],
  range: StatsRange,
  shown: string,
  measure: 'spent' | 'share',
) => {
  const totals = new Map<string, bigint>();
  rows
    .filter(
      ({ currency, day }) =>
        currency !== shown && (!range.compare || (range.start <= day && day < range.end)),
    )
    .forEach((row) =>
      totals.set(
        row.currency,
        (totals.get(row.currency) ?? 0n) + ('spent' === measure ? row.spent : row.share),
      ),
    );
  return [...totals]
    .filter(([, amount]) => 0n !== amount)
    .map(([currency, amount]) => ({ currency, amount }));
};

const baseOf = async (scope: Scope, input: z.infer<typeof statsInput>) => {
  const today = localToday(input.timeZone);
  const calendar =
    'all' === input.period ? null : statsRange(input.period, input.date ?? today, today);
  const zone = await pgTimeZone(input.timeZone);
  const [uses, rows] = await Promise.all([
    currencyUse(scope, zone),
    dayRows(
      scope,
      zone,
      calendar ? dateRange(zone, calendar.compare.start, calendar.end) : Prisma.empty,
    ),
  ]);
  const chosen = pickCurrency(uses, input.currency);
  // Both group measures share the chosen currency's span, even on days with no personal share.
  const range: StatsRange = calendar ?? {
    start: chosen?.first ?? today,
    end: chosen ? addDays(chosen.last, 1) : today,
    today,
    current: false,
    compare: null,
  };
  return { today, range, uses, rows, chosen, zone };
};

const viewWithDriver = async (
  scope: Scope,
  input: z.infer<typeof statsInput>,
  base: Awaited<ReturnType<typeof baseOf>>,
  measure: 'spent' | 'share',
) => {
  const { range, rows, chosen } = base;
  if (!chosen) return null;
  const measured = toRows(rows, chosen.currency, measure, input.period);
  const view = buildStatsView({
    period: input.period,
    range,
    rows: measured,
    firstDay: chosen.first,
  });
  const [driver, highlights] = await Promise.all([
    driverOf(scope, base.zone, chosen.currency, view, range, measure),
    undefined !== scope.groupId
      ? highlightsOf(
          input.period,
          scope,
          base.zone,
          chosen.currency,
          view,
          range,
          measure,
          measured,
        )
      : null,
  ]);
  return {
    ...view,
    driver,
    highlights,
    otherCurrencies: otherCurrencies(rows, range, chosen.currency, measure),
  };
};

const periodInfo = (period: StatsPeriod, base: Awaited<ReturnType<typeof baseOf>>) => ({
  period,
  start: base.range.start,
  end: base.range.end,
  today: base.today,
  current: base.range.current,
  compare: base.range.compare,
  currency: base.chosen?.currency ?? null,
  currencies: base.uses.map(({ currency, count }) => ({ currency, count })),
  /** The first expense in any currency, so the app knows how far back to go. */
  firstDay: base.uses.reduce<string | null>(
    (first, use) => (null === first || use.first < first ? use.first : first),
    null,
  ),
  hasNext: 'all' !== period && !base.range.current && base.range.end <= base.today,
});

/** Group stats. Callers must have passed groupProcedure (membership). */
export const getGroupStats = async (
  { groupId, userId }: { groupId: number; userId: number },
  input: z.infer<typeof statsInput>,
) => {
  const scope = { groupId, userId };
  const base = await baseOf(scope, input);
  const { range, chosen } = base;
  const [spent, share, members, bills] = await Promise.all([
    viewWithDriver(scope, input, base, 'spent'),
    viewWithDriver(scope, input, base, 'share'),
    chosen ? whoPaid(scope, base.zone, chosen.currency, range) : [],
    chosen
      ? expenseRows({
          scope,
          tz: base.zone,
          currency: chosen.currency,
          dates: periodFilter(base.zone, range),
          measure: 'spent',
          order: 'amount',
          limit: 3,
        }).then((rows) => rows.map(toExpense))
      : [],
  ]);
  return { ...periodInfo(input.period, base), spent, share, members, bills };
};

/** Who paid at the till against their own share, over the period. */
const whoPaid = async (
  { groupId, userId: callerId }: { groupId: number; userId: number },
  tz: Prisma.Sql,
  currency: string,
  range: StatsRange,
) => {
  const rows = await db.$queryRaw<{ userId: number; paid: bigint; share: bigint }[]>`
    SELECT p."userId", SUM(${PAID})::bigint AS paid, SUM(${SHARE})::bigint AS share
    FROM "Expense" e JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
    WHERE e."groupId" = ${groupId} AND ${COUNTED} AND e.currency = ${currency}
      ${periodFilter(tz, range)}
    GROUP BY p."userId"
    HAVING SUM(${PAID}) <> 0 OR SUM(${SHARE}) <> 0`;
  const users = await db.user.findMany({
    where: { id: { in: rows.map(({ userId }) => userId) } },
    select: { id: true, name: true, email: true, image: true },
  });
  const show = await knownPhotosFor(callerId, users);
  const byId = new Map(users.map((user) => [user.id, show(user)]));
  return rows
    .map(({ userId, paid, share }) => ({
      user: byId.get(userId) ?? { id: userId, name: null, email: null, image: null },
      paid,
      share,
    }))
    .sort((a, b) => (a.paid === b.paid ? a.user.id - b.user.id : a.paid < b.paid ? 1 : -1));
};

/** Your share across groups and friends. */
export const getPersonalStats = async (userId: number, input: z.infer<typeof statsInput>) => {
  const scope = { userId };
  const base = await baseOf(scope, input);
  const { range, chosen } = base;
  const [share, circles] = await Promise.all([
    viewWithDriver(scope, input, base, 'share'),
    chosen ? circlesOf(userId, base.zone, chosen.currency, range) : [],
  ]);
  return { ...periodInfo(input.period, base), share, circles };
};

/** Your share by group, and by friend for expenses outside groups. */
const circlesOf = async (userId: number, tz: Prisma.Sql, currency: string, range: StatsRange) => {
  const rows = await db.$queryRaw<
    {
      groupId: number | null;
      friendId: number | null;
      category: string;
      amount: bigint;
      count: number;
    }[]
  >`
    SELECT e."groupId",
           CASE WHEN e."groupId" IS NULL THEN (
             SELECT CASE WHEN COUNT(*) = 1 THEN MIN(o."userId") END
             FROM "ExpenseParticipant" o WHERE o."expenseId" = e.id AND o."userId" <> ${userId}
           ) END AS "friendId",
           e.category, SUM(${SHARE})::bigint AS amount, COUNT(*)::int AS count
    ${scopeFrom({ userId })} AND e.currency = ${currency} ${periodFilter(tz, range)}
    GROUP BY 1, 2, 3`;
  const groupIds = [...new Set(rows.flatMap(({ groupId }) => (null === groupId ? [] : [groupId])))];
  const friendIds = [
    ...new Set(rows.flatMap(({ friendId }) => (null === friendId ? [] : [friendId]))),
  ];
  const [allGroups, allFriends] = await Promise.all([
    db.group.findMany({
      where: { id: { in: groupIds } },
      select: { id: true, name: true, artKey: true, image: true, ...callerMembership(userId) },
    }),
    db.user.findMany({
      where: { id: { in: friendIds } },
      select: { id: true, name: true, email: true, image: true },
    }),
  ]);
  const groups = allGroups.map(withMemberImage);
  const show = await knownPhotosFor(userId, allFriends);
  const friends = allFriends.map(show);
  type Circle = {
    key: string;
    group: (typeof groups)[number] | null;
    friend: (typeof friends)[number] | null;
    amount: bigint;
    count: number;
    rows: StatsRow[];
  };
  const circles = new Map<string, Circle>();
  rows.forEach((row) => {
    const key =
      null !== row.groupId
        ? `group:${row.groupId}`
        : null !== row.friendId
          ? `friend:${row.friendId}`
          : 'others';
    const circle = circles.get(key) ?? {
      key,
      group: groups.find(({ id }) => id === row.groupId) ?? null,
      friend: friends.find(({ id }) => id === row.friendId) ?? null,
      amount: 0n,
      count: 0,
      rows: [],
    };
    circle.amount += row.amount;
    circle.count += row.count;
    circle.rows.push({ day: range.start, ...row });
    circles.set(key, circle);
  });
  return [...circles.values()]
    .map(({ rows: own, ...circle }) => ({
      ...circle,
      sections: sectionTotals(own).map(({ section, amount }) => ({ section, amount })),
    }))
    .sort((a, b) =>
      a.amount === b.amount ? a.key.localeCompare(b.key) : a.amount < b.amount ? 1 : -1,
    );
};

const LIST_LIMIT = 300;

/** The expenses behind a bar or a category, newest first. */
export const getStatsExpenses = async (scope: Scope, input: z.infer<typeof statsExpensesInput>) => {
  const days = daysBetween(input.from, input.to);
  const allCategory = input.all && input.section;
  const wholeYears = input.all && input.from.endsWith('-01-01') && input.to.endsWith('-01-01');
  if (days <= 0 || (days > 366 && !allCategory && !wholeYears)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Pick a range of up to a year' });
  }
  const tz = await pgTimeZone(input.timeZone);
  const rows = await expenseRows({
    scope,
    tz,
    currency: input.currency,
    dates: allCategory ? Prisma.empty : dateRange(tz, input.from, input.to),
    section: input.section,
    measure: undefined === scope.groupId ? 'share' : input.mode,
    order: 'date',
    limit: LIST_LIMIT + 1,
  });
  const shown = rows.slice(0, LIST_LIMIT);
  return {
    expenses: shown.map(toExpense),
    /** More expenses match than are listed (the newest are). */
    truncated: rows.length > LIST_LIMIT,
    equalSplit: await equalSplitOf(shown),
  };
};

/** "Split equally between you, Maya and Rohan": when every listed expense was split like that. */
const equalSplitOf = async (rows: ExpenseRow[]) => {
  if (!rows.length || rows.some(({ splitType }) => 'EQUAL' !== splitType)) return null;
  const participants = await db.expenseParticipant.findMany({
    where: { expenseId: { in: rows.map(({ id }) => id) } },
    select: { expenseId: true, userId: true, amount: true, paid: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const sets = new Map<string, number[]>();
  participants.forEach(({ expenseId, userId, amount, paid }) => {
    const row = byId.get(expenseId);
    // Only the people with a share: a payer outside the split has a row with none.
    const share = (paid ?? (row?.paidBy === userId ? row.amount : 0)) - amount;
    if (0 !== share) sets.set(expenseId, [...(sets.get(expenseId) ?? []), userId]);
  });
  const keys = new Set([...sets.values()].map((ids) => [...ids].sort((a, b) => a - b).join(',')));
  const [only] = [...keys];
  if (1 !== keys.size || !only || sets.size !== rows.length) return null;
  const ids = only.split(',').map(Number);
  if (2 > ids.length || 6 < ids.length) return null;
  const users = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true },
  });
  return ids.flatMap((id) => users.filter((user) => user.id === id));
};

export type GroupStats = Awaited<ReturnType<typeof getGroupStats>>;
export type PersonalStats = Awaited<ReturnType<typeof getPersonalStats>>;
