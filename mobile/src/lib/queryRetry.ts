import { TRPCClientError } from '@trpc/client';

import { isStalledError } from './queryFetch';

export const isUnauthorizedError = (error: unknown) =>
  error instanceof TRPCClientError &&
  ('UNAUTHORIZED' === error.data?.code || 401 === error.data?.httpStatus);

/**
 * Whether a failed query is tried again. The default, and what a query's own `retry` builds on.
 * A stalled request already took 20 seconds, so it gets one retry instead of two.
 */
export const retryQuery = (failureCount: number, error: unknown) =>
  !isUnauthorizedError(error) && (isStalledError(error) ? 1 : 2) > failureCount;
