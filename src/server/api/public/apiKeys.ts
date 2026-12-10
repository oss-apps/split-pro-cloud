import { ApiScope } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';

import { db } from '~/server/db';

/**
 * Personal API keys: `sp_` and 43 random characters (256 bits). Only the key's sha256 is stored,
 * with its first characters to tell keys apart; the key itself is shown once, when created.
 */

export const API_KEY_PREFIX = 'sp_';
const API_KEY_PATTERN = /^sp_[A-Za-z0-9_-]{43}$/;
/** How many characters of the key are kept to show, e.g. `sp_Ab3dE6x`. */
const SHOWN_LENGTH = 10;
export const MAX_KEYS_PER_USER = 25;
/** `lastUsedAt` is written at most this often per key. */
const LAST_USED_RESOLUTION_MS = 60_000;

export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex');

export const generateApiKey = () => `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;

export const isApiKeyFormat = (token: string) => API_KEY_PATTERN.test(token);

export const createApiKey = async (userId: number, name: string, scope: ApiScope) => {
  const key = generateApiKey();
  const row = await db.apiKey.create({
    data: {
      userId,
      name,
      scope,
      prefix: key.slice(0, SHOWN_LENGTH),
      tokenHash: hashSecret(key),
    },
  });
  return { key, row };
};

/** The live key for this secret, or null. Compares the stored hash in constant time. */
export const findApiKey = async (key: string) => {
  if (!isApiKeyFormat(key)) {
    return null;
  }
  const tokenHash = hashSecret(key);
  const row = await db.apiKey.findUnique({ where: { tokenHash } });
  if (!row || null !== row.revokedAt) {
    return null;
  }
  if (!timingSafeEqual(Buffer.from(row.tokenHash, 'hex'), Buffer.from(tokenHash, 'hex'))) {
    return null;
  }
  return row;
};

/** Notes the key was used, at most once a minute, in the background. */
export const touchApiKey = (id: string) => {
  db.apiKey
    .updateMany({
      where: {
        id,
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lt: new Date(Date.now() - LAST_USED_RESOLUTION_MS) } },
        ],
      },
      data: { lastUsedAt: new Date() },
    })
    .catch(console.error);
};

export const listApiKeys = (userId: number) =>
  db.apiKey.findMany({
    where: { userId, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, name: true, prefix: true, scope: true, createdAt: true, lastUsedAt: true },
  });

export const revokeApiKey = async (userId: number, id: string) => {
  const { count } = await db.apiKey.updateMany({
    where: { id, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return 0 < count;
};

export { ApiScope };
