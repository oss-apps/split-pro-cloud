import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';

import { DATA_VERSION_KEY, USER_CREATED_AT_BACKFILL_VERSION } from '~/migrations';
import {
  CREATED_AT_MIGRATION,
  getCreatedAtExactSince,
  getMigrationFinishedAt,
} from '~/server/userCreatedAt';

/**
 * Read-only growth numbers for the internal admin API (GET /api/admin/stats).
 *
 * Definitions, all in UTC:
 * - A *user* is a live account (`deletedAt` null) that has signed in at least once: it has a linked
 *   OAuth account or a verified email. Rows made when someone was invited or added to an expense,
 *   who never signed in, are counted apart as `invitedUsers`. Deleted (anonymised) rows are never
 *   counted as users.
 * - *New users* are users whose `User.createdAt` falls on that day (`newUsersMethod`), excluding
 *   internal and `@example.com` accounts as for API usage. Rows from
 *   before that column existed hold an estimate (see `backfillUserCreatedAt`) once
 *   `newUsersBackfilled`, so days before `newUsersExactSince` are approximate and users without
 *   any signal are missing from them. Someone invited first and signing in later counts on the
 *   day they were invited.
 * - An *expense event* is an expense that isn't deleted and was added by a person: occurrences the
 *   recurring runner created on its own (`recurringId` set and not the rule's first date) are
 *   left out of activity and counted as `recurringCreated` instead. Its time is `Expense.createdAt`.
 * - *Active users* (`activeUsers`) are distinct users who added, paid for or took part in an expense
 *   event in the period, settlements included. `activeCreators` counts only those who added one,
 *   the stricter signal that they opened the app. Weekly and monthly numbers are distinct users in
 *   that ISO week or calendar month, not sums of days.
 * - *Platform users* (`platforms`) are distinct live users who made a signed-in API call from the iOS
 *   app, the Android app or the web on a day, told apart by user agent (see `platformActivity.ts`).
 *   It's a different signal from `activeUsers`: opening the app counts, adding an expense doesn't
 *   have to. Someone on two platforms counts on each, once in `any`. Recording started when the
 *   `UserPlatformDay` table was added (`platformsSince`): days before then are zeros, not data.
 *   There's still no record of which app an expense was added from. Push devices by platform are
 *   in the totals.
 * - *API & AI* (`api`) is the public API and MCP server: personal API keys, apps people connected
 *   with OAuth (Claude, ChatGPT, Cursor…, by the name the app registered with), and expenses added
 *   through either (`Expense.source`). Our own accounts are left out: the reviewer demo accounts
 *   and any in `ADMIN_STATS_EXCLUDE_EMAILS` (`internalEmails`), and every `@example.com` user. Keys and connections only keep when they
 *   were last used (to the minute), so "used in the last 7 days" is exact but there's no history
 *   per day, no count of calls, nothing about read-only calls beyond that, and no way to tell a
 *   REST call from an MCP one. Expenses added through the API that were later deleted aren't
 *   counted, like everywhere else.
 */

/** The migration that added `UserPlatformDay`: platform activity is recorded from then on. */
export const PLATFORM_DAY_MIGRATION = '20261128083532_add_user_platform_day';
export const PLATFORM_KEYS = { IOS: 'ios', ANDROID: 'android', WEB: 'web' } as const;
const PLATFORM_FIELDS = Object.values(PLATFORM_KEYS);
const PLATFORM_TOTAL_FIELDS = [...PLATFORM_FIELDS, 'any'] as const;

export const MAX_DAYS = 365;
export const DEFAULT_DAYS = 90;
export const WEEKS = 12;
export const MONTHS = 6;
const STATEMENT_TIMEOUT_MS = 5000;
const WORK_MEM = '32MB';
const DAY_MS = 24 * 60 * 60 * 1000;

export const adminStatsQuery = z.object({
  days: z.coerce
    .number()
    .int()
    .min(1)
    .default(DEFAULT_DAYS)
    .transform((days) => Math.min(days, MAX_DAYS)),
});

