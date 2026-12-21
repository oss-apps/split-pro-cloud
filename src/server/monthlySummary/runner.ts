/**
 * Sends the monthly balance summary email, on the recurring runner's pattern: a timer triggers
 * ticks, and everything about who is due and what was sent lives in the database.
 *
 * - Off unless AppMetadata `monthly_summary_enabled` is "true" (the kill switch; missing = off).
 * - Runs in the first days of each month (UTC) for the month before.
 * - The first tick of a month snapshots the audience into `MonthlySummaryEmail` (one row per
 *   person per month, keyed on both). Later ticks send the pending rows in small, paced batches,
 *   within a daily cap, so a restart or a second instance picks up where it left off.
 * - Idempotent: a row is claimed (PENDING -> SENDING) with a conditional update before sending,
 *   so it is sent at most once. A send that may have gone out (dropped connection) is never
 *   retried; a send the server certainly refused is retried a few times.
 * - Failures are logged by code only and reported to Discord once per tick, never addresses.
 */
import { randomUUID } from 'node:crypto';

import { MonthlySummaryStatus } from '@prisma/client';

import { env } from '~/env';
import { db } from '~/server/db';
import { MailNotSentError, type MonthlySummaryMail, sendMonthlySummaryMail } from '~/server/mailer';
import { safeMailErrorDetails } from '~/server/mailErrors';
import { sendToDiscord } from '~/server/service-notification';

import {
  type MonthlySummaryAudienceOptions,
  SIGNED_IN_SQL,
  monthlySummaryAudienceSql,
} from './audience';
import {
  BATCH_SIZE,
  MAX_ATTEMPTS,
  MAX_CONSECUTIVE_FAILURES,
  MIN_SEND_INTERVAL_MS,
  MONTHLY_SUMMARY_ENABLED_KEY,
  type MonthlySummarySettings,
  RETRY_AFTER_MS,
  TICK_INTERVAL_MS,
  readMonthlySummarySettings,
  sendingMonth,
} from './config';
import { renderMonthlySummaryEmail } from './email';
import { type MonthKey } from './month';
import { isEmptySummary, loadMonthlySummary } from './summary';
import { unsubscribeUrls } from './unsubscribe';

/** The month whose audience was snapshotted, and the month whose totals were reported. */
const PLANNED_MONTH_KEY = 'monthly_summary_planned_month';
const REPORTED_MONTH_KEY = 'monthly_summary_reported_month';
/** Held while a tick sends, so two instances never double the sending rate. */
const LEASE_KEY = 'monthly_summary_lease';
const LEASE_MS = 15 * 60 * 1000;
/** Sends between re-reads of the kill switch during a tick. */
const KILL_SWITCH_CHECK_EVERY = 10;

const isStillEnabled = async () =>
  'true' ===
  (await db.appMetadata.findUnique({ where: { key: MONTHLY_SUMMARY_ENABLED_KEY } }))?.value.trim();

/** Who to never send to: the app stores' reviewer demo accounts. */
const excludedEmails = () =>
  [env.REVIEW_LOGIN_EMAIL, env.REVIEWER_LOGIN_EMAIL].filter((email): email is string => !!email);

export const audienceOptions = (
  settings: MonthlySummarySettings,
  month: MonthKey,
  now: Date,
): MonthlySummaryAudienceOptions => ({
  audience: settings.audience,
  activeWithinMonths: settings.activeWithinMonths,
  month,
  now,
  excludeEmails: excludedEmails(),
});

const upsertMetadata = (key: string, value: string) =>
  db.appMetadata.upsert({ where: { key }, create: { key, value }, update: { value } });

const acquireLease = async (owner: string, now: Date) => {
  const value = `${new Date(now.getTime() + LEASE_MS).toISOString()}|${owner}`;
  const rows = await db.$queryRaw<{ value: string }[]>`
    INSERT INTO "AppMetadata" ("key", "value", "updatedAt") VALUES (${LEASE_KEY}, ${value}, now())
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now()
    WHERE split_part("AppMetadata"."value", '|', 1) < ${now.toISOString()}
       OR split_part("AppMetadata"."value", '|', 2) = ${owner}
    RETURNING "value"`;
  return 0 < rows.length;
};

const releaseLease = (owner: string) => db.$executeRaw`
  UPDATE "AppMetadata" SET "value" = '|', "updatedAt" = now()
  WHERE "key" = ${LEASE_KEY} AND split_part("value", '|', 2) = ${owner}`;

