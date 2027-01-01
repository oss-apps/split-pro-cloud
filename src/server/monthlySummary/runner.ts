/**
 * Sends the monthly balance summary email, on the recurring runner's pattern: a timer triggers
 * ticks, and everything about who is due and what was sent lives in the database.
 *
 * - Off unless AppMetadata `monthly_summary_enabled` is "true" (the kill switch; missing = off).
 * - Runs in the first days of each month (UTC) for the month before.
 * - The first tick of a month snapshots the audience into `MonthlySummaryEmail` (one row per
 *   person per month, keyed on both). Ticks then send the pending rows through useSend's batch
 *   API, so a restart or a second instance picks up where it left off.
 * - Sent at most once: each row is claimed (PENDING/FAILED -> SENDING) with a conditional update
 *   before its batch goes out. A batch useSend certainly refused is retried a few times; one that
 *   may have gone out (timeout, 5xx, a short answer) is marked UNCERTAIN and never retried.
 * - A 429 waits as long as useSend's Retry-After says, then sends the same request again, unless
 *   sending was switched off, paused or taken over meanwhile: then the batch goes back to PENDING.
 * - Any batch that ends FAILED or UNCERTAIN pauses sending (AppMetadata `monthly_summary_paused`)
 *   and is reported to Discord. Nothing more goes out until someone deletes that row.
 * - Discord gets the month's counts once: when nothing is left to send, or when the window closes
 *   with people left (even if paused or switched off by then). Rows a crash left SENDING may have
 *   gone out: they're counted, never retried.
 * - Only the server log includes redacted useSend error details. Never log addresses.
 */
import { createHash, randomUUID } from 'node:crypto';

import { MonthlySummaryStatus } from '@prisma/client';

import { env } from '~/env';
import { db } from '~/server/db';
import {
  NotificationChannel,
  NotificationKind,
  isNotificationEnabled,
} from '~/server/notificationPreferences';
import { sendToDiscord } from '~/server/service-notification';
import {
  type BatchResult,
  type OutgoingEmail,
  type SendBatchOptions,
  sendBatch as sendBatchViaUseSend,
} from '~/server/usesend';

import { type MonthlySummaryAudienceOptions, monthlySummaryAudienceSql } from './audience';
import {
  MAX_ATTEMPTS,
  MONTHLY_SUMMARY_BATCH_SIZE,
  MONTHLY_SUMMARY_ENABLED_KEY,
  type MonthlySummarySettings,
  RETRY_AFTER_MS,
  TICK_INTERVAL_MS,
  closedMonth,
  readMonthlySummarySettings,
  sendingMonth,
} from './config';
import { renderMonthlySummaryEmail } from './email';
import { type MonthKey } from './month';
import { monthlySummarySender } from './sender';
import { isEmptySummary, loadMonthlySummary } from './summary';
import { unsubscribeUrls } from './unsubscribe';

/** The month whose audience was snapshotted, and the month whose totals were reported. */
const PLANNED_MONTH_KEY = 'monthly_summary_planned_month';
const REPORTED_MONTH_KEY = 'monthly_summary_reported_month';
/** Held while a tick sends, so two instances never send side by side. */
const LEASE_KEY = 'monthly_summary_lease';
const LEASE_MS = 15 * 60 * 1000;
/**
 * Set when a batch failed or may have gone out: what happened and when. Every tick does nothing
 * while it exists; delete the row to resume.
 */
export const PAUSED_KEY = 'monthly_summary_paused';

const isPaused = async () =>
  null !== (await db.appMetadata.findUnique({ where: { key: PAUSED_KEY } }));

/** Pauses sending, keeping an earlier pause as it is. Tries twice; false if it couldn't be saved. */
const pause = async (reason: string) => {
  const save = () => db.$executeRaw`
    INSERT INTO "AppMetadata" ("key", "value", "updatedAt") VALUES (${PAUSED_KEY}, ${reason}, now())
    ON CONFLICT ("key") DO NOTHING`;
  try {
    await save().catch(save);
    return true;
  } catch (error) {
    console.error('Monthly summary: pause not saved', error instanceof Error && error.name);
    return false;
  }
};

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

type Candidate = { userId: number; status: MonthlySummaryStatus; attempts: number };

/** A failure worth another try: refused for sure, tried fewer than MAX_ATTEMPTS times, a while ago. */
const retryableWhere = (now: Date) => ({
  status: MonthlySummaryStatus.FAILED,
  attempts: { lt: MAX_ATTEMPTS },
  // When it was last tried (set on claim).
  sentAt: { lt: new Date(now.getTime() - RETRY_AFTER_MS) },
});

