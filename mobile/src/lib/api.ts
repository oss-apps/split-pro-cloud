import { TRPCClientError, type TRPCLink, httpBatchLink, splitLink } from '@trpc/client';
import { createTRPCReact } from '@trpc/react-query';
import { type inferRouterInputs, type inferRouterOutputs } from '@trpc/server';
import superjson from 'superjson';

import type { AppRouter } from '~/server/api/root';

import { getAuthToken } from '@/store/authStore';

import { API_URL } from './config';
import { queryFetch } from './queryFetch';
import { getRequestHeaders } from './requestHeaders';

/** Typed tRPC hooks for the web app's router, e.g. `api.user.me.useQuery()`. */
export const api = createTRPCReact<AppRouter>();

type QueryPath = `user.${keyof RouterOutputs['user']}` | `group.${keyof RouterOutputs['group']}`;

/** These return a whole history, so they can take seconds. */
const FULL_HISTORY = [
  'user.getAllExpenses',
  'user.getExpensesWithFriend',
  'group.getExpenses',
] satisfies QueryPath[];

const batchLink = () =>
  httpBatchLink<AppRouter>({
    url: `${API_URL}/api/trpc`,
    fetch: queryFetch,
    headers: () => getRequestHeaders(getAuthToken()),
  });

/**
 * A batch is answered when its slowest query is, so each history gets a request of its own:
 * Balances, which loads along with the Activity tab, doesn't wait for it. They're batch links
 * because `httpLink` would send at once, ahead of the other queries.
 */
const link = FULL_HISTORY.reduce<TRPCLink<AppRouter>>(
  (rest, path) =>
    splitLink({ condition: (op) => path === op.path, true: batchLink(), false: rest }),
  batchLink(),
);

export const createTrpcClient = () =>
  api.createClient({
    // AppRouter's types point at the web's copy of superjson. Same library, separate declarations.
    transformer: superjson as unknown as AppRouter['_def']['_config']['transformer'],
    links: [link],
  });

export const isUnauthorizedError = (error: unknown) =>
  error instanceof TRPCClientError &&
  ('UNAUTHORIZED' === error.data?.code || 401 === error.data?.httpStatus);

/** e.g. `RouterOutputs['user']['getBalances']` */
export type RouterInputs = inferRouterInputs<AppRouter>;
export type RouterOutputs = inferRouterOutputs<AppRouter>;