type Db = Pick<PrismaClient, '$transaction'>;
type Tx = Prisma.TransactionClient;

const startOfUtcDay = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

/** `YYYY-MM-DD` of a UTC date. */
export const dayKey = (date: Date) => date.toISOString().slice(0, 10);

/** `YYYY-MM` of a UTC date. */
export const monthKey = (date: Date) => date.toISOString().slice(0, 7);

/** ISO week label, like `2026-W47`. */
export const isoWeekKey = (date: Date) => {
  const day = startOfUtcDay(date);
  // The Thursday of its week decides the ISO year
  const thursday = addDays(day, 3 - ((day.getUTCDay() + 6) % 7));
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const week = 1 + Math.floor((thursday.getTime() - yearStart.getTime()) / (7 * DAY_MS));
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
};

/**
 * The periods the stats cover, ending today (UTC). Each list is oldest first.
 */
export const statsPeriods = (now: Date, days: number) => {
  const today = startOfUtcDay(now);
  const monday = addDays(today, -((today.getUTCDay() + 6) % 7));

  const dayStarts = Array.from({ length: days }, (_, i) => addDays(today, i - days + 1));
  const weekStarts = Array.from({ length: WEEKS }, (_, i) => addDays(monday, (i - WEEKS + 1) * 7));
  const monthStarts = Array.from(
    { length: MONTHS },
    (_, i) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i - MONTHS + 1, 1)),
  );

  const firstDay = dayStarts[0]!;
  const since = [firstDay, weekStarts[0]!, monthStarts[0]!].reduce((a, b) => (a < b ? a : b));

  return { dayStarts, weekStarts, monthStarts, firstDay, since, end: addDays(today, 1) };
};

/**
 * The counts for each key, in order: the matching row's `fields` as numbers, 0 where it has none.
 */
export const zeroFill = <K extends string>(
  keys: string[],
  rows: ({ key: string } & Record<string, unknown>)[],
  fields: readonly K[],
) => {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return keys.map(
    (key) =>
      Object.fromEntries(
        fields.map((field) => [field, Number(byKey.get(key)?.[field] ?? 0)]),
      ) as Record<K, number>,
  );
};

/**
 * A typed literal for a date the server computed. Timestamps are stored as UTC `timestamp(3)`,
 * so they compare against UTC wall time. Inlined rather than bound: a bound text parameter cast
 * to `timestamp` is re-parsed for every row it's compared with. Safe to inline, since the text
 * only ever comes from `Date.toISOString()`.
 */
const literal = (text: string, type: 'timestamp' | 'date') => {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}\.\d{3})?$/.test(text)) {
    throw new Error('Not a date');
  }
  return Prisma.raw(`'${text}'::${type}`);
};
const ts = (date: Date) => literal(date.toISOString().slice(0, 23), 'timestamp');
const utcDate = (date: Date) => literal(dayKey(date), 'date');

/**
 * Users who have signed in at least once: `u` is the "User" row, joined with `SIGNED_IN_JOIN`. A join
 * on the few users with an OAuth link, so it is hashed once rather than looked up per row.
 */
const SIGNED_IN_JOIN = Prisma.sql`LEFT JOIN (SELECT DISTINCT "userId" FROM "Account") acc
  ON acc."userId" = u."id"`;
const SIGNED_IN = Prisma.sql`(u."emailVerified" IS NOT NULL OR acc."userId" IS NOT NULL)`;

/** Shared by new signups and API usage. An OAuth user may have no email. */
const isInternalUser = (emails: string[]) => {
  const lower = emails.map((email) => email.trim().toLowerCase()).filter(Boolean);
  return Prisma.sql`(u."email" IS NOT NULL AND (
    lower(u."email") LIKE '%@example.com'
    ${lower.length ? Prisma.sql`OR lower(u."email") IN (${Prisma.join(lower)})` : Prisma.empty}
  ))`;
};

