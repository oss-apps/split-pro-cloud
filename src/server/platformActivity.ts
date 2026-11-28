import { type ClientPlatform, Prisma, PrismaClient } from '@prisma/client';

/**
 * Which platforms signed-in users call the API from, one `UserPlatformDay` row per user, platform
 * and UTC day, for the admin stats. Only the user id is kept: no user agent, IP or anything else.
 *
 * Requests never touch the database for this: they only add to an in-memory set, which a
 * background flusher writes in one short, capped transaction every 30 seconds, over a connection
 * of its own so a flush waiting on a lock never holds up the requests' pool. Each pair is tried
 * at most once a day per process, so a lost write is a lost data point, never a retry storm.
 */

/**
 * The platform a request came from, by its user agent, or null when it isn't one of ours.
 * - The iOS app (React Native on NSURLSession) sends `SplitPro/<build> CFNetwork/<v> Darwin/<v>`.
 * - The Android app (React Native on OkHttp) sends `okhttp/<version>`.
 * - Browsers, including in-app web views, send `Mozilla/5.0 (...)`.
 * The HQ client (`splitpro-hq/1`) and other tools aren't counted. They call the admin API with a
 * token, not a user session, so wouldn't be recorded anyway.
 */
export const classifyPlatform = (
  userAgent: string | string[] | undefined,
): ClientPlatform | null => {
  const ua = (Array.isArray(userAgent) ? userAgent[0] : userAgent)?.trim() ?? '';

  if ('' === ua || /^splitpro-hq\//i.test(ua)) {
    return null;
  }
  if (/^okhttp\//i.test(ua)) {
    return 'ANDROID';
  }
  // Safari and other browsers on Apple devices start with Mozilla and don't mention CFNetwork
  if (!/^Mozilla\//i.test(ua) && /\bCFNetwork\/\S+\s+Darwin\//i.test(ua)) {
    return 'IOS';
  }
  if (/^Mozilla\/5\.0 \(/i.test(ua)) {
    return 'WEB';
  }
  return null;
};

/** `YYYY-MM-DD` of the UTC day. */
const utcDayKey = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Remembers which (user, platform) pairs were already claimed today, so each is tried at most once
 * a day per process. Only today's pairs are kept: they're dropped when the UTC day changes, and
 * all at once if there are ever more than `maxEntries`, which only costs some repeat writes that
 * the database ignores.
 */
export const createPlatformDayDedup = (maxEntries = 100_000) => {
  let day = '';
  const seen = new Set<string>();

  return {
    /** True the first time a pair is seen on its UTC day. A claim is never given back. */
    claim: (userId: number, platform: ClientPlatform, now: Date) => {
      const today = utcDayKey(now);
      if (today !== day) {
        day = today;
        seen.clear();
      }
      const key = `${platform}:${userId}`;
      if (seen.has(key)) {
        return false;
      }
      if (seen.size >= maxEntries) {
        seen.clear();
      }
      seen.add(key);
      return true;
    },
    get size() {
      return seen.size;
    },
  };
};

export interface PlatformDay {
  day: string;
  platform: ClientPlatform;
  userId: number;
}

type Db = Pick<PrismaClient, '$transaction'>;

/**
 * The flusher's database URL: the app's, limited to one connection that it waits for at most two
 * seconds. Other query params (schema, sslmode, ...) are kept.
 */
export const flushDatabaseUrl = (databaseUrl: string) => {
  const url = new URL(databaseUrl);
  url.searchParams.set('connection_limit', '1');
  url.searchParams.set('pool_timeout', '2');
  return url.toString();
};

const globalForFlush = globalThis as unknown as { platformFlushDb?: PrismaClient };

/**
 * The flusher's own client, made on the first flush and kept on globalThis so dev reloads reuse
 * it. Throws, losing that batch, if there's no database URL; a failed connection fails the write.
 */
export const getFlushDb = (): Db => {
  if (!globalForFlush.platformFlushDb) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is not set');
    }
    globalForFlush.platformFlushDb = new PrismaClient({
      datasources: { db: { url: flushDatabaseUrl(databaseUrl) } },
      log: ['error'],
    });
  }
  return globalForFlush.platformFlushDb;
};

export const FLUSH_INTERVAL_MS = 30_000;
const MAX_PENDING = 50_000;
const MAX_BATCH = 5_000;

