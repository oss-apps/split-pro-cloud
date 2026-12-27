import { createNextApiHandler } from '@trpc/server/adapters/next';

import { env } from '~/env';
import { appRouter } from '~/server/api/root';
import { createTRPCContext } from '~/server/api/trpc';
import { USER_ID_HEADER } from '~/utils/pageUser';

// export API handler
export default createNextApiHandler({
  router: appRouter,
  createContext: createTRPCContext,
  // Browsers would otherwise keep answers on disk after signing out
  responseMeta: ({ ctx }) => ({
    headers: {
      'Cache-Control': 'no-store',
      ...(ctx?.session && { [USER_ID_HEADER]: String(ctx.session.user.id) }),
    },
  }),
  onError:
    env.NODE_ENV === 'development'
      ? ({ path, error }) => {
          console.error(`❌ tRPC failed on ${path ?? '<no-path>'}: ${error.message}`);
        }
      : undefined,
});
