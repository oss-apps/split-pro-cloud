import { type NextApiRequest, type NextApiResponse } from 'next';
import NextAuth from 'next-auth';

import { env } from '~/env';
import {
  EMAIL_AUTH_LIMITS,
  authOptions,
  canSignInWithOAuth,
  checkEmailSend,
  deleteVerificationTokens,
} from '~/server/auth';
import { getClientIp } from '~/server/clientIp';
import { tryNormalizeEmail } from '~/server/emailIdentifier';
import { consumeRateLimits } from '~/server/rateLimit';

function sendSignInError(req: NextApiRequest, res: NextApiResponse, error: string) {
  const url = new URL('/auth/signin', env.NEXTAUTH_URL);
  url.searchParams.set('error', error);

  // next-auth's client posts with json=true and reads the error from the returned url
  if ('true' === (req.body as Record<string, unknown> | undefined)?.json) {
    res.status(200).json({ url: url.toString() });
    return;
  }

  res.redirect(302, url.toString());
}

function rateLimitedError(retryAfterSeconds: number) {
  return `RateLimited:${Math.max(1, Math.ceil(retryAfterSeconds / 60))}`;
}

/**
 * Rate limits email sign-in before handing over to next-auth. Returns false if the request was
 * answered here.
 */
async function checkEmailSignIn(req: NextApiRequest, res: NextApiResponse) {
  const [action, provider] = Array.isArray(req.query.nextauth) ? req.query.nextauth : [];

  if ('email' !== provider) {
    return true;
  }

  const ip = getClientIp(req);

  if ('callback' === action) {
    const email = tryNormalizeEmail(req.query.email);

    if (!email || 'string' !== typeof req.query.token) {
      sendSignInError(req, res, 'Verification');
      return false;
    }

    const ipResult = await consumeRateLimits([[EMAIL_AUTH_LIMITS.verifyPerIpHour, ip]]);
    const emailResult = await consumeRateLimits([[EMAIL_AUTH_LIMITS.verifyPerEmail, email]]);

    if (!emailResult.allowed) {
      // Too many guesses for this code: burn it, a new code has to be requested
      await deleteVerificationTokens(email);
      sendSignInError(req, res, rateLimitedError(emailResult.retryAfterSeconds));
      return false;
    }

    if (!ipResult.allowed) {
      sendSignInError(req, res, rateLimitedError(ipResult.retryAfterSeconds));
      return false;
    }

    req.query.email = email;
    req.query.token = req.query.token.trim().toUpperCase();
  }

  return true;
}

export default async function auth(req: NextApiRequest, res: NextApiResponse) {
  // The code sign-in URL has the email in it; browsers must not keep it on disk.
  res.setHeader('Cache-Control', 'no-store');

  if ('POST' === req.method && 'signout' === req.query.nextauth?.[0]) {
    // Older versions let the browser keep API answers (balances, friends) in its own cache.
    res.setHeader('Clear-Site-Data', '"cache"');
  }

  if (!(await checkEmailSignIn(req, res))) {
    return;
  }

  await NextAuth(req, res, {
    ...authOptions,
    callbacks: {
      ...authOptions.callbacks,
      // NextAuth checks CSRF and normalizes the email first. Reject before it starts both
      // sendVerificationRequest and createVerificationToken (which run in parallel).
      signIn: async ({ account, profile, email, user }) => {
        if ('oauth' === account?.type) return canSignInWithOAuth(account, profile, user.email);
        if (!email?.verificationRequest) return true;
        if (!user.email) return false;
        const ip = getClientIp(req);
        const token = (req.body as Record<string, unknown> | undefined)?.turnstileToken;
        const url = new URL('/auth/signin', env.NEXTAUTH_URL);
        const blocked = await checkEmailSend(user.email, ip, { channel: 'web', token });
        if (!blocked) return true;
        url.searchParams.set(
          'error',
          'RateLimited' === blocked.error
            ? rateLimitedError(blocked.retryAfterSeconds)
            : blocked.error,
        );
        return url.toString();
      },
    },
  });
}
