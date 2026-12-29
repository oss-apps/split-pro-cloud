/**
 * What the monthly summary says about one person: their balances per currency, the people behind
 * them, and what happened in the month. `buildMonthlySummary` is pure (unit tested);
 * `loadMonthlySummary` reads its inputs from the database.
 *
 * Money rules, as in the app: amounts are integer cents, positive means the reader is owed, and
 * amounts in different currencies are never added together.
 */
import { type PrismaClient, SplitType } from '@prisma/client';

import { type MonthKey, monthRange } from './month';

export const SUMMARY_LIST_LIMIT = 5;

export type Money = { currency: string; amount: number };

/** A row of `Balance` from the reader's side: positive means the friend owes the reader. */
export type FriendBalanceInput = {
  friendId: number;
  /** Null when the friend deleted their account. */
  friendName: string | null;
  friendDeleted: boolean;
  currency: string;
  amount: number;
};

export type SummaryInput = {
  /** The reader's preferred currency, listed first. */
  preferredCurrency: string;
  balances: FriendBalanceInput[];
  activity: { expenses: number; settlements: number };
  limit?: number;
};

export type SummaryLine = {
  name: string;
  /** One per currency, non-zero, in currency order. */
  amounts: Money[];
};

export type MonthlySummary = {
  /** Net per currency over all balances, non-zero only, in currency order. Never mixed. */
  totals: Money[];
  /** Some balance isn't zero, even if the totals cancel out. */
  hasBalances: boolean;
  /** Biggest first, capped. Deleted accounts are left out (their money stays in the totals). */
  people: SummaryLine[];
  morePeople: number;
  activity: { expenses: number; settlements: number };
};

/** Everything is settled and nothing happened in the month: no email. */
export const isEmptySummary = (summary: MonthlySummary) =>
  !summary.hasBalances && 0 === summary.activity.expenses && 0 === summary.activity.settlements;

/**
 * The order currencies are listed in: the reader's own currency, then the ones with the most
 * balances behind them, then by code. Amounts in different currencies can't be compared, so this
 * order decides what "biggest first" means across currencies.
 */
const currencyOrder = (preferred: string, rows: { currency: string }[]) => {
  const counts = new Map<string, number>();
  rows.forEach((row) => counts.set(row.currency, (counts.get(row.currency) ?? 0) + 1));
  const ordered = [...counts.keys()].sort(
    (a, b) =>
      Number(b === preferred) - Number(a === preferred) ||
      (counts.get(b) ?? 0) - (counts.get(a) ?? 0) ||
      a.localeCompare(b),
  );
  return new Map(ordered.map((currency, index) => [currency, index]));
};

/** Sums amounts per key and currency, dropping what comes to zero. */
const sumBy = <T extends { currency: string; amount: number }>(
  rows: T[],
  key: (row: T) => string,
) => {
  const sums = new Map<string, { first: T; amounts: Map<string, number> }>();
  rows.forEach((row) => {
    const entry = sums.get(key(row)) ?? { first: row, amounts: new Map<string, number>() };
    entry.amounts.set(row.currency, (entry.amounts.get(row.currency) ?? 0) + row.amount);
    sums.set(key(row), entry);
  });
  return [...sums.values()]
    .map(({ first, amounts }) => ({
      first,
      amounts: [...amounts.entries()]
        .filter(([, amount]) => 0 !== amount)
        .map(([currency, amount]) => ({ currency, amount })),
    }))
    .filter((entry) => entry.amounts.length);
};

/**
 * Biggest first: by the best-placed currency a line has, then the size of its amount in that
 * currency, then name.
 */
const sortLines = (lines: SummaryLine[], order: Map<string, number>) => {
  const rank = (money: Money) => order.get(money.currency) ?? Number.MAX_SAFE_INTEGER;
  const withSortedAmounts = lines.map((line) => ({
    ...line,
    amounts: [...line.amounts].sort((a, b) => rank(a) - rank(b)),
  }));
  return withSortedAmounts.sort((a, b) => {
    const [topA] = a.amounts;
    const [topB] = b.amounts;
    if (!topA || !topB) {
      return 0;
    }
    return (
      rank(topA) - rank(topB) ||
      Math.abs(topB.amount) - Math.abs(topA.amount) ||
      a.name.localeCompare(b.name)
    );
  });
};

export const buildMonthlySummary = ({
  preferredCurrency,
  balances,
  activity,
  limit = SUMMARY_LIST_LIMIT,
}: SummaryInput): MonthlySummary => {
  const nonZero = balances.filter((balance) => 0 !== balance.amount);
  const order = currencyOrder(preferredCurrency, nonZero);

  // `Balance` already includes what's owed in groups, so the totals come from it alone.
  const totals = sumBy(nonZero, () => 'all')
    .flatMap((entry) => entry.amounts)
    .sort(
      (a, b) =>
        (order.get(a.currency) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(b.currency) ?? Number.MAX_SAFE_INTEGER),
    );

  const people = sortLines(
    sumBy(
      nonZero.filter((balance) => !balance.friendDeleted && null !== balance.friendName),
      (balance) => String(balance.friendId),
    ).map(({ first, amounts }) => ({ name: first.friendName ?? '', amounts })),
    order,
  );

  return {
    totals,
    hasBalances: 0 < nonZero.length,
    people: people.slice(0, limit),
    morePeople: Math.max(0, people.length - limit),
    activity,
  };
};

type Db = Pick<PrismaClient, 'balance' | 'expense'>;

/** Expenses and settle-ups the person is part of, added in the month and not deleted. */
export const countMonthActivity = async (db: Db, userId: number, month: MonthKey) => {
  const { start, end } = monthRange(month);
  const where = {
    createdAt: { gte: start, lt: end },
    deletedAt: null,
    scheduled: false,
    expenseParticipants: { some: { userId } },
  };
  const [expenses, settlements] = await Promise.all([
    db.expense.count({ where: { ...where, splitType: { not: SplitType.SETTLEMENT } } }),
    db.expense.count({ where: { ...where, splitType: SplitType.SETTLEMENT } }),
  ]);
  return { expenses, settlements };
};

/** Reads one person's balances and month, and builds their summary. */
export const loadMonthlySummary = async (
  db: Db,
  user: { id: number; currency: string },
  month: MonthKey,
): Promise<MonthlySummary> => {
  const [balances, activity] = await Promise.all([
    db.balance.findMany({
      where: { userId: user.id, amount: { not: 0 } },
      select: {
        friendId: true,
        currency: true,
        amount: true,
        friend: { select: { name: true, email: true, deletedAt: true } },
      },
    }),
    countMonthActivity(db, user.id, month),
  ]);

  return buildMonthlySummary({
    preferredCurrency: user.currency,
    balances: balances.map((balance) => ({
      friendId: balance.friendId,
      // Like the app: a friend added by email without a name goes by their email.
      friendName: balance.friend.name ?? balance.friend.email,
      friendDeleted: null !== balance.friend.deletedAt,
      currency: balance.currency,
      amount: balance.amount,
    })),
    activity,
  });
};