const nextCandidates = (month: MonthKey, now: Date, after: number) =>
  db.monthlySummaryEmail.findMany({
    where: {
      month,
      userId: { gt: after },
      OR: [{ status: MonthlySummaryStatus.PENDING }, retryableWhere(now)],
    },
    orderBy: { userId: 'asc' },
    select: { userId: true, status: true, attempts: true },
    take: MONTHLY_SUMMARY_BATCH_SIZE,
  });

/** PENDING/FAILED -> SENDING, only if nobody else changed the row since it was read. */
const claim = async (month: MonthKey, row: Candidate, now: Date) => {
  const { count } = await db.monthlySummaryEmail.updateMany({
    where: { month, userId: row.userId, status: row.status, attempts: row.attempts },
    data: { status: MonthlySummaryStatus.SENDING, attempts: { increment: 1 }, sentAt: now },
  });
  return 1 === count;
};

/** Moves claimed rows on; only rows still SENDING, so nothing finished is ever overwritten. */
const finish = (
  month: MonthKey,
  userIds: number[],
  data: {
    status: MonthlySummaryStatus;
    reason?: string | null;
    responseCode?: number | null;
    sentAt?: Date | null;
    attempts?: { decrement: number };
  },
) =>
  db.monthlySummaryEmail.updateMany({
    where: { month, userId: { in: userIds }, status: MonthlySummaryStatus.SENDING },
    data,
  });

type Prepared =
  | { kind: 'email'; userId: number; email: OutgoingEmail }
  | { kind: 'skipped'; userId: number; reason: string };

/** Renders one person's email, or says why they get none (unsubscribed or gone since planning). */
const prepare = async (
  month: MonthKey,
  userId: number,
  { appUrl: rawAppUrl, secret, from }: { appUrl: string; secret: string; from: string },
): Promise<Prepared> => {
  const appUrl = rawAppUrl.replace(/\/+$/, '');
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, currency: true, deletedAt: true },
  });
  const unsubscribed = !(await isNotificationEnabled(
    db,
    userId,
    NotificationKind.MONTHLY_SUMMARY,
    NotificationChannel.EMAIL,
  ));
  if (!user?.email || null !== user.deletedAt || unsubscribed) {
    return { kind: 'skipped', userId, reason: unsubscribed ? 'unsubscribed' : 'unreachable' };
  }

  const summary = await loadMonthlySummary(db, user, month);
  if (isEmptySummary(summary)) {
    return { kind: 'skipped', userId, reason: 'nothing-to-say' };
  }

  const urls = unsubscribeUrls(appUrl, userId, secret);
  const rendered = await renderMonthlySummaryEmail({
    summary,
    month,
    recipient: { name: user.name },
    links: {
      open: `${appUrl}/balances`,
      unsubscribePage: urls.page,
      unsubscribeOneClick: urls.oneClick,
      logo: `${appUrl}/images/email/logo.png`,
    },
  });
  return {
    kind: 'email',
    userId,
    email: {
      to: user.email,
      from,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      headers: rendered.headers,
    },
  };
};

/** One key per batch and attempt: the same request sent again after a 429 never sends twice. */
const idempotencyKey = (month: MonthKey, claimed: Candidate[]) =>
  `monthly-summary:${month}:${createHash('sha256')
    .update(claimed.map((row) => `${row.userId}.${row.attempts}`).join(','))
    .digest('hex')}`;

export type SendBatch = (
  emails: OutgoingEmail[],
  options: Pick<SendBatchOptions, 'idempotencyKey' | 'shouldContinue'>,
) => Promise<BatchResult>;

export type MonthlySummaryTickResult = {
  skipped?: 'disabled' | 'paused' | 'outside-window' | 'busy' | 'not-configured';
  month?: MonthKey;
  planned?: number;
  sent: number;
  skippedPeople: number;
  failed: number;
  uncertain: number;
  /** Stopped before the month was done: told to (`mayContinue`), or a batch didn't go out. */
  stoppedEarly?: 'stopped' | 'failed' | 'uncertain' | 'rate-limited';
};

/** Posts an alert; false or a throw means it didn't arrive. */
type Notify = (message: string) => Promise<boolean>;

const ALERT_RETRY_MS = [1_000, 3_000, 9_000];

/** Posts an alert, trying again a few times. Best effort: never throws. */
const sendAlert = async (notify: Notify, message: string) => {
  const post = () => notify(message).catch(() => false);
  let delivered = await post();
  for (const wait of ALERT_RETRY_MS) {
    if (delivered) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
    delivered = await post();
  }
  if (!delivered) {
    console.error('Monthly summary: alert not delivered:', message);
  }
};

const isReported = async (month: MonthKey) =>
  month === (await db.appMetadata.findUnique({ where: { key: REPORTED_MONTH_KEY } }))?.value;

