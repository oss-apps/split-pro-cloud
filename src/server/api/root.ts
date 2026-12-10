import { groupRouter } from '~/server/api/routers/group';
import { apiAccessRouter } from './routers/apiAccess';
import { createTRPCRouter } from '~/server/api/trpc';
import { quickSplitRouter } from './routers/quickSplit';
import { recurringRouter } from './routers/recurring';
import { userRouter } from './routers/user';

/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */
export const appRouter = createTRPCRouter({
  apiAccess: apiAccessRouter,
  group: groupRouter,
  quickSplit: quickSplitRouter,
  recurring: recurringRouter,
  user: userRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
