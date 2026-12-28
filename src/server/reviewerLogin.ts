import { randomUUID, timingSafeEqual } from 'crypto';

import { env } from '~/env';
import { authAdapter } from '~/server/auth';
import { db } from '~/server/db';
import { type RateLimitRule, consumeRateLimits } from '~/server/rateLimit';

import {
  MIN_REVIEWER_PASSWORD_LENGTH,
  deriveReviewerKey,
  parseReviewerHash,
} from './reviewerPassword';

/**
 * A password sign-in for one fixed demo account, for app directory reviewers (ChatGPT, Claude) who
 * can't receive our sign-in emails. On only when REVIEWER_LOGIN_EMAIL and
 * REVIEWER_LOGIN_PASSWORD_HASH are set. It never signs in anyone else: the email must be that one
 * address, whatever the password. The password is long, stored as a scrypt hash and compared in
 * constant time; attempts are rate limited and logged (without the password or the email typed).
 */

/** Reviewer sessions are short: a day. */
const REVIEWER_SESSION_SECONDS = 24 * 60 * 60;

const RULES: RateLimitRule[] = [
  { name: 'reviewer-login:ip:15m', limit: 5, windowSeconds: 15 * 60 },
  { name: 'reviewer-login:all:1h', limit: 30, windowSeconds: 60 * 60 },
];

const reviewerEmail = () => env.REVIEWER_LOGIN_EMAIL?.trim().toLowerCase() ?? null;

export const isReviewerLoginEnabled = () =>
  !!reviewerEmail() && !!parseReviewerHash(env.REVIEWER_LOGIN_PASSWORD_HASH);

const equalText = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

export type ReviewerSignIn =
  | { ok: true; sessionToken: string; expires: Date }
  | { ok: false; reason: 'disabled' | 'invalid' }
  | { ok: false; reason: 'rate_limited'; retryAfterSeconds: number };

export const signInReviewer = async (
  email: string,
  password: string,
  ip: string,
): Promise<ReviewerSignIn> => {
  const expected = reviewerEmail();
  const stored = parseReviewerHash(env.REVIEWER_LOGIN_PASSWORD_HASH);
  if (!expected || !stored) {
    return { ok: false, reason: 'disabled' };
  }
  const limit = await consumeRateLimits(
    RULES.map((rule) => [rule, rule.name.includes(':ip:') ? ip : 'all']),
  );
  if (!limit.allowed) {
    console.warn('[reviewer-login] rate limited', { ip });
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: limit.retryAfterSeconds };
  }

  // The hash is always computed, so a wrong email takes as long as a wrong password.
  const derived = await deriveReviewerKey(password.slice(0, 1024), stored.salt);
  const passwordOk =
    password.length >= MIN_REVIEWER_PASSWORD_LENGTH && timingSafeEqual(derived, stored.hash);
  const emailOk = equalText(email.trim().toLowerCase(), expected);
  if (!passwordOk || !emailOk) {
    console.warn('[reviewer-login] failed', { ip, reviewerEmail: emailOk });
    return { ok: false, reason: 'invalid' };
  }

  const user = await db.user.findFirst({ where: { email: expected, deletedAt: null } });
  if (!user) {
    console.warn('[reviewer-login] the demo account does not exist; run the reviewer demo seed', {
      ip,
    });
    return { ok: false, reason: 'invalid' };
  }
  // A UUID like next-auth's: the app's own session tokens look different (isAppSessionToken)
  const sessionToken = randomUUID();
  const expires = new Date(Date.now() + REVIEWER_SESSION_SECONDS * 1000);
  // A normal session row, like any sign-in (the adapter's ids are typed as strings)
  await authAdapter.createSession!({ sessionToken, userId: user.id as unknown as string, expires });
  console.warn('[reviewer-login] signed in', { ip, userId: user.id });
  return { ok: true, sessionToken, expires };
};

/** The session cookie next-auth reads: secure on https, as it names it itself. */
export const sessionCookie = (sessionToken: string, expires: Date) => {
  const secure = (env.NEXTAUTH_URL ?? '').startsWith('https://');
  return [
    `${secure ? '__Secure-' : ''}next-auth.session-token=${sessionToken}`,
    'Path=/',
    `Expires=${expires.toUTCString()}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ].join('; ');
};
