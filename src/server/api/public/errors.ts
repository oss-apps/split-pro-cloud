import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';

import { ARCHIVED_GROUP_MESSAGE } from '~/server/api/services/groupArchiveGuard';
import { BALANCE_CONFLICT_MESSAGE } from '~/server/api/services/balanceTransaction';
import { RateLimitedError } from '~/server/rateLimit';
import { AMOUNT_TOO_LARGE_MESSAGE } from '~/utils/numbers';
import { InvalidExpenseError } from '~/utils/splits';

/**
 * The one error shape of the public API, for REST (as the response body, with the HTTP status)
 * and MCP (as a tool result with `isError: true` whose text ends with the code).
 * Codes are stable and documented in the OpenAPI document; messages say what to change.
 */

export const API_ERROR_CODES = {
  unauthorized: { status: 401, retryable: false, summary: 'No valid API key or access token.' },
  insufficient_scope: {
    status: 403,
    retryable: false,
    summary: 'The key or token is read-only and this operation writes.',
  },
  forbidden: {
    status: 403,
    retryable: false,
    summary: 'Not allowed, e.g. someone you have no expenses, friendship or group with.',
  },
  not_found: {
    status: 404,
    retryable: false,
    summary:
      'No such expense, group or person that you can see. Ids from other accounts are never found.',
  },
  invalid_input: {
    status: 400,
    retryable: false,
    summary: 'A field is missing, malformed or out of range. `details.issues` lists each one.',
  },
  amounts_do_not_add_up: {
    status: 422,
    retryable: false,
    summary:
      'Exact amounts, percentages or paid amounts do not add up to the expense amount. `details` has the totals.',
  },
  // No longer returned; kept because it's in the published list of codes
  multi_payer_disabled: {
    status: 422,
    retryable: false,
    summary: 'Several payers were sent, but expenses paid by several people are not enabled.',
  },
  group_archived: {
    status: 409,
    retryable: false,
    summary: 'The group is archived and read-only. Unarchive it in the app first.',
  },
  expense_deleted: { status: 409, retryable: false, summary: 'The expense was deleted.' },
  idempotency_key_reused: {
    status: 422,
    retryable: false,
    summary: 'The idempotency key was already used with a different request.',
  },
  idempotency_in_progress: {
    status: 409,
    retryable: true,
    summary: 'A request with this idempotency key is still running. Retry shortly.',
  },
  conflict: {
    status: 409,
    retryable: true,
    summary: 'Someone changed the same balances at the same moment. Retry the same request.',
  },
  rate_limited: {
    status: 429,
    retryable: true,
    summary: 'Too many requests. Wait `retry_after_seconds` (also the Retry-After header).',
  },
  internal_error: {
    status: 500,
    retryable: true,
    summary: 'Something failed on our side. Retrying with the same idempotency key is safe.',
  },
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_CODES;

/** Thrown inside a change's transaction when another attempt now holds its idempotency key. */
export class IdempotencyClaimLostError extends Error {}

export type ApiErrorBody = {
  error: {
    code: ApiErrorCode;
    message: string;
    retryable: boolean;
    retry_after_seconds?: number;
    details?: Record<string, unknown>;
  };
};

export class ApiError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly options: { details?: Record<string, unknown>; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.status = API_ERROR_CODES[code].status;
    this.retryable = API_ERROR_CODES[code].retryable;
  }

  toBody(): ApiErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        retryable: this.retryable,
        ...(undefined !== this.options.retryAfterSeconds
          ? { retry_after_seconds: this.options.retryAfterSeconds }
          : {}),
        ...(this.options.details ? { details: this.options.details } : {}),
      },
    };
  }
}

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(Object.keys(API_ERROR_CODES) as [ApiErrorCode, ...ApiErrorCode[]]),
    message: z.string(),
    retryable: z.boolean(),
    retry_after_seconds: z.number().int().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

const formatPath = (path: PropertyKey[]) =>
  path.reduce<string>(
    (text, part) =>
      'number' === typeof part
        ? `${text}[${part}]`
        : text
          ? `${text}.${String(part)}`
          : String(part),
    '',
  );