/** Snapshots the month's audience as PENDING rows. Safe to repeat: existing rows stay as they are. */
export const planMonth = async (settings: MonthlySummarySettings, month: MonthKey, now: Date) => {
  const inserted = await db.$executeRaw`
    INSERT INTO "MonthlySummaryEmail" ("month", "userId", "status", "updatedAt")
    SELECT ${month}, a."userId", 'PENDING'::"MonthlySummaryStatus", now()
    FROM (${monthlySummaryAudienceSql(audienceOptions(settings, month, now))}) a
    ON CONFLICT ("month", "userId") DO NOTHING`;
  await upsertMetadata(PLANNED_MONTH_KEY, month);
  return inserted;
};

const startOfUtcDay = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/** Emails handed to the mail server since midnight UTC, any month. */
const sentToday = (now: Date) =>
  db.monthlySummaryEmail.count({
    where: {
      sentAt: { gte: startOfUtcDay(now) },
      status: {
        in: [
          MonthlySummaryStatus.SENDING,
          MonthlySummaryStatus.SENT,
          MonthlySummaryStatus.UNCERTAIN,
        ],
      },
    },
  });

type Candidate = { userId: number; status: MonthlySummaryStatus; attempts: number };

const nextCandidates = (month: MonthKey, now: Date, after: number, take: number) =>
  db.monthlySummaryEmail.findMany({
    where: {
      month,
      userId: { gt: after },
      OR: [
        { status: MonthlySummaryStatus.PENDING },
        {
          status: MonthlySummaryStatus.FAILED,
          attempts: { lt: MAX_ATTEMPTS },
          // When it was last tried (set on claim).
          sentAt: { lt: new Date(now.getTime() - RETRY_AFTER_MS) },
          // Permanent refusals (no such mailbox) aren't worth another try.
          NOT: { responseCode: { gte: 500 } },
        },
      ],
    },
    orderBy: { userId: 'asc' },
    select: { userId: true, status: true, attempts: true },
    take,
  });

/** PENDING/FAILED -> SENDING, only if nobody else changed the row since it was read. */
const claim = async (month: MonthKey, row: Candidate, now: Date) => {
  const { count } = await db.monthlySummaryEmail.updateMany({
    where: { month, userId: row.userId, status: row.status, attempts: row.attempts },
    data: { status: MonthlySummaryStatus.SENDING, attempts: { increment: 1 }, sentAt: now },
  });
  return 1 === count;
};

const finish = (
  month: MonthKey,
  userId: number,
  status: MonthlySummaryStatus,
  extra: { reason?: string | null; responseCode?: number | null; sentAt?: Date | null } = {},
) =>
  db.monthlySummaryEmail.update({
    where: { month_userId: { month, userId } },
    data: { status, ...extra },
  });

/** The first person still on SplitPro who added them, for the invited intro. */
const findAdder = async (userId: number) => {
  const friendship = await db.friendship.findFirst({
    where: { friendId: userId, userId: { not: userId }, user: { deletedAt: null } },
    orderBy: { createdAt: 'asc' },
    select: { user: { select: { name: true } } },
  });
  return friendship?.user.name ?? null;
};

type Outcome =
  | { kind: 'sent' }
  | { kind: 'skipped' }
  | { kind: 'failed'; code?: string; responseCode?: number }
  | { kind: 'uncertain'; code?: string; responseCode?: number };

export type Sender = (mail: MonthlySummaryMail) => Promise<void>;

