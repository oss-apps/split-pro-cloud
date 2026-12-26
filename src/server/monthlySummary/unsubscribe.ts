/**
 * Signed, login-free unsubscribe links for the monthly summary. The token is an HMAC of the user
 * id with a key derived from NEXTAUTH_SECRET, so a link only works for the person it was sent to
 * and can't be forged. Links don't expire: an old email's link should still work.
 *
 * Pure apart from the secret it is given, so it can be unit tested.
 */
import { createHmac, timingSafeEqual } from 'crypto';

import { UNSUBSCRIBE_API_PATH, UNSUBSCRIBE_PAGE_PATH } from './paths';

export { UNSUBSCRIBE_API_PATH, UNSUBSCRIBE_PAGE_PATH };

const PURPOSE = 'splitpro:monthly-summary-unsubscribe:v1';

const keyFor = (secret: string) => createHmac('sha256', secret).update(PURPOSE).digest();

export const signUnsubscribeToken = (userId: number, secret: string) =>
  createHmac('sha256', keyFor(secret)).update(`user:${userId}`).digest('base64url');

/** The user id the link is for, or null if it isn't a valid link. */
export const verifyUnsubscribeToken = (
  rawUserId: unknown,
  rawToken: unknown,
  secret: string | undefined,
): number | null => {
  if (!secret || 'string' !== typeof rawUserId || 'string' !== typeof rawToken) {
    return null;
  }
  if (!/^[1-9]\d{0,9}$/.test(rawUserId) || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
    return null;
  }
  const userId = Number(rawUserId);
  if (!Number.isSafeInteger(userId) || 2_147_483_647 < userId) {
    return null;
  }
  const expected = Buffer.from(signUnsubscribeToken(userId, secret));
  const given = Buffer.from(rawToken);
  return expected.length === given.length && timingSafeEqual(expected, given) ? userId : null;
};

export const unsubscribeQuery = (userId: number, secret: string) =>
  `u=${userId}&t=${signUnsubscribeToken(userId, secret)}`;

export const unsubscribeUrls = (appUrl: string, userId: number, secret: string) => {
  const base = appUrl.replace(/\/+$/, '');
  const query = unsubscribeQuery(userId, secret);
  return {
    page: `${base}${UNSUBSCRIBE_PAGE_PATH}?${query}`,
    oneClick: `${base}${UNSUBSCRIBE_API_PATH}?${query}`,
  };
};