/** Expenses the recurring runner created on its own: `e` is the "Expense", `r` its rule. */
const AUTO_RECURRING = Prisma.sql`(e."recurringId" IS NOT NULL
  AND e."occurrenceDate" IS DISTINCT FROM r."startDate")`;

type CountRow = Record<string, bigint | number | string | null>;
type KeyedRow = CountRow & { key: string };

const getTotals = async (tx: Tx) => {
  const [row] = await tx.$queryRaw<CountRow[]>`
    SELECT
      users.*,
      expenses.*,
      (SELECT COUNT(*) FROM "Group") AS "groups",
      (SELECT COUNT(*) FROM "RecurringExpense" WHERE "status" = 'ACTIVE') AS "activeRecurringRules",
      (SELECT COUNT(*) FROM "PushNotification" p
        JOIN "User" u ON u."id" = p."userId" WHERE u."deletedAt" IS NULL) AS "webPushUsers"
    FROM (
      SELECT
        COUNT(*) FILTER (WHERE u."deletedAt" IS NULL AND ${SIGNED_IN}) AS "users",
        COUNT(*) FILTER (WHERE u."deletedAt" IS NULL AND NOT ${SIGNED_IN}) AS "invitedUsers",
        COUNT(*) FILTER (WHERE u."deletedAt" IS NOT NULL) AS "deletedUsers"
      FROM "User" u
      ${SIGNED_IN_JOIN}
    ) AS users, (
      SELECT
        COUNT(*) FILTER (WHERE "splitType" <> 'SETTLEMENT') AS "expenses",
        COUNT(*) FILTER (WHERE "splitType" = 'SETTLEMENT') AS "settlements"
      FROM "Expense"
      WHERE "deletedAt" IS NULL
    ) AS expenses
  `;

  const devices = await tx.$queryRaw<{ platform: string; devices: bigint; users: bigint }[]>`
    SELECT d."platform", COUNT(*) AS "devices", COUNT(DISTINCT d."userId") AS "users"
    FROM "DevicePushToken" d
    JOIN "User" u ON u."id" = d."userId"
    WHERE u."deletedAt" IS NULL
    GROUP BY d."platform"
    ORDER BY d."platform"
  `;

  const n = (key: string) => Number(row?.[key] ?? 0);
  return {
    users: n('users'),
    invitedUsers: n('invitedUsers'),
    deletedUsers: n('deletedUsers'),
    groups: n('groups'),
    expenses: n('expenses'),
    settlements: n('settlements'),
    activeRecurringRules: n('activeRecurringRules'),
    pushDevices: {
      /** Native app installs with push on, by platform (`ios`, `android`) */
      native: Object.fromEntries(
        devices.map(({ platform, devices, users }) => [
          platform,
          { devices: Number(devices), users: Number(users) },
        ]),
      ),
      /** Users with browser push on: one subscription per user */
      webPushUsers: n('webPushUsers'),
    },
  };
};

const getDailyCounts = async (tx: Tx, firstDay: Date, end: Date, internalEmails: string[]) => {
  const expenses = await tx.$queryRaw<KeyedRow[]>`
    SELECT
      to_char(date_trunc('day', e."createdAt"), 'YYYY-MM-DD') AS "key",
      COUNT(*) FILTER (WHERE e."splitType" <> 'SETTLEMENT' AND NOT ${AUTO_RECURRING})
        AS "expensesCreated",
      COUNT(*) FILTER (WHERE e."splitType" = 'SETTLEMENT' AND NOT ${AUTO_RECURRING})
        AS "settlements",
      COUNT(*) FILTER (WHERE ${AUTO_RECURRING}) AS "recurringCreated"
    FROM "Expense" e
    LEFT JOIN "RecurringExpense" r ON r."id" = e."recurringId"
    WHERE e."deletedAt" IS NULL AND e."createdAt" >= ${ts(firstDay)} AND e."createdAt" < ${ts(end)}
    GROUP BY 1
  `;

  const groups = await tx.$queryRaw<KeyedRow[]>`
    SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS "key", COUNT(*) AS "groupsCreated"
    FROM "Group"
    WHERE "createdAt" >= ${ts(firstDay)} AND "createdAt" < ${ts(end)}
    GROUP BY 1
  `;

  const users = await tx.$queryRaw<KeyedRow[]>`
    SELECT
      to_char(date_trunc('day', u."createdAt"), 'YYYY-MM-DD') AS "key",
      COUNT(*) FILTER (WHERE ${SIGNED_IN} AND NOT ${isInternalUser(internalEmails)}) AS "newUsers",
      COUNT(*) FILTER (WHERE NOT ${SIGNED_IN}) AS "newInvitedUsers"
    FROM "User" u
    ${SIGNED_IN_JOIN}
    WHERE u."deletedAt" IS NULL AND u."createdAt" >= ${ts(firstDay)} AND u."createdAt" < ${ts(end)}
    GROUP BY 1
  `;

  return { expenses, groups, users };
};