const processOne = async (
  month: MonthKey,
  userId: number,
  now: Date,
  send: Sender,
  appUrl: string,
  secret: string,
): Promise<Outcome> => {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      currency: true,
      deletedAt: true,
      emailPreference: { select: { monthlySummary: true } },
    },
  });
  // They may have unsubscribed or deleted their account since the month was planned.
  const unsubscribed = false === user?.emailPreference?.monthlySummary;
  if (!user?.email || null !== user.deletedAt || unsubscribed) {
    await finish(month, userId, MonthlySummaryStatus.SKIPPED, {
      reason: unsubscribed ? 'unsubscribed' : 'unreachable',
      sentAt: null,
    });
    return { kind: 'skipped' };
  }

  const summary = await loadMonthlySummary(db, user, month);
  if (isEmptySummary(summary)) {
    await finish(month, userId, MonthlySummaryStatus.SKIPPED, {
      reason: 'nothing-to-say',
      sentAt: null,
    });
    return { kind: 'skipped' };
  }

  const [signedIn] = await db.$queryRaw<{ signedIn: boolean }[]>`
    SELECT ${SIGNED_IN_SQL} AS "signedIn" FROM "User" u WHERE u."id" = ${userId}`;
  const invited = !signedIn?.signedIn;
  const urls = unsubscribeUrls(appUrl, userId, secret);
  const email = renderMonthlySummaryEmail({
    summary,
    month,
    recipient: { name: user.name, invited, addedBy: invited ? await findAdder(userId) : null },
    links: {
      open: `${appUrl}/balances`,
      unsubscribePage: urls.page,
      unsubscribeOneClick: urls.oneClick,
      logo: `${appUrl}/images/email/logo.png`,
    },
  });

  try {
    await send({ to: user.email, ...email });
  } catch (error) {
    const details =
      error instanceof MailNotSentError
        ? { code: error.code, responseCode: error.responseCode }
        : safeMailErrorDetails(error);
    const definite = error instanceof MailNotSentError ? error.definite : false;
    await finish(
      month,
      userId,
      definite ? MonthlySummaryStatus.FAILED : MonthlySummaryStatus.UNCERTAIN,
      { reason: details.code ?? 'unknown', responseCode: details.responseCode ?? null },
    );
    return { kind: definite ? 'failed' : 'uncertain', ...details };
  }

  await finish(month, userId, MonthlySummaryStatus.SENT, { reason: null, responseCode: null });
  return { kind: 'sent' };
};

export type MonthlySummaryTickResult = {
  skipped?: 'disabled' | 'outside-window' | 'busy' | 'not-configured' | 'daily-limit';
  month?: MonthKey;
  planned?: number;
  sent: number;
  skippedPeople: number;
  failed: number;
  uncertain: number;
  stoppedEarly?: boolean;
};

const reportMonthIfDone = async (month: MonthKey) => {
  const reported = await db.appMetadata.findUnique({ where: { key: REPORTED_MONTH_KEY } });
  if (month === reported?.value) {
    return;
  }
  const counts = await db.monthlySummaryEmail.groupBy({
    by: ['status'],
    where: { month },
    _count: { _all: true },
  });
  const count = (status: MonthlySummaryStatus) =>
    counts.find((row) => row.status === status)?._count._all ?? 0;
  const retryable = await db.monthlySummaryEmail.count({
    where: {
      month,
      status: MonthlySummaryStatus.FAILED,
      attempts: { lt: MAX_ATTEMPTS },
      NOT: { responseCode: { gte: 500 } },
    },
  });
  if (count(MonthlySummaryStatus.PENDING) || retryable) {
    return;
  }
  await upsertMetadata(REPORTED_MONTH_KEY, month);
  await sendToDiscord(
    `Monthly summary ${month} done: ${count(MonthlySummaryStatus.SENT)} sent, ${count(MonthlySummaryStatus.SKIPPED)} skipped, ${count(MonthlySummaryStatus.FAILED)} failed, ${count(MonthlySummaryStatus.UNCERTAIN)} uncertain, ${count(MonthlySummaryStatus.SENDING)} interrupted`,
  ).catch(() => undefined);
};

/**
 * One tick: plans the month if needed, then sends up to a batch of pending summaries. Safe to run
 * on several instances at once and to stop at any point.
 */
