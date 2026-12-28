import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import {
  RECEIPTS_PAUSED_MESSAGE,
  RECEIPT_DAY_LIMIT_MESSAGE,
  RECEIPT_MONTH_LIMIT_MESSAGE,
} from '~/lib/constants';
import { db } from '~/server/db';
import { RateLimitedError, consumeRateLimit } from '~/server/rateLimit';
import { getDocumentUploadUrl, newReceiptKey } from '~/server/storage';

/** Most receipt upload links in any 24 hours (`day`) and any 30 days (`month`). */
export const RECEIPT_UPLOAD_LIMITS = {
  user: { day: 100, month: 500 },
  /** Everyone together, so many accounts can't fill the storage. Pauses uploads for all. */
  global: { day: 2_000, month: 40_000 },
};

const DAY_MS = 24 * 60 * 60_000;
const WINDOW_MS = { day: DAY_MS, month: 30 * DAY_MS };

const RULES = (['user', 'global'] as const).flatMap((scope) =>
  (['day', 'month'] as const).map((window) => ({
    scope,
    window,
    limit: RECEIPT_UPLOAD_LIMITS[scope][window],
  })),
);

/** The limits already reached, and when each one next has room. */
const findReached = async (client: Prisma.TransactionClient, userId: number, now: number) => {
  const reached: ((typeof RULES)[number] & { waitMs: number })[] = [];
  for (const rule of RULES) {
    const since = now - WINDOW_MS[rule.window];
    // There is room again once the oldest link that fills the limit leaves the window.
    const filling = await client.receiptUpload.findFirst({
      where: {
        createdAt: { gt: new Date(since) },
        ...('user' === rule.scope ? { userId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      skip: rule.limit - 1,
      select: { createdAt: true },
    });
    if (filling) reached.push({ ...rule, waitMs: filling.createdAt.getTime() - since });
  }
  return reached;
};

/** Logs once per window, across replicas. Never fails the upload. */
const logOnce = async (name: string, window: keyof typeof WINDOW_MS, log: () => void) => {
  const rule = {
    name: `receipts:${name}:${window}`,
    limit: 1,
    windowSeconds: WINDOW_MS[window] / 1000,
  };
  try {
    if ((await consumeRateLimit(rule, 'all')).allowed) log();
  } catch (error) {
    console.error('[receipts] could not log', name, error);
  }
};

const refuse = async (reached: Awaited<ReturnType<typeof findReached>>) => {
  for (const { scope, window, limit } of reached) {
    if ('global' === scope) {
      await logOnce('global-limit', window, () =>
        console.error('[receipts] global upload limit reached', { window, limit }),
      );
    }
  }
  const last = reached.reduce((a, b) => (b.waitMs > a.waitMs ? b : a));
  throw new TRPCError({
    code: 'TOO_MANY_REQUESTS',
    message:
      'global' === last.scope
        ? RECEIPTS_PAUSED_MESSAGE
        : 'day' === last.window
          ? RECEIPT_DAY_LIMIT_MESSAGE
          : RECEIPT_MONTH_LIMIT_MESSAGE,
    cause: new RateLimitedError(Math.max(1, Math.ceil(last.waitMs / 1000))),
  });
};

/** Counts one link against the person's and everyone's limits, or refuses and counts nothing. */
const countUpload = async (userId: number) => {
  // Most refusals end here, without waiting for the lock.
  const early = await findReached(db, userId, Date.now());
  if (early.length) return refuse(early);

  const { reached, today } = await db.$transaction(async (tx) => {
    // One at a time for everyone, so links issued at the same moment can't pass a limit together.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('receipt-upload'))`;
    const now = Date.now();
    const reached = await findReached(tx, userId, now);
    if (reached.length) return { reached, today: 0 };

    await tx.receiptUpload.create({ data: { userId, createdAt: new Date(now) } });
    await tx.receiptUpload.deleteMany({
      where: { createdAt: { lt: new Date(now - WINDOW_MS.month) } },
    });
    const today = await tx.receiptUpload.count({
      where: { createdAt: { gt: new Date(now - DAY_MS) } },
    });
    return { reached, today };
  });
  if (reached.length) return refuse(reached);

  const { day } = RECEIPT_UPLOAD_LIMITS.global;
  if (today >= day / 2) {
    await logOnce('global-half', 'day', () =>
      console.warn('[receipts] half of the global daily upload limit used', { today, limit: day }),
    );
  }
};

/**
 * The only way to get a receipt upload link, for the app, the web, the API and MCP, so they share
 * the limits. Counted when issued: the upload itself goes straight to storage.
 */
export const issueReceiptUpload = async (
  userId: number,
  file: { name: string; type: string; size: number },
  { exactFile = true } = {},
) => {
  const key = newReceiptKey(userId, file.name);
  const url = await getDocumentUploadUrl(key, file.type, exactFile ? file.size : undefined);
  await countUpload(userId);
  return { key, url };
};