/**
 * Distinct active users per day, ISO week and month.
 *
 * Expense events since `since` become one row per user and day they were active (`userDays`, a
 * hash aggregate), and weeks and months are counted from those, so the involvement rows are
 * read and grouped once. Participants come from a join that hashes the expenses in the window and
 * streams "ExpenseParticipant" past it; whether users signed in is checked once they are deduped.
 */
const getActiveUsers = async (
  tx: Tx,
  {
    since,
    firstDay,
    firstWeek,
    firstMonth,
    end,
  }: { since: Date; firstDay: Date; firstWeek: Date; firstMonth: Date; end: Date },
) => {
  const isEvent = Prisma.sql`e."deletedAt" IS NULL
    AND e."createdAt" >= ${ts(since)} AND e."createdAt" < ${ts(end)}
    AND NOT ${AUTO_RECURRING}`;

  return tx.$queryRaw<(KeyedRow & { unit: 'day' | 'week' | 'month' })[]>`
    WITH "events" AS (
      SELECT e."createdAt"::date AS "day", e."addedBy", e."paidBy"
      FROM "Expense" e
      LEFT JOIN "RecurringExpense" r ON r."id" = e."recurringId"
      WHERE ${isEvent}
    ),
    "signedIn" AS (
      SELECT u."id"
      FROM "User" u
      ${SIGNED_IN_JOIN}
      WHERE u."deletedAt" IS NULL AND ${SIGNED_IN}
    ),
    "userDays" AS MATERIALIZED (
      SELECT i."day", i."userId", bool_or(i."creator") AS "creator"
      FROM (
        SELECT "day", "addedBy" AS "userId", TRUE AS "creator" FROM "events"
        UNION ALL SELECT "day", "paidBy", FALSE FROM "events"
        UNION ALL
          SELECT e."createdAt"::date, ep."userId", FALSE
          FROM "ExpenseParticipant" ep
          JOIN "Expense" e ON e."id" = ep."expenseId"
          LEFT JOIN "RecurringExpense" r ON r."id" = e."recurringId"
          WHERE ${isEvent}
      ) i
      WHERE i."userId" IN (SELECT "id" FROM "signedIn")
      GROUP BY 1, 2
    )
    SELECT 'day' AS "unit", to_char("day", 'YYYY-MM-DD') AS "key",
      COUNT(*) AS "activeUsers", COUNT(*) FILTER (WHERE "creator") AS "activeCreators"
    FROM "userDays"
    WHERE "day" >= ${utcDate(firstDay)}
    GROUP BY "day"
    UNION ALL
    SELECT 'week', to_char("week", 'YYYY-MM-DD'), COUNT(*), COUNT(*) FILTER (WHERE "creator")
    FROM (
      SELECT date_trunc('week', "day")::date AS "week", "userId", bool_or("creator") AS "creator"
      FROM "userDays"
      WHERE "day" >= ${utcDate(firstWeek)}
      GROUP BY 1, 2
    ) AS "weeks"
    GROUP BY "week"
    UNION ALL
    SELECT 'month', to_char("month", 'YYYY-MM'), COUNT(*), COUNT(*) FILTER (WHERE "creator")
    FROM (
      SELECT date_trunc('month', "day")::date AS "month", "userId", bool_or("creator") AS "creator"
      FROM "userDays"
      WHERE "day" >= ${utcDate(firstMonth)}
      GROUP BY 1, 2
    ) AS "months"
    GROUP BY "month"
  `;
};