/**
 * Writes the rows in one short transaction that gives up rather than wait: at most 2 seconds per
 * statement and 200ms for a lock. Each row is written only while its user is live: the user row is
 * locked FOR SHARE, so a write racing an account deletion (which locks the row FOR UPDATE first)
 * waits for it, then sees `deletedAt` set and skips that user. Or it times out, losing the batch.
 */
export const writePlatformDays = async (db: Db, rows: PlatformDay[]) => {
  if (0 === rows.length) {
    return;
  }
  const values = Prisma.join(
    rows.map(
      ({ day, platform, userId }) =>
        Prisma.sql`(${day}::date, ${platform}::"ClientPlatform", ${userId}::int)`,
    ),
  );
  await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '2s'`);
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '200ms'`);
      await tx.$executeRaw`
        INSERT INTO "UserPlatformDay" ("day", "platform", "userId")
        SELECT v."day", v."platform", u."id"
        FROM (VALUES ${values}) AS v("day", "platform", "userId")
        JOIN "User" u ON u."id" = v."userId"
        WHERE u."deletedAt" IS NULL
        ORDER BY u."id"
        FOR SHARE OF u
        ON CONFLICT DO NOTHING
      `;
    },
    { maxWait: 2_000, timeout: 5_000 },
  );
};

/**
 * Collects (user, platform, day) triples from requests and writes them in the background. The
 * timer starts with the first triple, so builds, scripts and tests that never record one don't
 * get one, and it's unref'd so it never keeps a process alive. At most one flush runs at a time;
 * a tick while one is still running is skipped.
 */
export const createPlatformRecorder = ({
  getDb = getFlushDb,
  maxPending = MAX_PENDING,
  intervalMs = FLUSH_INTERVAL_MS,
  dedup = createPlatformDayDedup(),
  write = writePlatformDays,
}: {
  /** Called for each flush, inside its error handling */
  getDb?: () => Db;
  maxPending?: number;
  intervalMs?: number;
  dedup?: ReturnType<typeof createPlatformDayDedup>;
  write?: typeof writePlatformDays;
}) => {
  let pending = new Map<string, PlatformDay>();
  let flushing: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const flush = (): Promise<void> => {
    if (null !== flushing || 0 === pending.size) {
      return flushing ?? Promise.resolve();
    }
    const batch = [...pending.values()];
    pending = new Map();
    flushing = (async () => {
      try {
        const db = getDb();
        for (let i = 0; i < batch.length; i += MAX_BATCH) {
          await write(db, batch.slice(i, i + MAX_BATCH));
        }
      } catch (error) {
        // Dropped: claims are kept, so the pairs aren't tried again today
        console.debug(
          'Could not record platform activity:',
          error instanceof Error ? error.message : error,
        );
      } finally {
        flushing = null;
      }
    })();
    return flushing;
  };

  const start = () => {
    if (null !== timer || 'phase-production-build' === process.env.NEXT_PHASE) {
      return;
    }
    timer = setInterval(() => void flush(), intervalMs);
    timer.unref?.();
  };

  return {
    /** Notes the pair for today (UTC). Synchronous and never throws; nothing waits on it. */
    record: (userId: number, platform: ClientPlatform | null | undefined, now = new Date()) => {
      // Full: dropped without claiming, so a later request can add it once a flush made room
      if (!platform || pending.size >= maxPending || !dedup.claim(userId, platform, now)) {
        return;
      }
      const day = utcDayKey(now);
      pending.set(`${day}:${platform}:${userId}`, { day, platform, userId });
      start();
    },
    flush,
    stop: () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    get pendingSize() {
      return pending.size;
    },
    get running() {
      return null !== timer;
    },
  };
};

type Recorder = ReturnType<typeof createPlatformRecorder>;
// On globalThis, so dev reloads don't each start a timer
const globalForRecorder = globalThis as unknown as { platformRecorder?: Recorder };

/** Notes that the user called the API from this platform today. Never waits or throws. */
export const recordPlatformDay = (userId: number, platform: ClientPlatform | null | undefined) => {
  if (!platform) {
    return;
  }
  globalForRecorder.platformRecorder ??= createPlatformRecorder({});
  globalForRecorder.platformRecorder.record(userId, platform);
};
