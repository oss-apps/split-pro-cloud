import { type NextApiRequest, type NextApiResponse } from 'next';

import { env } from '~/env';
import { getClientIp } from '~/server/clientIp';
import { UNSUBSCRIBE_PAGE_PATH } from '~/server/monthlySummary/paths';

/**
 * Umami's collect endpoint, reached through the /stats/api/send rewrite. The hop happens on the
 * server, so Umami would otherwise attribute every hit to this app's address and fold all
 * visitors into one session; CLIENT_IP_HEADER on the Umami service points at the header below.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if ('POST' !== req.method) {
    res.setHeader('Allow', 'POST');
    return res.status(405).end();
  }

  const body = JSON.stringify(req.body);
  // An unsubscribe link carries its signed token in the URL, which the tracker reports as the page
  // or as the referrer of the next one. Those hits stop here.
  if (body?.includes(UNSUBSCRIBE_PAGE_PATH)) {
    return res.status(200).json({});
  }

  // The tracker replays this token so Umami can skip re-resolving the session.
  const cache = req.headers['x-umami-cache'];

  try {
    const upstream = await fetch(`${env.UMAMI_UPSTREAM_URL}/api/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Umami reads device, browser and OS off the user agent, and screens out bots with it.
        'User-Agent': req.headers['user-agent'] ?? '',
        'x-splitpro-client-ip': getClientIp(req),
        ...('string' === typeof cache && '' !== cache ? { 'x-umami-cache': cache } : {}),
      },
      body,
    });

    res.setHeader('Cache-Control', 'no-store');
    return res.status(upstream.status).send(await upstream.text());
  } catch (error) {
    console.error('Failed to forward a page view to Umami', error);
    return res.status(502).end();
  }
}
