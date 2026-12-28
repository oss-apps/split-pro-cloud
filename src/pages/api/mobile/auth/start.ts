import { z } from 'zod';

import { env } from '~/env';
import {
  MobileAuthError,
  mobileAuthRoute,
  parseHandoffParams,
  parseInput,
  rememberChallenge,
  signOutBrowserSession,
} from '~/server/mobileAuth';
import { escapeHtml, renderPage } from '~/server/mobileAuthPage';

/**
 * next-auth only starts OAuth from a POST with a CSRF token, so this page fetches one and submits
 * the same form the web sign-in button would. next-auth passes the action's query on to the
 * provider, so Google always asks which account to use.
 */
const renderSignInPage = (provider: string, callbackUrl: string) =>
  renderPage(
    'Signing in to SplitPro',
    `    <p id="status">Signing in to SplitPro…</p>
    <form method="post" action="/api/auth/signin/${provider}?prompt=select_account">
      <input type="hidden" name="csrfToken" />
      <input type="hidden" name="callbackUrl" value="${escapeHtml(callbackUrl)}" />
    </form>
    <script>
      fetch('/api/auth/csrf', { credentials: 'same-origin' })
        .then(function (response) { return response.json(); })
        .then(function (data) {
          var form = document.forms[0];
          form.csrfToken.value = data.csrfToken;
          form.submit();
        })
        .catch(function () {
          document.getElementById('status').textContent =
            'Could not start sign in. Close this window and try again.';
        });
    </script>`,
  );

/**
 * The handoff (./handoff.ts) under next-auth's path, which the web app's service worker leaves
 * alone. Brave fails a redirect to an app that goes through a service worker, so under
 * /api/mobile/auth nobody who had opened the web app in Brave could sign in to the Android app.
 */
const HANDOFF_PATH = '/api/auth/mobile-handoff';

const querySchema = z.object({ provider: z.literal('google') });

export default mobileAuthRoute('GET', async (req, res) => {
  const { provider } = parseInput(querySchema, req.query);
  const { challenge, redirect } = parseHandoffParams(req.query);

  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new MobileAuthError(503, 'Google sign-in is not configured');
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  // Sign the browser out first, so the handoff can only see the session Google creates next. This
  // can't be limited to the app's own browser: Android's Custom Tabs look like any cross-site link.
  const callbackUrl = `${HANDOFF_PATH}?${new URLSearchParams({ challenge, redirect }).toString()}`;

  await signOutBrowserSession(req, res);
  rememberChallenge(res, challenge);
  res.status(200).send(renderSignInPage(provider, callbackUrl));
});
