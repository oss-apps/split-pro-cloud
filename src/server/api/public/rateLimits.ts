import { type RateLimitRule, consumeRateLimits } from '~/server/rateLimit';

import { ApiError } from './errors';
import { type Principal } from './principal';

/** Every call, per key or connected app. */
export const API_REQUEST_RULE: RateLimitRule = {
  name: 'api:request:1m',
  limit: 120,
  windowSeconds: 60,
};
/** Writes, per user across all their keys and apps. */
export const API_WRITE_RULE: RateLimitRule = { name: 'api:write:1m', limit: 30, windowSeconds: 60 };

/** Counts one call and throws `rate_limited` (with how long to wait) when over a limit. */
export const consumeApiRateLimit = async (principal: Principal, isWrite: boolean) => {
  const result = await consumeRateLimits([
    [API_REQUEST_RULE, `${principal.credential.kind}:${principal.credential.id}`],
    ...(isWrite ? [[API_WRITE_RULE, String(principal.user.id)] as [RateLimitRule, string]] : []),
  ]);
  if (!result.allowed) {
    throw new ApiError(
      'rate_limited',
      `Too many requests: at most ${API_REQUEST_RULE.limit} calls a minute per key or app, and ${API_WRITE_RULE.limit} changes a minute per account. Wait ${result.retryAfterSeconds} seconds.`,
      { retryAfterSeconds: Math.max(1, result.retryAfterSeconds) },
    );
  }
};
