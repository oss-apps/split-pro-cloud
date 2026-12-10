import { type NextApiRequest, type NextApiResponse } from 'next';

import {
  BodyTooLargeError,
  readRawBody,
  sendWebResponse,
  toWebRequest,
} from '~/server/api/public/http';
import { handleMcpRequest } from '~/server/api/public/mcp';

/** The MCP server, served at /mcp (rewritten here, see next.config.js). See src/server/api/public. */
export const config = { api: { bodyParser: false, responseLimit: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  let body: Buffer;
  try {
    body = await readRawBody(req);
  } catch (error) {
    if (!(error instanceof BodyTooLargeError)) {
      throw error;
    }
    res
      .status(413)
      .json({ jsonrpc: '2.0', error: { code: -32600, message: 'Request body too large' } });
    return;
  }
  await sendWebResponse(res, await handleMcpRequest(await toWebRequest(req, body)));
}
