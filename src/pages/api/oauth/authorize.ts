import { type NextApiRequest, type NextApiResponse } from 'next';

import { isApiEnabled } from '~/server/api/public/config';
import { ConsentError, decideAuthorization } from '~/server/api/public/oauth/authorization';
import { getServerAuthSession } from '~/server/auth';
import { consumeRateLimit } from '~/server/rateLimit';

/**
 * The consent screen's answer (/oauth/authorize posts here): back to the app with a code, or with
 * access_denied. Only the signed-in user who saw the screen can answer it: the form carries a
 * request signed for them, and the session cookie (SameSite=Lax) isn't sent by other sites' forms.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!isApiEnabled()) {
    res.status(404).end();
    return;
  }
  if ('POST' !== req.method) {
    res.setHeader('allow', 'POST');
    res.status(405).end();
    return;
  }
  const session = await getServerAuthSession({ req, res });
  if (!session?.user) {
    res.status(401).send('Sign in to SplitPro first, then connect the app again.');
    return;
  }
  const limit = await consumeRateLimit({ name: 'oauth-consent:1m', limit: 30, windowSeconds: 60 }, String(session.user.id));
  if (!limit.allowed) {
    res.status(429).send('Too many attempts. Try again in a minute.');
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  try {
    const url = await decideAuthorization({
      consent: String(body.consent ?? ''),
      userId: session.user.id,
      approve: 'allow' === body.decision,
      allowWrite: 'write' === body.access,
    });
    res.redirect(303, url);
  } catch (error) {
    if (error instanceof ConsentError) {
      res.status(400).send(error.message);
      return;
    }
    throw error;
  }
}
