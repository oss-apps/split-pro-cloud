import { type NextApiRequest, type NextApiResponse } from 'next';

import { getClientIp } from '~/server/clientIp';
import { isReviewerLoginEnabled, sessionCookie, signInReviewer } from '~/server/reviewerLogin';
import { getSafeCallbackPath } from '~/utils/callbackPath';

/**
 * POST /api/reviewer-login: the demo account's password sign-in (see reviewerLogin.ts). 404 unless
 * it is configured. Back to /auth/reviewer with an error, or on to where sign-in was asked for.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!isReviewerLoginEnabled()) {
    res.status(404).end();
    return;
  }
  if ('POST' !== req.method) {
    res.setHeader('allow', 'POST');
    res.status(405).end();
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const callbackPath = getSafeCallbackPath(body.callbackUrl);
  const back = (error: string) =>
    `/auth/reviewer?error=${error}${callbackPath ? `&callbackUrl=${encodeURIComponent(callbackPath)}` : ''}`;

  const result = await signInReviewer(
    String(body.email ?? ''),
    String(body.password ?? ''),
    getClientIp(req),
  );
  if (!result.ok) {
    res.redirect(303, back('rate_limited' === result.reason ? 'rate_limited' : 'invalid'));
    return;
  }
  res.setHeader('set-cookie', sessionCookie(result.sessionToken, result.expires));
  res.redirect(303, callbackPath ?? '/balances');
}
