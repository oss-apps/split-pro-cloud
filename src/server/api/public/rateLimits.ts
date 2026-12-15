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

  const { allowed, results, retryAfterSeconds } = await consumeRateLimits(checks);
  const daily = results.find((r) => r.rule === dailyWrites);
  if (daily && daily.count >= dailyWrites.limit) {
    void alertDailyWriteCap(userId).catch(() =>
      console.error('Daily write cap Discord alert failed'),
    );
  }
  if (allowed) return;

  const limits = results
    .filter((r) => !r.allowed)
    .map(({ rule }) => `${rule.limit} ${rule.label}`)
    .join('; ');
  throw new ApiError('rate_limited', `Rate limit exceeded: ${limits}.`, {
    retryAfterSeconds: Math.max(1, retryAfterSeconds),
  });
};