/** Reports the month once: when nothing is left to send, or with what is once its window closed. */
const reportMonth = async (month: MonthKey, now: Date, notify: Notify, windowClosed = false) => {
  if (await isReported(month)) {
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
    where: { month, status: MonthlySummaryStatus.FAILED, attempts: { lt: MAX_ATTEMPTS } },
  });
  // Claimed within the lease: may still be on its way, so wait for the next tick to count it.
  const inFlight = await db.monthlySummaryEmail.count({
    where: {
      month,
      status: MonthlySummaryStatus.SENDING,
      updatedAt: { gte: new Date(now.getTime() - LEASE_MS) },
    },
  });
  const pending = count(MonthlySummaryStatus.PENDING);
  const unsent = pending + retryable;
  if (inFlight || (unsent && !windowClosed)) {
    return;
  }
  await upsertMetadata(REPORTED_MONTH_KEY, month);
  const headline = unsent
    ? `NOT finished: the send window closed with ${pending} pending and ${retryable} failed that could be retried`
    : `done at ${now.toISOString()}`;
  await sendAlert(
    notify,
    `Monthly summary ${month} ${headline}. ${count(MonthlySummaryStatus.SENT)} sent, ${count(MonthlySummaryStatus.SKIPPED)} skipped, ${count(MonthlySummaryStatus.FAILED)} failed, ${count(MonthlySummaryStatus.UNCERTAIN)} uncertain, ${count(MonthlySummaryStatus.SENDING)} interrupted (may have gone out, not retried)`,
  );
};

/** After the window: reports a month that was started but never reported. */
const reportClosedMonth = async (now: Date, notify: Notify) => {
  const month = closedMonth(now);
  if (
    !month ||
    (await isReported(month)) ||
    !(await db.monthlySummaryEmail.findFirst({ where: { month }, select: { userId: true } }))
  ) {
    return;
  }
  // The lease keeps this from running beside a last tick still sending, or another instance's report.
  const owner = randomUUID();
  if (!(await acquireLease(owner, now))) {
    return;
  }
  try {
    await reportMonth(month, now, notify, true);
  } finally {
    await releaseLease(owner).catch(() => undefined);
  }
};

const defaultSendBatch: SendBatch = (emails, options) =>
  sendBatchViaUseSend(emails, { ...options, apiKey: env.UNSEND_API_KEY ?? '' });

/**
 * Sends one person's real email, as a tick would build it now, to `to` instead of them. For the
 * test-send script: reads only, so it changes nothing about who gets the month's email.
 */
export const sendTestSummary = async ({
  userId,
  to,
  month,
  sendBatch = defaultSendBatch,
  ...links
}: {
  userId: number;
  to: string;
  month: MonthKey;
  sendBatch?: SendBatch;
  appUrl: string;
  secret: string;
  from: string;
}) => {
  const prepared = await prepare(month, userId, links);
  if ('skipped' === prepared.kind) {
    return prepared;
  }
  return sendBatch([{ ...prepared.email, to }], {
    idempotencyKey: `monthly-summary-test:${randomUUID()}`,
  });
};

/**
 * One tick: plans the month if needed, then sends every pending summary in batches. Safe to run
 * on several instances at once and to stop at any point.
 */
