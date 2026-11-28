import { type ClientPlatform, type PrismaClient } from '@prisma/client';

/**
 * Which platforms signed-in users call the API from, one `UserPlatformDay` row per user, platform
 * and UTC day, for the admin stats. Only the user id is kept: no user agent, IP or anything else.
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
 * Remembers which (user, platform) pairs were already written today, so each is written at most
 * once a day per process. Only today's pairs are kept: they're dropped when the UTC day changes,
 * and all at once if there are ever more than `maxEntries`, which only costs some repeat writes
 * that the database ignores.
 */
export const createPlatformDayDedup = (maxEntries = 100_000) => {
  let day = '';
  const seen = new Set<string>();

  const keyOf = (userId: number, platform: ClientPlatform) => `${platform}:${userId}`;

  return {
    /** True the first time a pair is seen on its UTC day: write it then. */
    claim: (userId: number, platform: ClientPlatform, now: Date) => {
      const today = utcDayKey(now);
      if (today !== day) {
        day = today;
        seen.clear();
      }
      const key = keyOf(userId, platform);
      if (seen.has(key)) {
        return false;
      }
      if (seen.size >= maxEntries) {
        seen.clear();
      }
      seen.add(key);
      return true;
    },
    /** Forget a pair, so a failed write is tried again on the next request. */
    release: (userId: number, platform: ClientPlatform, now: Date) => {
      if (utcDayKey(now) === day) {
        seen.delete(keyOf(userId, platform));
      }
    },
    get size() {
      return seen.size;
    },
  };
};

const dedup = createPlatformDayDedup();

type Db = Pick<PrismaClient, '$executeRaw'>;

/**
 * Notes that the user called the API from this platform today (UTC). Never waits for the database
 * and never throws: errors are only logged. Accounts that have been deleted are skipped.
 */
export const recordPlatformDay = (
  db: Db,
  userId: number,
  platform: ClientPlatform | null | undefined,
  { now = new Date(), seen = dedup }: { now?: Date; seen?: typeof dedup } = {},
): Promise<void> => {
  if (!platform || !seen.claim(userId, platform, now)) {
    return Promise.resolve();
  }

  const day = utcDayKey(now);
  return db.$executeRaw`
    INSERT INTO "UserPlatformDay" ("day", "platform", "userId")
    SELECT ${day}::date, ${platform}::"ClientPlatform", u."id"
    FROM "User" u
    WHERE u."id" = ${userId} AND u."deletedAt" IS NULL
    ON CONFLICT DO NOTHING
  `.then(
    () => undefined,
    (error: unknown) => {
      seen.release(userId, platform, now);
      console.debug(
        'Could not record platform activity:',
        error instanceof Error ? error.message : error,
      );
    },
  );
};
