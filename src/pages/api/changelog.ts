import { type NextApiRequest, type NextApiResponse } from 'next';

import { getChangelog, toChangelogItem } from '~/lib/changelog';

/** The changelog for the app and the web's "What's new", so new entries need no app release. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if ('GET' !== req.method && 'HEAD' !== req.method) {
    res.setHeader('Allow', 'GET, HEAD');
    res.status(405).end();
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  res.status(200).json({ entries: getChangelog().map(toChangelogItem) });
}