/**
 * Distinct users per platform and day since `firstDay`, and over the window and the last 7 days
 * (with `any` platform), from `UserPlatformDay`. Reads only the window's days from its key.
 */
const getPlatformUsers = async (
  tx: Tx,
  { firstDay, weekStart, end }: { firstDay: Date; weekStart: Date; end: Date },
) => {
  const since = firstDay < weekStart ? firstDay : weekStart;

  return tx.$queryRaw<
    { unit: 'day' | 'window' | 'week'; key: string; platform: string | null; users: bigint }[]
  >`
    WITH "rows" AS MATERIALIZED (
      SELECT p."day", p."platform", p."userId"
      FROM "UserPlatformDay" p
      JOIN "User" u ON u."id" = p."userId"
      WHERE p."day" >= ${utcDate(since)} AND p."day" < ${utcDate(end)} AND u."deletedAt" IS NULL
    )
    SELECT 'day' AS "unit", to_char("day", 'YYYY-MM-DD') AS "key", "platform"::text AS "platform",
      COUNT(*) AS "users"
    FROM "rows"
    WHERE "day" >= ${utcDate(firstDay)}
    GROUP BY "day", "platform"
    UNION ALL
    SELECT 'window', '', "platform"::text, COUNT(DISTINCT "userId")
    FROM "rows"
    WHERE "day" >= ${utcDate(firstDay)}
    GROUP BY GROUPING SETS (("platform"), ())
    UNION ALL
    SELECT 'week', '', "platform"::text, COUNT(DISTINCT "userId")
    FROM "rows"
    WHERE "day" >= ${utcDate(weekStart)}
    GROUP BY GROUPING SETS (("platform"), ())
  `;
};

type PlatformRow = Awaited<ReturnType<typeof getPlatformUsers>>[number];

/** `Expense.source` for an API key, and for an app connected with OAuth. */
const SOURCE_API_KEY = 'api';
const SOURCE_APP = 'oauth';
const UNNAMED_APP = 'Unnamed app';

/**
 * API keys, connected apps and expenses added through them. `week` and `month` are the starts of
 * the last 7 and 30 UTC days. Each table is read once; the expense scan is the one also done for
 * the totals.
 */
