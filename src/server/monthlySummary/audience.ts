/**
 * Who gets the monthly summary email. One query, `monthlySummaryAudienceSql`, with the owner's
 * choices as options; the runner snapshots it into `MonthlySummaryEmail` once a month and the
 * dry-run script counts it.
 *
 * Always excluded: deleted accounts, people without a usable email address, anyone who turned the
 * email off, and addresses the mail server permanently refused before.
 */
import { Prisma, type PrismaClient } from '@prisma/client';

import { type MonthKey, monthRange, monthsBefore } from './month';

/**
 * - `signed-up`: people who have signed in at least once.
 * - `signed-up-and-invited`: also people friends added by email who never signed in. They get a
 *   slightly different intro ("Alex added you to SplitPro...").
 */
export const MONTHLY_SUMMARY_AUDIENCES = ['signed-up', 'signed-up-and-invited'] as const;
export type MonthlySummaryAudience = (typeof MONTHLY_SUMMARY_AUDIENCES)[number];

export type MonthlySummaryAudienceOptions = {
  audience: MonthlySummaryAudience;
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
 * Selects `"userId"` and `"invited"` (never signed in) of everyone who should get the summary,
 * ordered by id. Mirrors `isEmptySummary`: someone with every balance at zero and nothing in the
 * month is left out.
 */
export const monthlySummaryAudienceSql = ({
  audience,
  activeWithinMonths,
  month,
  now,
  excludeEmails = [],
}: MonthlySummaryAudienceOptions) => {
  const { start, end } = monthRange(month);
  const excluded = excludeEmails.map((email) => email.trim().toLowerCase()).filter(Boolean);
  const since = null === activeWithinMonths ? null : monthsBefore(now, activeWithinMonths);

  return Prisma.sql`
    SELECT u."id" AS "userId", NOT ${SIGNED_IN_SQL} AS "invited"
    FROM "User" u
    WHERE u."deletedAt" IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "EmailPreference" pref
        WHERE pref."userId" = u."id" AND NOT pref."monthlySummary"
      )
      AND u."email" IS NOT NULL
      AND u."email" LIKE '%_@_%'
      AND NOT ${UNDELIVERABLE_EMAIL_SQL}
      ${excluded.length ? Prisma.sql`AND lower(u."email") NOT IN (${Prisma.join(excluded)})` : Prisma.empty}
      ${'signed-up' === audience ? Prisma.sql`AND ${SIGNED_IN_SQL}` : Prisma.empty}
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
    ORDER BY u."id"`;
};

export type AudienceMember = { userId: number; invited: boolean };

/** The audience as a list. The runner inserts the same query instead of loading it. */
export const getMonthlySummaryAudience = (
  db: Pick<PrismaClient, '$queryRaw'>,
  options: MonthlySummaryAudienceOptions,
) => db.$queryRaw<AudienceMember[]>(monthlySummaryAudienceSql(options));
