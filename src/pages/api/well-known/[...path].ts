import { type NextApiRequest, type NextApiResponse } from 'next';

import { sendWebResponse, toWebRequest } from '~/server/api/public/http';
import { handleWellKnown } from '~/server/api/public/oauth/endpoints';

/** /.well-known/* (rewritten here, see next.config.js): OAuth discovery and domain checks. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const segments = req.query.path;
  const path = (Array.isArray(segments) ? segments : [segments ?? '']).join('/');
  await sendWebResponse(res, await handleWellKnown(await toWebRequest(req), path));
}
