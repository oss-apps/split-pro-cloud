import { type NextApiRequest, type NextApiResponse } from 'next';

import { env } from '~/env';
import { db } from '~/server/db';
import {
  NotificationChannel,
  NotificationKind,
  setNotificationPreference,
} from '~/server/notificationPreferences';
import { UNSUBSCRIBE_PAGE_PATH, verifyUnsubscribeToken } from '~/server/monthlySummary/unsubscribe';

const first = (value: unknown) => (Array.isArray(value) ? (value[0] as unknown) : value);

/**
 * Turns the monthly summary email off without signing in, for a signed link (`u`, `t`).
 *
 * - POST from a mail client's own "Unsubscribe" (RFC 8058 List-Unsubscribe-Post, body
 *   `List-Unsubscribe=One-Click`): 200.
 * - POST from the confirm page's form (`from=page`): back to the page, saying it's done.
 * - GET (someone opened the header's URL): the confirm page. A GET never unsubscribes, so link
 *   scanners that open every link in an email can't.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const rawUserId = first(req.query.u);
  const rawToken = first(req.query.t);
  const query =
    'string' === typeof rawUserId && 'string' === typeof rawToken
      ? `u=${encodeURIComponent(rawUserId)}&t=${encodeURIComponent(rawToken)}`
      : '';

  if ('GET' === req.method || 'HEAD' === req.method) {
    res.redirect(303, `${UNSUBSCRIBE_PAGE_PATH}?${query}`);
    return;
  }
  if ('POST' !== req.method) {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).end();
    return;
  }

  const fromPage = 'page' === first((req.body as Record<string, unknown> | undefined)?.from);
  const userId = verifyUnsubscribeToken(rawUserId, rawToken, env.NEXTAUTH_SECRET);
  if (null === userId) {
    if (fromPage) {
      res.redirect(303, `${UNSUBSCRIBE_PAGE_PATH}?${query}`);
      return;
    }
    res.status(400).json({ error: 'Invalid unsubscribe link' });
    return;
  }

  try {
    // A removed row gets no email anyway.
    if (await db.user.findUnique({ where: { id: userId }, select: { id: true } })) {
      await setNotificationPreference(db, userId, {
        kind: NotificationKind.MONTHLY_SUMMARY,
        channel: NotificationChannel.EMAIL,
        enabled: false,
      });
    }
  } catch {
    console.error('Monthly summary: unsubscribe failed for user', userId);
    if (fromPage) {
      res.redirect(303, `${UNSUBSCRIBE_PAGE_PATH}?${query}&error=1`);
      return;
    }
    res.status(500).json({ error: 'Something went wrong' });
    return;
  }

  if (fromPage) {
    res.redirect(303, `${UNSUBSCRIBE_PAGE_PATH}?${query}&done=1`);
    return;
  }
  res.status(200).json({ unsubscribed: true });
}
