import { ApiScope } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { MAX_KEYS_PER_USER, createApiKey, listApiKeys, revokeApiKey } from '~/server/api/public/apiKeys';
import { getMcpUrl, getRestBaseUrl, isApiEnabled } from '~/server/api/public/config';
import { listConnections, revokeConnection } from '~/server/api/public/oauth/tokens';
import { createTRPCRouter, protectedProcedure } from '~/server/api/trpc';
import { db } from '~/server/db';
import { RateLimitedError, consumeRateLimit } from '~/server/rateLimit';

/** Settings > API & AI: personal API keys. Everything here 404s while API_ENABLED is off. */
const apiProcedure = protectedProcedure.use(({ next }) => {
  if (!isApiEnabled()) {
    throw new TRPCError({ code: 'NOT_FOUND' });
  }
  return next();
});

const KEY_CREATE_RULE = { name: 'api-key-create:1h', limit: 10, windowSeconds: 60 * 60 };

export const apiAccessRouter = createTRPCRouter({
  list: apiProcedure.query(async ({ ctx }) => ({
    keys: await listApiKeys(ctx.session.user.id),
    connections: (await listConnections(ctx.session.user.id)).map((grant) => ({
      id: grant.id,
      name: grant.clientName,
      canWrite: grant.scope.split(' ').includes('splitpro.write'),
      createdAt: grant.createdAt,
      lastUsedAt: grant.lastUsedAt,
    })),
    restBaseUrl: getRestBaseUrl(),
    mcpUrl: getMcpUrl(),
  })),

  /** Returns the key once; only its hash is kept. */
  createKey: apiProcedure
    .input(z.object({ name: z.string().trim().min(1).max(60), scope: z.nativeEnum(ApiScope) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const limit = await consumeRateLimit(KEY_CREATE_RULE, String(userId));
      if (!limit.allowed) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: 'Too many keys created. Try again later.',
          cause: new RateLimitedError(limit.retryAfterSeconds),
        });
      }
      const active = await db.apiKey.count({ where: { userId, revokedAt: null } });
      if (active >= MAX_KEYS_PER_USER) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `You can have at most ${MAX_KEYS_PER_USER} keys. Revoke one you don't use first.`,
        });
      }
      const { key, row } = await createApiKey(userId, input.name, input.scope);
      return { key, id: row.id, name: row.name, prefix: row.prefix, scope: row.scope };
    }),

  /** Disconnects an app: all its tokens stop working at once. */
  revokeConnection: apiProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      if (!(await revokeConnection(ctx.session.user.id, input.id))) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Connection not found' });
      }
      return { revoked: true };
    }),

  revokeKey: apiProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      if (!(await revokeApiKey(ctx.session.user.id, input.id))) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Key not found' });
      }
      return { revoked: true };
    }),
});
