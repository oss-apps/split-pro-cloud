import { type Prisma } from '@prisma/client';
import { type RateLimitRule, consumeRateLimit, consumeRateLimits } from '~/server/rateLimit';
import { sendToDiscord } from '~/server/service-notification';

import { ApiError } from './errors';
import { type Principal } from './principal';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type ApiRule = RateLimitRule & { label: string };
const rule = (name: string, limit: number, windowSeconds: number, label: string): ApiRule => ({
  name,
  limit,
  windowSeconds,
  label,
});

const credentialCalls = rule('api:request:1m', 120, MINUTE, 'calls a minute per key or app');
const accountCalls = rule('api:request:account:1m', 300, MINUTE, 'calls a minute per account');
const dailyCalls = rule('api:request:account:1d', 20_000, DAY, 'calls a day per account');
const minuteWrites = rule('api:write:1m', 30, MINUTE, 'writes a minute per account');
const hourlyWrites = rule('api:write:1h', 500, HOUR, 'writes an hour per account');
const dailyWrites = rule('api:write:1d', 2_000, DAY, 'writes a day per account');
const hourlyPeople = rule('api:people:1h', 50, HOUR, 'new people an hour per account');
const dailyPeople = rule('api:people:1d', 200, DAY, 'new people a day per account');
const hourlyFeedback = rule('api:feedback:1h', 5, HOUR, 'feedback messages an hour per account');
const dailyAlert: RateLimitRule = { name: 'api:write:alert:1d', limit: 1, windowSeconds: DAY };

const alertDailyWriteCap = async (userId: string) => {
  if (!(await consumeRateLimit(dailyAlert, userId)).allowed) return;
  await sendToDiscord(`SplitPro: user ${userId} reached the daily API/MCP write limit.`);
};

/** Counts one call and throws `rate_limited` (with how long to wait) when over a limit. */
export const consumeApiRateLimit = async (principal: Principal, isWrite: boolean) => {
  const userId = String(principal.user.id);
  const checks: [ApiRule, string][] = [
    [credentialCalls, `${principal.credential.kind}:${principal.credential.id}`],
    [accountCalls, userId],
    [dailyCalls, userId],
  ];
  if (isWrite) {
    checks.push([minuteWrites, userId], [hourlyWrites, userId], [dailyWrites, userId]);
  }

  const usage = await consumeRateLimits(checks);
  const daily = usage.results.find((r) => r.rule === dailyWrites);
  if (daily && daily.count >= dailyWrites.limit) {
    void alertDailyWriteCap(userId).catch(() =>
      console.error('Daily write cap Discord alert failed'),
    );
  }
  checkLimits(usage);
};

/** Counts one send_feedback call and throws `rate_limited` past 5 an hour. */
export const consumeFeedbackLimit = async (userId: number) =>
  checkLimits(await consumeRateLimits([[hourlyFeedback, String(userId)]]));

/** Charge actual inserts in the write transaction. A rejected batch rolls back both counters too. */
export const consumeNewPeopleLimit = async (
  tx: Prisma.TransactionClient,
  userId: number,
  count: number,
) => {
  if (!count) return;
  checkLimits(
    await consumeRateLimits(
      [
        [hourlyPeople, String(userId)],
        [dailyPeople, String(userId)],
      ],
      { tx, count },
    ),
  );
};

const checkLimits = ({
  allowed,
  results,
  retryAfterSeconds,
}: Awaited<ReturnType<typeof consumeRateLimits<ApiRule>>>) => {
  if (allowed) return;

  const limits = results
    .filter((r) => !r.allowed)
    .map(({ rule }) => `${rule.limit} ${rule.label}`)
    .join('; ');
  throw new ApiError('rate_limited', `Rate limit exceeded: ${limits}.`, {
    retryAfterSeconds: Math.max(1, retryAfterSeconds),
  });
};