const getApiUsage = async (
  tx: Tx,
  {
    firstDay,
    week,
    month,
    end,
    now,
    internalEmails,
  }: { firstDay: Date; week: Date; month: Date; end: Date; now: Date; internalEmails: string[] },
) => {
  const internal = Prisma.sql`SELECT u."id" FROM "User" u WHERE ${isInternalUser(internalEmails)}`;

  const [keys] = await tx.$queryRaw<CountRow[]>`
    SELECT
      COUNT(*) FILTER (WHERE "revokedAt" IS NULL) AS "active",
      COUNT(DISTINCT "userId") FILTER (WHERE "revokedAt" IS NULL) AS "users",
      COUNT(*) FILTER (WHERE "lastUsedAt" >= ${ts(week)}) AS "usedLast7Days",
      COUNT(*) FILTER (WHERE "lastUsedAt" >= ${ts(month)}) AS "usedLast30Days"
    FROM "ApiKey"
    WHERE "userId" NOT IN (${internal})
  `;

  // A connection is active while it can still refresh, as Account > API & AI lists them
  const isActive = Prisma.sql`("revokedAt" IS NULL AND "refreshExpiresAt" > ${ts(now)})`;
  const apps = await tx.$queryRaw<(CountRow & { name: string | null })[]>`
    SELECT
      btrim("clientName") AS "name",
      COUNT(*) FILTER (WHERE ${isActive}) AS "active",
      COUNT(DISTINCT "userId") FILTER (WHERE ${isActive}) AS "users",
      COUNT(DISTINCT "userId") FILTER (WHERE "lastUsedAt" >= ${ts(week)}) AS "usersLast7Days",
      COUNT(DISTINCT "userId") FILTER (WHERE "lastUsedAt" >= ${ts(month)}) AS "usersLast30Days"
    FROM "OAuthGrant"
    WHERE "userId" NOT IN (${internal})
    GROUP BY GROUPING SETS ((btrim("clientName")), ())
  `;

  const [users] = await tx.$queryRaw<CountRow[]>`
    SELECT
      COUNT(DISTINCT "userId") FILTER (WHERE "usedAt" >= ${ts(week)}) AS "last7Days",
      COUNT(DISTINCT "userId") AS "last30Days"
    FROM (
      SELECT "userId", "lastUsedAt" AS "usedAt" FROM "ApiKey"
      UNION ALL SELECT "userId", "lastUsedAt" FROM "OAuthGrant"
    ) AS "uses"
    WHERE "usedAt" >= ${ts(month)} AND "userId" NOT IN (${internal})
  `;

  // One row per app (null for an API key) and day since `since`; older expenses under a null day
  const since = firstDay < month ? firstDay : month;
  const expenses = await tx.$queryRaw<
    { via: string | null; key: string | null; expenses: bigint }[]
  >`
    SELECT
      CASE WHEN e."source" = ${SOURCE_API_KEY} THEN NULL
        ELSE coalesce(nullif(btrim(e."sourceName"), ''), ${UNNAMED_APP}::text) END AS "via",
      CASE WHEN e."createdAt" >= ${ts(since)}
        THEN to_char(date_trunc('day', e."createdAt"), 'YYYY-MM-DD') END AS "key",
      COUNT(*) AS "expenses"
    FROM "Expense" e
    WHERE e."source" IN (${SOURCE_API_KEY}, ${SOURCE_APP}) AND e."deletedAt" IS NULL
      AND e."createdAt" < ${ts(end)} AND e."addedBy" NOT IN (${internal})
    GROUP BY 1, 2
  `;

  return { keys, apps, users, expenses };
};

type ApiUsage = Awaited<ReturnType<typeof getApiUsage>>;

/** Expenses added through the API: how many in all, by an API key, and by each app. */
type ViaCounts = { total: number; apiKey: number; apps: Record<string, number> };

const countVia = (rows: ApiUsage['expenses']): ViaCounts =>
  rows.reduce<ViaCounts>(
    (counts, row) => {
      const n = Number(row.expenses);
      counts.total += n;
      if (null === row.via) {
        counts.apiKey += n;
      } else {
        counts.apps[row.via] = (counts.apps[row.via] ?? 0) + n;
      }
      return counts;
    },
    { total: 0, apiKey: 0, apps: {} },
  );

