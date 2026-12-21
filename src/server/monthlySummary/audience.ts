/**
 * Who gets the monthly summary email. One query, `monthlySummaryAudienceSql`; the runner snapshots
 * it into `MonthlySummaryEmail` once a month and the dry-run script counts it.
 *
 * To be safe, only people who clearly use SplitPro and want to hear from it: signed-in people with
 * notifications on (a web push subscription, or an app device whose push token is registered,
 * which the app only keeps while the phone allows notifications), or who signed up in the month
 * summarised. Never people friends added who haven't signed in.
 *
 * Always excluded: deleted accounts, people without a usable email address, anyone who turned the
 * email off, and addresses the mail server permanently refused before.
 */
import { Prisma, type PrismaClient } from '@prisma/client';

import { type MonthKey, monthRange, monthsBefore } from './month';

export type MonthlySummaryAudienceOptions = {
  /**
   * Only people with activity in this many months before `now`: an expense or payment they're
   * part of was added, or they opened the app. Null: no cut-off.
   */
  activeWithinMonths: number | null;
  /** The month summarised: only people with a balance or activity in it. */
  month: MonthKey;
  now: Date;
  /** Addresses never to send to (e.g. the store reviewers' demo account), compared lowercased. */
  excludeEmails?: string[];
};

/** SMTP replies that mean the mailbox doesn't exist or isn't allowed: don't try it again. */
export const PERMANENT_REJECTION_CODES = [550, 551, 553] as const;

/** Signed in at least once, by email code or by an OAuth provider. `u` is the "User" row. */
export const SIGNED_IN_SQL = Prisma.sql`(u."emailVerified" IS NOT NULL
  OR EXISTS (SELECT 1 FROM "Account" acc WHERE acc."userId" = u."id"))`;

/** A web push subscription. */
const WEB_PUSH_SQL = Prisma.sql`EXISTS (SELECT 1 FROM "PushNotification" wp WHERE wp."userId" = u."id")`;

/**
 * An app device registered for push, by a session that hasn't expired (like getDevicePushTokens).
 * The app removes its token when notifications are turned off, in the app or the phone's settings.
 */
const nativePushSql = (now: Date) => Prisma.sql`EXISTS (
  SELECT 1 FROM "DevicePushToken" dp
  LEFT JOIN "Session" s ON s."id" = dp."sessionId"
  WHERE dp."userId" = u."id" AND (dp."sessionId" IS NULL OR s."expires" > ${now})
)`;

/** Signed up (the row was created) since the start of the month summarised. */
const newUserSql = (start: Date) => Prisma.sql`COALESCE(u."createdAt" >= ${start}, false)`;

/** Placeholder and test domains that can't receive mail. */
const UNDELIVERABLE_EMAIL_SQL = Prisma.sql`(lower(u."email") LIKE '%@example.com'
  OR lower(u."email") LIKE '%@example.org'
  OR lower(u."email") LIKE '%@example.net'
  OR lower(u."email") LIKE '%.invalid'
  OR lower(u."email") LIKE '%.test'
  OR lower(u."email") LIKE '%.local'
  OR lower(u."email") LIKE '%.localhost')`;

/** An expense or payment `u` is part of, added in [from, to) and not deleted. */
const activitySql = (from: Date, to?: Date) => Prisma.sql`EXISTS (
  SELECT 1 FROM "ExpenseParticipant" ep
  JOIN "Expense" e ON e."id" = ep."expenseId"
  WHERE ep."userId" = u."id" AND e."deletedAt" IS NULL AND e."createdAt" >= ${from}
  ${to ? Prisma.sql`AND e."createdAt" < ${to}` : Prisma.empty}
)`;

/**
 * Selects `"userId"` of everyone who should get the summary, ordered by id, with why they're in it
 * (`"webPush"`, `"nativePush"`, `"newUser"`, for the dry run). Mirrors `isEmptySummary`: someone
 * with every balance at zero and nothing in the month is left out.
 */
export const monthlySummaryAudienceSql = ({
  activeWithinMonths,
  month,
  now,
  excludeEmails = [],
}: MonthlySummaryAudienceOptions) => {
  const { start, end } = monthRange(month);
  const excluded = excludeEmails.map((email) => email.trim().toLowerCase()).filter(Boolean);
  const since = null === activeWithinMonths ? null : monthsBefore(now, activeWithinMonths);

  return Prisma.sql`
    SELECT * FROM (
      SELECT u."id" AS "userId",
        ${WEB_PUSH_SQL} AS "webPush",
        ${nativePushSql(now)} AS "nativePush",
        ${newUserSql(start)} AS "newUser"
      FROM "User" u
      WHERE u."deletedAt" IS NULL
        AND ${SIGNED_IN_SQL}
        AND u."email" IS NOT NULL
        AND u."email" LIKE '%_@_%'
        AND NOT ${UNDELIVERABLE_EMAIL_SQL}
        ${excluded.length ? Prisma.sql`AND lower(u."email") NOT IN (${Prisma.join(excluded)})` : Prisma.empty}
        AND NOT EXISTS (
          SELECT 1 FROM "NotificationPreference" pref
          WHERE pref."userId" = u."id" AND pref."kind" = 'MONTHLY_SUMMARY'
            AND pref."channel" = 'EMAIL' AND NOT pref."enabled"
        )
        AND NOT EXISTS (
          SELECT 1 FROM "MonthlySummaryEmail" m
          WHERE m."userId" = u."id" AND m."status" = 'FAILED'
            AND m."responseCode" IN (${Prisma.join([...PERMANENT_REJECTION_CODES])})
        )
        ${
          since
            ? Prisma.sql`AND (${activitySql(since)}
                OR EXISTS (SELECT 1 FROM "UserPlatformDay" d
                  WHERE d."userId" = u."id" AND d."day" >= ${since}::date))`
            : Prisma.empty
        }
        AND (
          EXISTS (SELECT 1 FROM "Balance" b WHERE b."userId" = u."id" AND b."amount" <> 0)
          OR ${activitySql(start, end)}
        )
    ) a
    WHERE a."webPush" OR a."nativePush" OR a."newUser"
    ORDER BY a."userId"`;
};

export type AudienceMember = {
  userId: number;
  webPush: boolean;
  nativePush: boolean;
  newUser: boolean;
};

/** The audience as a list. The runner inserts the same query instead of loading it. */
export const getMonthlySummaryAudience = (
  db: Pick<PrismaClient, '$queryRaw'>,
  options: MonthlySummaryAudienceOptions,
) => db.$queryRaw<AudienceMember[]>(monthlySummaryAudienceSql(options));