export async function runMonthlySummaryTick({
  now = new Date(),
  send = sendMonthlySummaryMail,
  batchSize = BATCH_SIZE,
  sendIntervalMs = MIN_SEND_INTERVAL_MS,
  appUrl = env.NEXTAUTH_URL,
  secret = env.NEXTAUTH_SECRET,
}: {
  now?: Date;
  send?: Sender;
  batchSize?: number;
  sendIntervalMs?: number;
  appUrl?: string;
  secret?: string;
} = {}): Promise<MonthlySummaryTickResult> {
  const result: MonthlySummaryTickResult = { sent: 0, skippedPeople: 0, failed: 0, uncertain: 0 };

  const settings = await readMonthlySummarySettings(db);
  if (!settings.enabled) {
    return { ...result, skipped: 'disabled' };
  }
  const month = sendingMonth(now);
  if (!month) {
    return { ...result, skipped: 'outside-window' };
  }
  result.month = month;
  if (!secret || !appUrl) {
    console.error('Monthly summary: NEXTAUTH_SECRET or NEXTAUTH_URL missing, not sending');
    return { ...result, skipped: 'not-configured' };
  }
  const base = appUrl.replace(/\/+$/, '');

  const owner = randomUUID();
  if (!(await acquireLease(owner, now))) {
    return { ...result, skipped: 'busy' };
  }

  const failureCodes = new Map<string, number>();
  try {
    const planned = await db.appMetadata.findUnique({ where: { key: PLANNED_MONTH_KEY } });
    if (month !== planned?.value) {
      result.planned = await planMonth(settings, month, now);
      console.info(`Monthly summary ${month}: ${result.planned} people in the audience`);
    }

    const budget = Math.min(batchSize, settings.dailyLimit - (await sentToday(now)));
    if (0 >= budget) {
      return { ...result, skipped: 'daily-limit' };
    }

    let attempted = 0;
    let consecutiveFailures = 0;
    let after = 0;
    while (attempted < budget) {
      const candidates = await nextCandidates(month, now, after, budget - attempted);
      if (!candidates.length) {
        break;
      }
      for (const candidate of candidates) {
        after = candidate.userId;
        if (attempted >= budget) {
          break;
        }
        if (!(await claim(month, candidate, now))) {
          continue;
        }

        let outcome: Outcome;
        try {
          outcome = await processOne(month, candidate.userId, now, send, base, secret);
        } catch (error) {
          // Not a mail error (e.g. the database): leave it claimed, so it's never sent twice.
          console.error(
            `Monthly summary ${month}: user ${candidate.userId} failed before sending`,
            error instanceof Error && error.name,
          );
          outcome = { kind: 'uncertain', code: 'EINTERNAL' };
          await finish(month, candidate.userId, MonthlySummaryStatus.UNCERTAIN, {
            reason: 'EINTERNAL',
          }).catch(() => undefined);
        }

        if ('skipped' === outcome.kind) {
          result.skippedPeople += 1;
          continue;
        }

        attempted += 1;
        if ('sent' === outcome.kind) {
          result.sent += 1;
          consecutiveFailures = 0;
        } else {
          result[outcome.kind] += 1;
          consecutiveFailures += 1;
          const key = `${outcome.code ?? 'unknown'}/${outcome.responseCode ?? 'none'}`;
          failureCodes.set(key, (failureCodes.get(key) ?? 0) + 1);
          console.error(`Monthly summary ${month}: user ${candidate.userId} not sent`, key);
        }

        if (MAX_CONSECUTIVE_FAILURES <= consecutiveFailures) {
          result.stoppedEarly = true;
          break;
        }
        // Turning the switch off stops a tick within a few seconds, not at its end.
        if (0 === attempted % KILL_SWITCH_CHECK_EVERY && !(await isStillEnabled())) {
          result.stoppedEarly = true;
          break;
        }
        if (0 < sendIntervalMs && attempted < budget) {
          await new Promise((resolve) => setTimeout(resolve, sendIntervalMs));
        }
      }
      if (result.stoppedEarly) {
        break;
      }
    }

    await reportMonthIfDone(month);
  } finally {
    await releaseLease(owner).catch(() => undefined);
  }

  if (failureCodes.size) {
    const codes = [...failureCodes.entries()].map(([key, n]) => `${key} x${n}`).join(', ');
    await sendToDiscord(
      `Monthly summary ${month}: ${result.failed} failed, ${result.uncertain} uncertain this tick (code/response: ${codes})${result.stoppedEarly ? '; stopped early, will retry next tick' : ''}`,
    ).catch(() => undefined);
  }

  return result;
}

const RUNNER_STARTED = Symbol.for('splitpro.monthlySummaryRunner');

/**
 * Ticks shortly after startup and then every `intervalMs`, with jitter, like the recurring runner.
 * Each tick returns at once unless the kill switch is on and it's the start of a month.
 */
export function startMonthlySummaryRunner(intervalMs = TICK_INTERVAL_MS) {
  const state = globalThis as typeof globalThis & { [RUNNER_STARTED]?: boolean };
  if (state[RUNNER_STARTED]) {
    return;
  }
  state[RUNNER_STARTED] = true;

  const jitter = () => Math.random() * Math.min(30_000, intervalMs / 10);
  let isRunning = false;

  const tick = async () => {
    if (isRunning) {
      return;
    }
    isRunning = true;
    try {
      const result = await runMonthlySummaryTick();
      if (result.sent || result.failed || result.uncertain || result.planned) {
        console.info('Monthly summary:', result);
      }
    } catch (error) {
      console.error('Monthly summary: tick failed', error instanceof Error && error.name);
    } finally {
      isRunning = false;
    }
  };

  const schedule = (delay: number) => {
    setTimeout(() => {
      tick()
        .catch(console.error)
        .finally(() => schedule(intervalMs + jitter()));
    }, delay).unref();
  };

  schedule(Math.min(60_000, intervalMs) + jitter());
}
