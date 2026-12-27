import { type Expense } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { ApiError, IdempotencyClaimLostError } from '~/server/api/public/errors';
import {
  type ClaimOptions,
  claimIdempotencyKey,
  completeIdempotencyKey,
  hashRequest,
  releaseIdempotencyKey,
} from '~/server/api/public/idempotency';
import { db } from '~/server/db';
import { type ExpenseWriteExtras } from './splitService';

/** Sent by the web and the app with a new expense: one per draft, the same on every retry. */
export const clientKeySchema = z
  .string()
  .regex(/^[\w-]{16,64}$/)
  .optional();

// The public API's keys can't contain a space, so its keys and the app's never meet.
const APP_KEYS: ClaimOptions = { keyPrefix: 'app ', abandonedAfterMs: 5_000 };
const MAX_WAIT_MS = 30_000;
const POLL_MS = 250;

export const STILL_SAVING_MESSAGE = 'This is still being saved. Try again in a moment.';
export const SAVED_THEN_DELETED_MESSAGE =
  'This was already saved and then deleted. Start again to add it as a new one.';
export const KEY_REUSED_MESSAGE =
  'This may already be saved with other details. Check your expenses before saving it again.';

/** Another attempt holds the key: it saves the expense, or its claim can soon be taken over. */
const isHeldByAnother = (error: unknown) =>
  error instanceof IdempotencyClaimLostError ||
  (error instanceof ApiError && 'idempotency_in_progress' === error.code);

/**
 * Saves a new expense once per draft. When the reply to a save is lost and the person taps Save
 * again, the retry has the same key and gets the expense already saved: nothing is added, no
 * balance moves and nobody is notified again. While the first try is still running, the retry
 * waits for it. Without a key (older apps and cached pages) this only calls `save`.
 */
export const saveExpenseOnce = async (
  userId: number,
  operation: string,
  { clientKey, ...input }: { clientKey?: string },
  save: (extras?: ExpenseWriteExtras) => Promise<Expense>,
): Promise<Expense> => {
  if (!clientKey) {
    return save();
  }

  const requestHash = hashRequest(operation, input);
  const deadline = Date.now() + MAX_WAIT_MS;

  const attempt = async (): Promise<Expense> => {
    const claim = await claimIdempotencyKey(userId, clientKey, operation, requestHash, APP_KEYS);
    if ('replay' === claim.kind) {
      const { id } = claim.response as { id: string };
      const saved = await db.expense.findUnique({ where: { id } });
      if (!saved || saved.deletedAt) {
        throw new TRPCError({ code: 'CONFLICT', message: SAVED_THEN_DELETED_MESSAGE });
      }
      return saved;
    }

    try {
      return await save({
        inTransaction: (tx, id) => completeIdempotencyKey(tx, claim, { id }),
      });
    } catch (error) {
      // Only frees a key without a result, so never one whose expense was committed.
      await releaseIdempotencyKey(claim).catch(console.error);
      throw error;
    }
  };

  const attemptUntilSaved = async (): Promise<Expense> => {
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof ApiError && 'idempotency_key_reused' === error.code) {
        throw new TRPCError({ code: 'CONFLICT', message: KEY_REUSED_MESSAGE });
      }
      if (!isHeldByAnother(error)) {
        throw error;
      }
      if (deadline <= Date.now()) {
        throw new TRPCError({ code: 'CONFLICT', message: STILL_SAVING_MESSAGE });
      }
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    return attemptUntilSaved();
  };

  return attemptUntilSaved();
};