const apiUsageStats = (
  data: ApiUsage,
  {
    dayKeys,
    weekKey,
    monthKey: monthStart,
  }: { dayKeys: string[]; weekKey: string; monthKey: string },
) => {
  const n = (row: CountRow | undefined, key: string) => Number(row?.[key] ?? 0);
  const appCounts = (row: CountRow | undefined) => ({
    /** Connections that can still be used */
    active: n(row, 'active'),
    /** People with at least one */
    users: n(row, 'users'),
    /** People who used one in the last 7 / 30 days, today included */
    usersLast7Days: n(row, 'usersLast7Days'),
    usersLast30Days: n(row, 'usersLast30Days'),
  });
  const allApps = data.apps.find((row) => null === row.name);
  const byApp = data.apps
    .filter((row) => null !== row.name)
    .map((row) => ({ name: row.name ?? UNNAMED_APP, ...appCounts(row) }))
    .filter((app) => 0 < app.active || 0 < app.usersLast30Days)
    .sort((a, b) => b.active - a.active || b.usersLast30Days - a.usersLast30Days);

  const dated = (from: string) =>
    data.expenses.filter((row) => null !== row.key && row.key >= from);

  return {
    /** Personal API keys */
    keys: {
      /** Not revoked */
      active: n(data.keys, 'active'),
      /** People with at least one active key */
      users: n(data.keys, 'users'),
      /** Keys (revoked since or not) used in the last 7 / 30 days, today included */
      usedLast7Days: n(data.keys, 'usedLast7Days'),
      usedLast30Days: n(data.keys, 'usedLast30Days'),
    },
    /** Apps people connected with OAuth (MCP clients), in all and by the app's name */
    apps: { ...appCounts(allApps), byApp },
    /** People who used an API key or a connected app in the last 7 / 30 days, today included */
    users: { last7Days: n(data.users, 'last7Days'), last30Days: n(data.users, 'last30Days') },
    /** Expenses (settlements included) added through an API key or a connected app */
    expenses: {
      allTime: countVia(data.expenses),
      window: countVia(dated(dayKeys[0]!)),
      last7Days: countVia(dated(weekKey)),
      last30Days: countVia(dated(monthStart)),
      /** Lines up with `daily` */
      daily: dayKeys.map((date) => ({
        date,
        ...countVia(data.expenses.filter((row) => date === row.key)),
      })),
    },
  };
};

const platformKey = (platform: string | null) =>
  null === platform ? 'any' : PLATFORM_KEYS[platform as keyof typeof PLATFORM_KEYS];

/** Distinct users per platform for one of the totals: `ios`, `android`, `web` and `any`. */
const platformTotals = (rows: PlatformRow[], unit: 'window' | 'week') => {
  const totals = Object.fromEntries(PLATFORM_TOTAL_FIELDS.map((field) => [field, 0])) as Record<
    (typeof PLATFORM_TOTAL_FIELDS)[number],
    number
  >;
  rows
    .filter((row) => unit === row.unit)
    .forEach((row) => {
      const key = platformKey(row.platform);
      if (key) {
        totals[key] = Number(row.users);
      }
    });
  return totals;
};

/** Per-day rows keyed by date, with a column per platform, for `zeroFill`. */
const platformDays = (rows: PlatformRow[]) => {
  const byDay = new Map<string, KeyedRow>();
  rows
    .filter((row) => 'day' === row.unit)
    .forEach((row) => {
      const key = platformKey(row.platform);
      if (!key) {
        return;
      }
      const day = byDay.get(row.key) ?? { key: row.key };
      day[key] = row.users;
      byDay.set(row.key, day);
    });
  return [...byDay.values()];
};

const ACTIVE_FIELDS = ['activeUsers', 'activeCreators'] as const;

const isBackfilled = (dataVersion: string | null) =>
  null !== dataVersion && dataVersion >= USER_CREATED_AT_BACKFILL_VERSION;

/** How `newUsers` is counted, with the date it became exact. */
export const newUsersMethod = (exactSince: Date | null) =>
  `createdAt (estimated before ${exactSince ? dayKey(exactSince) : CREATED_AT_MIGRATION})`;

