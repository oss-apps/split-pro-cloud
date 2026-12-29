import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import { db } from '~/server/db';
import { RateLimitedError, consumeRateLimit } from '~/server/rateLimit';

type Limits = { day: number; month: number };

/** One kind of upload, with limits of its own. */
export type UploadKind = {
  /** `ReceiptUpload.kind` */
  kind: 'receipt' | 'image';
  /** Most upload links in any 24 hours (`day`) and any 30 days (`month`). */
  limits: {
    user: Limits;
    /** Everyone together, so many accounts can't fill the storage. Pauses uploads for all. */
    global: Limits;
  };
  messages: Record<keyof Limits | 'paused', string>;
};

const DAY_MS = 24 * 60 * 60_000;
const WINDOW_MS = { day: DAY_MS, month: 30 * DAY_MS };

/** The limits already reached, and when each one next has room. */
const findReached = async (
  client: Prisma.TransactionClient,
  { kind, limits }: UploadKind,
  userId: number,
  now: number,
) => {
  const reached: {
    scope: 'user' | 'global';
    window: keyof Limits;
    limit: number;
    waitMs: number;
  }[] = [];
  for (const scope of ['user', 'global'] as const) {
    for (const window of ['day', 'month'] as const) {
      const limit = limits[scope][window];
      const since = now - WINDOW_MS[window];
      // There is room again once the oldest link that fills the limit leaves the window.
      const filling = await client.receiptUpload.findFirst({
        where: {
          kind,
          createdAt: { gt: new Date(since) },
          ...('user' === scope ? { userId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        skip: limit - 1,
        select: { createdAt: true },
      });
      if (filling) {
        reached.push({ scope, window, limit, waitMs: filling.createdAt.getTime() - since });
      }
    }
  }
  return reached;
};

/** Logs once per window, across replicas. Never fails the upload. */
const logOnce = async (name: string, window: keyof typeof WINDOW_MS, log: () => void) => {
  const rule = { name: `${name}:${window}`, limit: 1, windowSeconds: WINDOW_MS[window] / 1000 };
  try {
    if ((await consumeRateLimit(rule, 'all')).allowed) log();
  } catch (error) {
    console.error('[uploads] could not log', name, error);
  }
};

const refuse = async (
  { kind, messages }: UploadKind,
  reached: Awaited<ReturnType<typeof findReached>>,
) => {
  for (const { scope, window, limit } of reached) {
    if ('global' === scope) {
      await logOnce(`${kind}s:global-limit`, window, () =>
        console.error(`[${kind}s] global upload limit reached`, { window, limit }),
      );
    }
  }
  const last = reached.reduce((a, b) => (b.waitMs > a.waitMs ? b : a));
  throw new TRPCError({
    code: 'TOO_MANY_REQUESTS',
    message: messages['global' === last.scope ? 'paused' : last.window],
    cause: new RateLimitedError(Math.max(1, Math.ceil(last.waitMs / 1000))),
  });
};

/** Counts one link against the person's and everyone's limits, or refuses and counts nothing. */
export const countUpload = async (uploads: UploadKind, userId: number) => {
  const { kind, limits } = uploads;
  // Most refusals end here, without waiting for the lock.
  const early = await findReached(db, uploads, userId, Date.now());
  if (early.length) return refuse(uploads, early);

  const { reached, today } = await db.$transaction(async (tx) => {
    // One at a time for everyone, so links issued at the same moment can't pass a limit together.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${kind}-upload`}))`;
    const now = Date.now();
    const reached = await findReached(tx, uploads, userId, now);
    if (reached.length) return { reached, today: 0 };

    await tx.receiptUpload.create({ data: { kind, userId, createdAt: new Date(now) } });
    await tx.receiptUpload.deleteMany({
      where: { kind, createdAt: { lt: new Date(now - WINDOW_MS.month) } },
    });
    const today = await tx.receiptUpload.count({
      where: { kind, createdAt: { gt: new Date(now - DAY_MS) } },
    });
    return { reached, today };
  });
  if (reached.length) return refuse(uploads, reached);

  const { day } = limits.global;
  if (today >= day / 2) {
    await logOnce(`${kind}s:global-half`, 'day', () =>
      console.warn(`[${kind}s] half of the global daily upload limit used`, { today, limit: day }),
    );
  }
};
