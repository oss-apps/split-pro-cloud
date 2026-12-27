import { type Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { z } from 'zod/v4';

import { db } from '~/server/db';

import { ApiError, IdempotencyClaimLostError } from './errors';

/**
 * Idempotent writes. A write sent with a key runs once per user and key: a retry with the same
 * key and the same input gets the first result back (nothing is done again), the same key with
 * another input is refused, and a retry while the first is still running is told to wait.
 *
 * The result is written in the same transaction as the change (see `ExpenseWriteExtras`), so a
 * change is never committed without its result: a crash in between can't make a retry do it
 * twice. Each claim belongs to one attempt: when a stalled attempt's claim is taken over by a
 * retry, the stalled one can no longer record a result, and its change rolls back with it. Keys
 * are kept for a day.
 */

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60_000;
/** A claim this old without a result belongs to a request that died before committing anything. */
const ABANDONED_AFTER_MS = 5 * 60_000;

export type ClaimOptions = {
  /** Put before the stored key, so keys from different callers never meet. */
  keyPrefix?: string;
  /** When a claim without a result may be taken over; safe at any age, see above. */
  abandonedAfterMs?: number;
};

export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[\x21-\x7E]+$/, { error: 'Use visible ASCII characters only, e.g. a UUID' });

/** Same JSON whatever the order of object keys. */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (value && 'object' === typeof value) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => undefined !== v)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
};

export const hashRequest = (operation: string, input: unknown) =>
  createHash('sha256')
    .update(JSON.stringify([operation, canonical(input)]))
    .digest('hex');

export type Claim =
  | { kind: 'replay'; response: unknown }
  | { kind: 'claimed'; userId: number; key: string; attemptId: string };

/** Claims a key for this request, or returns the result to replay. */
export const claimIdempotencyKey = async (
  userId: number,
  rawKey: string,
  operation: string,
  requestHash: string,
  options: ClaimOptions = {},
): Promise<Claim> => {
  const parsed = idempotencyKeySchema.safeParse(rawKey);
  if (!parsed.success) {
    throw new ApiError('invalid_input', `Idempotency key: ${parsed.error.issues[0]?.message}`, {
      details: { issues: [{ field: 'idempotency_key', message: parsed.error.issues[0]?.message }] },
    });
  }

  const { keyPrefix = '', abandonedAfterMs = ABANDONED_AFTER_MS } = options;
  const key = `${keyPrefix}${rawKey}`;

  // Expired keys are free again; cleaned up opportunistically, there is no cron for this.
  db.apiIdempotencyKey
    .deleteMany({ where: { expiresAt: { lt: new Date() } } })
    .catch(console.error);

  const attemptId = randomUUID();
  const inserted = await db.$executeRaw`
    INSERT INTO "ApiIdempotencyKey" ("userId", "key", "operation", "requestHash", "attemptId", "expiresAt")
    VALUES (${userId}, ${key}, ${operation}, ${requestHash}, ${attemptId}, ${new Date(Date.now() + IDEMPOTENCY_TTL_MS)})
    ON CONFLICT ("userId", "key") DO UPDATE SET
      "operation" = EXCLUDED."operation",
      "requestHash" = EXCLUDED."requestHash",
      "attemptId" = EXCLUDED."attemptId",
      "response" = NULL,
      "createdAt" = NOW(),
      "completedAt" = NULL,
      "expiresAt" = EXCLUDED."expiresAt"
    WHERE "ApiIdempotencyKey"."expiresAt" < NOW()
       OR ("ApiIdempotencyKey"."completedAt" IS NULL
           AND "ApiIdempotencyKey"."createdAt" < ${new Date(Date.now() - abandonedAfterMs)}
           AND "ApiIdempotencyKey"."requestHash" = EXCLUDED."requestHash")`;

  if (1 === inserted) {
    return { kind: 'claimed', userId, key, attemptId };
  }

  const existing = await db.apiIdempotencyKey.findUnique({
    where: { userId_key: { userId, key } },
  });
  if (!existing) {
    // Released between the insert and the read: try once more.
    return claimIdempotencyKey(userId, rawKey, operation, requestHash, options);
  }
  if (existing.operation !== operation || existing.requestHash !== requestHash) {
    throw new ApiError(
      'idempotency_key_reused',
      `This idempotency key was already used for a different request${existing.operation !== operation ? ` (${existing.operation})` : ''}. Use a new key for a new request; reuse a key only to retry the exact same request.`,
    );
  }
  if (null === existing.completedAt) {
    throw new ApiError(
      'idempotency_in_progress',
      'The first request with this idempotency key is still running. Retry in a moment with the same key.',
      { retryAfterSeconds: 2 },
    );
  }
  // Stored as JSON text inside the jsonb, so the replay is byte for byte the first response.
  return {
    kind: 'replay',
    response:
      'string' === typeof existing.response
        ? (JSON.parse(existing.response) as unknown)
        : existing.response,
  };
};

/** Records the result of a claimed key, through `client` (the change's transaction if any). */
export const completeIdempotencyKey = async (
  client: Prisma.TransactionClient,
  claim: Extract<Claim, { kind: 'claimed' }>,
  response: unknown,
) => {
  // Only while this attempt still holds the key; otherwise the change in this transaction rolls
  // back. An upsert, not an update: an update reads the table, which in a serializable transaction
  // makes unrelated people's writes conflict with each other. A missing claim comes back without
  // `completedAt`.
  const [row] = await client.$queryRaw<{ completedAt: Date | null }[]>`
    INSERT INTO "ApiIdempotencyKey" ("userId", "key", "operation", "requestHash", "attemptId", "expiresAt")
    VALUES (${claim.userId}, ${claim.key}, '', '', ${claim.attemptId}, ${new Date()})
    ON CONFLICT ("userId", "key") DO UPDATE SET
      "response" = to_jsonb(${JSON.stringify(response)}::text),
      "completedAt" = ${new Date()}
    WHERE "ApiIdempotencyKey"."attemptId" = ${claim.attemptId}
      AND "ApiIdempotencyKey"."completedAt" IS NULL
    RETURNING "completedAt"`;
  if (!row?.completedAt) {
    throw new IdempotencyClaimLostError('Another attempt now holds this idempotency key');
  }
};

/** Frees a claimed key after the request failed without changing anything. */
export const releaseIdempotencyKey = async (claim: Extract<Claim, { kind: 'claimed' }>) => {
  await db.apiIdempotencyKey.deleteMany({
    where: { userId: claim.userId, key: claim.key, attemptId: claim.attemptId, completedAt: null },
  });
};