/** A zod validation failure as `invalid_input`, naming every field that is wrong. */
export const fromZodError = (error: z.ZodError) => {
  const issues = error.issues.map((issue) => ({
    field: formatPath(issue.path) || '(input)',
    message:
      'unrecognized_keys' === issue.code
        ? `Unknown field${1 < issue.keys.length ? 's' : ''} ${issue.keys.map((key) => `"${key}"`).join(', ')}: remove ${1 < issue.keys.length ? 'them' : 'it'}`
        : issue.message,
  }));
  const summary = issues.map((issue) => `${issue.field}: ${issue.message}`).join('; ');
  return new ApiError('invalid_input', `Invalid input. ${summary}`, { details: { issues } });
};

const ADD_UP_PATTERN = /add up|do not match|does not add up/i;

const fromMessage = (message: string): ApiError => {
  if (ARCHIVED_GROUP_MESSAGE === message) {
    return new ApiError('group_archived', message);
  }
  if ('Deleted expenses cannot be edited' === message) {
    return new ApiError('expense_deleted', 'This expense was deleted, so it cannot be edited.');
  }
  if (AMOUNT_TOO_LARGE_MESSAGE === message) {
    return new ApiError('invalid_input', message, {
      details: { issues: [{ field: 'amount', message }] },
    });
  }
  if (ADD_UP_PATTERN.test(message)) {
    return new ApiError('amounts_do_not_add_up', message);
  }
  return new ApiError('invalid_input', message);
};

/** Any error from an operation (ours, the services', zod's) as an ApiError. */
export const toApiError = (error: unknown): ApiError => {
  if (error instanceof ApiError) {
    return error;
  }
  if (error instanceof z.ZodError) {
    return fromZodError(error);
  }
  if (error instanceof InvalidExpenseError) {
    return fromMessage(error.message);
  }
  if (error instanceof IdempotencyClaimLostError) {
    return new ApiError(
      'idempotency_in_progress',
      'A retry with this idempotency key took over while this request was stalled, and nothing was saved by this one. Retry with the same key to get the result.',
      { retryAfterSeconds: 2 },
    );
  }
  if (error instanceof RateLimitedError) {
    return new ApiError('rate_limited', 'Too many requests.', {
      retryAfterSeconds: error.retryAfterSeconds,
    });
  }
  if (error instanceof TRPCError) {
    switch (error.code) {
      case 'BAD_REQUEST':
        return fromMessage(error.message);
      case 'NOT_FOUND':
        return new ApiError('not_found', error.message);
      case 'FORBIDDEN':
      case 'UNAUTHORIZED':
        return new ApiError('forbidden', error.message);
      case 'CONFLICT':
        return new ApiError(
          'conflict',
          BALANCE_CONFLICT_MESSAGE === error.message
            ? 'Someone else updated these balances at the same moment. Retry the same request.'
            : 'This expense was changed since you read it. Read it again (get_expense) and resend your change.',
        );
      case 'TOO_MANY_REQUESTS':
        return new ApiError('rate_limited', 'Too many requests.', {
          retryAfterSeconds:
            error.cause instanceof RateLimitedError ? error.cause.retryAfterSeconds : 60,
        });
      default:
        break;
    }
  }
  // Never echo unknown errors: they can contain internals. Logged by the caller.
  return new ApiError(
    'internal_error',
    'Something went wrong on our side. Retrying with the same idempotency key is safe.',
  );
};

/** The text an MCP client shows the model: what went wrong and how to go on. */
export const toToolErrorText = (error: ApiError) => {
  const parts = [/[.!?)]$/.test(error.message) ? error.message : `${error.message}.`];
  if ('rate_limited' === error.code && error.options.retryAfterSeconds) {
    parts.push(`Wait ${error.options.retryAfterSeconds} seconds before retrying.`);
  } else if (error.retryable) {
    parts.push('This is temporary: retry the same call with the same idempotency_key.');
  } else {
    parts.push(
      'Fix the request before trying again; retrying it unchanged will fail the same way.',
    );
  }
  parts.push(`(error code: ${error.code})`);
  return parts.join(' ');
};
