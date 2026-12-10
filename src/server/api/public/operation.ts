import { type Prisma } from '@prisma/client';
import { type z } from 'zod/v4';

import { ApiError, fromZodError, toApiError } from './errors';
import {
  type Claim,
  claimIdempotencyKey,
  completeIdempotencyKey,
  hashRequest,
  releaseIdempotencyKey,
} from './idempotency';
import { type Principal, SCOPE_WRITE, canWrite } from './principal';
import { consumeApiRateLimit } from './rateLimits';

/**
 * One operation of the public API, defined once and served twice: as a REST route (and in the
 * OpenAPI document) and as an MCP tool. Both doors run it through `runOperation`, so they share
 * the scope check, rate limits, validation, idempotency and errors.
 */
export type Operation<I extends z.ZodObject = z.ZodObject, O extends z.ZodType = z.ZodType> = {
  /** snake_case, also the MCP tool name */
  name: string;
  /** Human title, e.g. "Create an expense" */
  title: string;
  /** What it does, when to use it, its side effects */
  description: string;
  scope: 'read' | 'write';
  /** Changes or removes something that exists, or is financial and irreversible */
  destructive: boolean;
  input: I;
  output: O;
  rest: { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string };
  /** One line for the MCP text content, next to the structured result. */
  summarize: (output: z.infer<O>) => string;
  handler: (ctx: OperationContext, input: z.infer<I>) => Promise<z.infer<O>>;
};

export type OperationContext = {
  principal: Principal;
  /**
   * For writes: records the result in the transaction that makes the change, so an idempotent
   * retry replays it. Call it inside the service's transaction; calling it again is harmless.
   */
  recordResult: (client: Prisma.TransactionClient, result: unknown) => Promise<void>;
};

export const defineOperation = <I extends z.ZodObject, O extends z.ZodType>(op: Operation<I, O>) =>
  op as unknown as Operation;

export type OperationResult = { output: unknown; replayed: boolean };

/**
 * Runs an operation for a principal. Throws ApiError only. `rawInput` is the JSON the caller sent;
 * `idempotencyKey` is only honored for writes.
 */
export const runOperation = async (
  op: Operation,
  principal: Principal,
  rawInput: unknown,
  idempotencyKey?: string | null,
): Promise<OperationResult> => {
  const isWrite = 'write' === op.scope;
  if (isWrite && !canWrite(principal)) {
    throw new ApiError(
      'insufficient_scope',
      `${op.name} changes data, but this ${'oauth' === principal.credential.kind ? 'connection' : 'API key'} is read-only. ${'oauth' === principal.credential.kind ? 'Reconnect the app and allow changes' : 'Create a read and write key in SplitPro (Account > API & AI)'} to use it.`,
      { details: { required_scope: SCOPE_WRITE } },
    );
  }

  await consumeApiRateLimit(principal, isWrite);

  const parsed = op.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw fromZodError(parsed.error);
  }
  const input = parsed.data;

  let claim: Claim | null = null;
  if (isWrite && idempotencyKey) {
    claim = await claimIdempotencyKey(
      principal.user.id,
      idempotencyKey,
      op.name,
      hashRequest(op.name, input),
    );
    if ('replay' === claim.kind) {
      return { output: claim.response, replayed: true };
    }
  }
  const claimed = claim && 'claimed' === claim.kind ? claim : null;

  let recorded = false;
  const ctx: OperationContext = {
    principal,
    recordResult: async (client, result) => {
      if (claimed) {
        await completeIdempotencyKey(client, claimed, result);
      }
      recorded = true;
    },
  };

  let output: unknown;
  try {
    output = await op.handler(ctx, input);
  } catch (error) {
    if (claimed && !recorded) {
      await releaseIdempotencyKey(claimed).catch(console.error);
    }
    const apiError = toApiError(error);
    if ('internal_error' === apiError.code) {
      // The error, never the input or credentials (they can hold names and keys).
      console.error(`API operation ${op.name} failed`, error);
    }
    throw apiError;
  }

  // Writes that changed nothing (e.g. deleting what was already deleted) record it here.
  if (claimed && !recorded) {
    const { db } = await import('~/server/db');
    await completeIdempotencyKey(db, claimed, output);
  }

  const check = op.output.safeParse(output);
  if (!check.success) {
    console.error(`API operation ${op.name} returned output not matching its schema`, check.error.issues);
  }

  return { output, replayed: false };
};
