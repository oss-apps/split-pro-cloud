import { db } from '~/server/db';

export type RateLimitRule = {
  /** Unique prefix for this rule, e.g. `email-send:email:15m` */
  name: string;
  limit: number;
  windowSeconds: number;
};

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
};

/**
 * The cause of a tRPC TOO_MANY_REQUESTS error, so the client gets `retryAfterSeconds` in the error
 * data.
 */
export class RateLimitedError extends Error {
  constructor(public retryAfterSeconds: number) {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    super(`Too many attempts. Try again in ${minutes} minute${1 === minutes ? '' : 's'}.`);
  }
}

/**
 * Counts one hit for `key` under `rule` and reports whether it is still within the limit.
 * Fixed windows, stored in Postgres so they survive restarts and deploys.
 */
export async function consumeRateLimit(rule: RateLimitRule, key: string): Promise<RateLimitResult> {
  const rows = await db.$queryRaw<{ count: number; expiresAt: Date }[]>`
    INSERT INTO "RateLimit" ("key", "count", "windowStart", "expiresAt")
    VALUES (${`${rule.name}:${key}`}, 1, NOW(), NOW() + make_interval(secs => ${rule.windowSeconds}))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."expiresAt" <= NOW() THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."expiresAt" <= NOW() THEN NOW() ELSE "RateLimit"."windowStart" END,
      "expiresAt" = CASE WHEN "RateLimit"."expiresAt" <= NOW() THEN EXCLUDED."expiresAt" ELSE "RateLimit"."expiresAt" END
    RETURNING "count", "expiresAt"
  `;

  // Opportunistic cleanup, there is no cron for this.
  db.$executeRaw`DELETE FROM "RateLimit" WHERE "expiresAt" < NOW()`.catch(console.error);

  const row = rows[0];
  if (!row) {
    return { allowed: true, count: 0, retryAfterSeconds: 0 };
  }

  return {
    allowed: row.count <= rule.limit,
    count: row.count,
    retryAfterSeconds: Math.max(0, Math.ceil((row.expiresAt.getTime() - Date.now()) / 1000)),
  };
}

/**
 * Consumes every rule and returns each result and the longest wait for any exceeded rule.
 */
export async function consumeRateLimits<T extends RateLimitRule>(checks: [T, string][]) {
  const results = await Promise.all(
    checks.map(async ([rule, key]) => ({ rule, ...(await consumeRateLimit(rule, key)) })),
  );
  const blocked = results.filter((r) => !r.allowed);

  return {
    allowed: blocked.length === 0,
    results,
    retryAfterSeconds: Math.max(0, ...blocked.map((r) => r.retryAfterSeconds)),
  };
}

export async function resetRateLimit(rule: RateLimitRule, key: string) {
  await db.rateLimit.deleteMany({ where: { key: `${rule.name}:${key}` } });
}
