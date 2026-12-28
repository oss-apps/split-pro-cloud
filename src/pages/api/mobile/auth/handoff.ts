import {
  createHandoffCode,
  forgetChallenge,
  getHandoffSessionUserId,
  markChallengeHandedOff,
  mobileAuthRoute,
  parseHandoffParams,
  readRememberedChallenge,
  reissueHandoffCode,
} from '~/server/mobileAuth';
import { escapeHtml, renderPage } from '~/server/mobileAuthPage';
import { appLink, appendQueryParams } from '~/server/mobileAuthTokens';

const renderOpenAppPage = (link: string) =>
  renderPage(
    'Open SplitPro',
    `    <p>Google sign-in is done. Open the app to finish.</p>
    <p><a href="${escapeHtml(link)}" style="display: inline-block; padding: 14px 28px; border-radius: 25px; background: #ad3b0d; color: #fff; font-weight: 600; text-decoration: none">Open SplitPro</a></p>
    <p>Didn't work? Close this page and use an email code instead.</p>`,
  );

/**
 * Where the browser lands after signing in for the app: hands the app a one-time code. A browser
 * that asks again couldn't follow the redirect to the app, so it gets a page with a button, and a
 * new code.
 */
export default mobileAuthRoute('GET', async (req, res) => {
  const { challenge, redirectUrl } = parseHandoffParams(req.query);
  const remembered = readRememberedChallenge(req);
  const fail = (error: 'invalid_state' | 'unauthenticated') => {
    forgetChallenge(res);
    res.redirect(302, appendQueryParams(redirectUrl, { error }));
  };

  if (!remembered || challenge !== remembered.challenge) {
    fail('invalid_state');
    return;
  }

  // Only a session from the sign-in this /start began, never one the browser already had
  const userId = await getHandoffSessionUserId(req, remembered.issuedAt);

  if (null === userId) {
    fail('unauthenticated');
    return;
  }

  if (!remembered.handedOff) {
    const code = await createHandoffCode(challenge, userId);
    markChallengeHandedOff(res, remembered);
    res.redirect(302, appendQueryParams(redirectUrl, { code }));
    return;
  }

  const code = await reissueHandoffCode(challenge, userId);

  if (null === code) {
    fail('invalid_state');
    return;
  }

  const link = appLink(appendQueryParams(redirectUrl, { code }), req.headers['user-agent']);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(200).send(renderOpenAppPage(link));
});
