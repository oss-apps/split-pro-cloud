import { type NextApiRequest, type NextApiResponse } from 'next';

import {
  BodyTooLargeError,
  readRawBody,
  sendWebResponse,
  toWebRequest,
} from '~/server/api/public/http';
import { handleOAuthEndpoint } from '~/server/api/public/oauth/endpoints';

/** OAuth for MCP clients: /api/oauth/register, /token and /revoke. See src/server/api/public/oauth. */
export const config = { api: { bodyParser: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  let body: Buffer;
  try {
    body = await readRawBody(req, 64 * 1024);
  } catch (error) {
    if (!(error instanceof BodyTooLargeError)) {
      throw error;
    }
    res.status(413).json({ error: 'invalid_request', error_description: 'Request too large' });
    return;
  }
  const endpoint = String(req.query.endpoint ?? '');
  await sendWebResponse(res, await handleOAuthEndpoint(await toWebRequest(req, body), endpoint));
}