export const getAdminStats = async (
  db: Db,
  {
    days,
    now = new Date(),
    internalEmails = [],
  }: {
    days: number;
    now?: Date;
    /** Reviewer logins and `ADMIN_STATS_EXCLUDE_EMAILS`, excluded from `newUsers` and `api`. */
    internalEmails?: string[];
  },
) => {
  const periods = statsPeriods(now, Math.min(Math.max(1, Math.trunc(days)), MAX_DAYS));
  const { firstDay, since, end } = periods;
  const week = addDays(end, -7);
  const month = addDays(end, -30);

  // One read-only snapshot, so the numbers agree with each other. Each statement is capped, and
  // nothing waits long behind a lock.
  const data = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = 1000`);
      // These queries group a few hundred thousand rows: enough memory to do it without spilling
      // to disk, and no JIT, whose compile time costs more than it saves here
      await tx.$executeRawUnsafe(`SET LOCAL work_mem = '${WORK_MEM}'`);
      await tx.$executeRawUnsafe(`SET LOCAL jit = off`);

      const totals = await getTotals(tx);
      const daily = await getDailyCounts(tx, firstDay, end, internalEmails);
      const active = await getActiveUsers(tx, {
        since,
        firstDay,
        firstWeek: periods.weekStarts[0]!,
        firstMonth: periods.monthStarts[0]!,
        end,
      });
      const platforms = await getPlatformUsers(tx, { firstDay, weekStart: week, end });
      const api = await getApiUsage(tx, { firstDay, week, month, end, now, internalEmails });
      const exactSince = await getCreatedAtExactSince(tx);
      const platformsSince = await getMigrationFinishedAt(tx, PLATFORM_DAY_MIGRATION);
      const [version] = await tx.$queryRaw<{ value: string }[]>`
        SELECT "value" FROM "AppMetadata" WHERE "key" = ${DATA_VERSION_KEY}
      `;
      return {
        totals,
        daily,
        active,
        platforms,
        platformsSince,
        api,
        exactSince,
        dataVersion: version?.value ?? null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20_000 },
  );

  const activeOf = (unit: string) => data.active.filter((row) => unit === row.unit);
  const dayKeys = periods.dayStarts.map(dayKey);

  const newUsers = zeroFill(dayKeys, data.daily.users, ['newUsers', 'newInvitedUsers']);
  const expenses = zeroFill(dayKeys, data.daily.expenses, [
    'expensesCreated',
    'settlements',
    'recurringCreated',
  ]);
  const groups = zeroFill(dayKeys, data.daily.groups, ['groupsCreated']);
  const activeDays = zeroFill(dayKeys, activeOf('day'), ACTIVE_FIELDS);
  const activeWeeks = zeroFill(periods.weekStarts.map(dayKey), activeOf('week'), ACTIVE_FIELDS);
  const monthKeys = periods.monthStarts.map(monthKey);
  const activeMonths = zeroFill(monthKeys, activeOf('month'), ACTIVE_FIELDS);
  const platformDaily = zeroFill(dayKeys, platformDays(data.platforms), PLATFORM_FIELDS);

  return {
    generatedAt: now.toISOString(),
    days: dayKeys.length,
    newUsersMethod: newUsersMethod(data.exactSince),
    /** Days before this are estimates from earliest activity; null if unknown */
    newUsersExactSince: data.exactSince?.toISOString() ?? null,
    /** Whether the estimates for users from before then have been filled in yet */
    newUsersBackfilled: isBackfilled(data.dataVersion),
    totals: data.totals,
    daily: dayKeys.map((date, i) => ({
      date,
      ...newUsers[i]!,
      ...activeDays[i]!,
      ...expenses[i]!,
      ...groups[i]!,
    })),
    weekly: periods.weekStarts.map((start, i) => ({
      week: isoWeekKey(start),
      start: dayKey(start),
      ...activeWeeks[i]!,
    })),
    monthly: monthKeys.map((month, i) => ({ month, ...activeMonths[i]! })),
    /** When platform activity started being recorded; `platforms` is zeros before then */
    platformsSince: data.platformsSince?.toISOString() ?? null,
    /** Distinct signed-in users per app, by user agent: `ios`, `android`, `web` */
    platforms: {
      /** Over the last `days` days, and how many used any of them */
      window: platformTotals(data.platforms, 'window'),
      /** Over the last 7 days, today included */
      last7Days: platformTotals(data.platforms, 'week'),
      /** Lines up with `daily` */
      daily: dayKeys.map((date, i) => ({ date, ...platformDaily[i]! })),
    },
    /** The public API and MCP server, without our own accounts. See the definitions above */
    api: apiUsageStats(data.api, {
      dayKeys,
      weekKey: dayKey(week),
      monthKey: dayKey(month),
    }),
  };
};

export type AdminStats = Awaited<ReturnType<typeof getAdminStats>>;