export async function runMonthlySummaryTick({
  now = new Date(),
  sendBatch = defaultSendBatch,
  appUrl = env.NEXTAUTH_URL,
  secret = env.NEXTAUTH_SECRET,
  from = env.MONTHLY_SUMMARY_FROM_EMAIL,
  configured = !!env.UNSEND_API_KEY,
  notify = sendToDiscord,
}: {
  now?: Date;
  sendBatch?: SendBatch;
  appUrl?: string;
  secret?: string;
  from?: string;
  /** Whether useSend's API key is set. */
  configured?: boolean;
  notify?: Notify;
} = {}): Promise<MonthlySummaryTickResult> {
  const result: MonthlySummaryTickResult = { sent: 0, skippedPeople: 0, failed: 0, uncertain: 0 };

  await reportClosedMonth(now, notify);

  const settings = await readMonthlySummarySettings(db);
  if (!settings.enabled) {
    return { ...result, skipped: 'disabled' };
  }
  if (await isPaused()) {
    return { ...result, skipped: 'paused' };
  }
  const month = sendingMonth(now);
  if (!month) {
    return { ...result, skipped: 'outside-window' };
  }
  result.month = month;
  const sender = monthlySummarySender.safeParse(from);
  if (!configured || !secret || !appUrl || !sender.success) {
    console.error(
      'Monthly summary: UNSEND_API_KEY, MONTHLY_SUMMARY_FROM_EMAIL, NEXTAUTH_SECRET or NEXTAUTH_URL missing, not sending',
    );
    return { ...result, skipped: 'not-configured' };
  }
  const links = { appUrl, secret, from: sender.data };

  const owner = randomUUID();
  if (!(await acquireLease(owner, now))) {
    return { ...result, skipped: 'busy' };
  }

  /** Still switched on, not paused, and ours: renews the lease, unless another instance took it. */
  const mayContinue = async () =>
    (await isStillEnabled()) && !(await isPaused()) && (await acquireLease(owner, new Date()));

  let badBatch: { reason: string; paused: boolean } | null = null;
  try {
    const planned = await db.appMetadata.findUnique({ where: { key: PLANNED_MONTH_KEY } });
    if (month !== planned?.value) {
      result.planned = await planMonth(settings, month, now);
      console.info(`Monthly summary ${month}: ${result.planned} people in the audience`);
    }

    let after = 0;
    while (!result.stoppedEarly) {
      if (!(await mayContinue())) {
        result.stoppedEarly = 'stopped';
        break;
      }
      const candidates = await nextCandidates(month, now, after);
      if (!candidates.length) {
        break;
      }
      after = candidates.at(-1)!.userId;

      const claimed: Candidate[] = [];
      for (const candidate of candidates) {
        if (await claim(month, candidate, now)) {
          claimed.push(candidate);
        }
      }

      const emails: Extract<Prepared, { kind: 'email' }>[] = [];
      for (const row of claimed) {
        let prepared: Prepared;
        try {
          prepared = await prepare(month, row.userId, links);
        } catch (error) {
          // Nothing was sent yet, so it can be tried again later.
          console.error(
            `Monthly summary ${month}: user ${row.userId} not prepared`,
            error instanceof Error && error.name,
          );
          await finish(month, [row.userId], {
            status: MonthlySummaryStatus.FAILED,
            reason: 'EINTERNAL',
          });
          result.failed += 1;
          continue;
        }
        if ('skipped' === prepared.kind) {
          await finish(month, [row.userId], {
            status: MonthlySummaryStatus.SKIPPED,
            reason: prepared.reason,
            sentAt: null,
          });
          result.skippedPeople += 1;
        } else {
          emails.push(prepared);
        }
      }
      if (!emails.length) {
        continue;
      }

      const userIds = emails.map((prepared) => prepared.userId);
      const outcome = await sendBatch(
        emails.map((prepared) => prepared.email),
        {
          idempotencyKey: idempotencyKey(
            month,
            claimed.filter((row) => userIds.includes(row.userId)),
          ),
          shouldContinue: mayContinue,
        },
      );

      if ('sent' === outcome.kind) {
        await finish(month, userIds, {
          status: MonthlySummaryStatus.SENT,
          reason: null,
          responseCode: null,
        });
        result.sent += userIds.length;
      } else if ('rate-limited' === outcome.kind) {
        // Nothing went out: back in the queue as it was, for the next tick.
        await finish(month, userIds, {
          status: MonthlySummaryStatus.PENDING,
          attempts: { decrement: 1 },
          sentAt: null,
        });
        result.stoppedEarly = 'rate-limited';
      } else {
        // Paused before the rows are updated, so a crash in between can't let the next batch out.
        const reason = `${outcome.kind} ${outcome.code}/${outcome.status ?? 'none'} at ${new Date().toISOString()}`;
        const detail = outcome.detail ? `: ${outcome.detail}` : '';
        console.error(
          `Monthly summary ${month}: a batch of ${userIds.length} ${reason}; pausing${detail}`,
        );
        result[outcome.kind] += userIds.length;
        result.stoppedEarly = outcome.kind;
        // Always alerted, even if already paused or the pause can't be saved.
        badBatch = { reason, paused: await pause(reason) };
        const status =
          'failed' === outcome.kind ? MonthlySummaryStatus.FAILED : MonthlySummaryStatus.UNCERTAIN;
        await finish(month, userIds, {
          status,
          reason: outcome.code,
          responseCode: outcome.status ?? null,
        });
      }
    }

    await reportMonth(month, now, notify);
  } finally {
    await releaseLease(owner).catch(() => undefined);
    if (badBatch) {
      await sendAlert(
        notify,
        `Monthly summary ${month} ${badBatch.paused ? 'paused' : 'NOT paused'}: a batch of up to ${MONTHLY_SUMMARY_BATCH_SIZE} ${badBatch.reason} (${result.failed} failed, ${result.uncertain} uncertain). ${
          badBatch.paused
            ? `Nothing more is sent until AppMetadata "${PAUSED_KEY}" is deleted.`
            : `The pause couldn't be saved, so the next tick sends more: set AppMetadata "${MONTHLY_SUMMARY_ENABLED_KEY}" to "false" to stop it.`
        }`,
      );
    }
  }

  return result;
}

const RUNNER_STARTED = Symbol.for('splitpro.monthlySummaryRunner');

/**
 * Ticks shortly after startup and then every `intervalMs`, with jitter, like the recurring runner.
 * Each tick returns at once unless the kill switch is on and it's the start of a month, or a month
 * is left to report.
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
