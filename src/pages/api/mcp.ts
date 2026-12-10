import { type NextApiRequest, type NextApiResponse } from 'next';

import {
  BodyTooLargeError,
  readRawBody,
  sendWebResponse,
  toWebRequest,
} from '~/server/api/public/http';
import { MCP_PATH_HEADER, handleMcpRequest } from '~/server/api/public/mcp';

/**
 * The MCP server, served at /mcp (rewritten here, see next.config.js) and at the root of the MCP
 * host (rewritten here by src/middleware.ts, which marks it). See src/server/api/public.
 */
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
  const path = '/' === req.headers[MCP_PATH_HEADER] ? '/' : '/mcp';
  await sendWebResponse(res, await handleMcpRequest(await toWebRequest(req, body), path));
}
