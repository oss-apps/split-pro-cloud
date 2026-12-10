import { type NextApiRequest, type NextApiResponse } from 'next';

import {
  BodyTooLargeError,
  readRawBody,
  sendWebResponse,
  toWebRequest,
} from '~/server/api/public/http';
import { ApiError } from '~/server/api/public/errors';
import { handleRestRequest } from '~/server/api/public/rest';

/** The public REST API, /api/v1/*. See src/server/api/public. */
export const config = { api: { bodyParser: false } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const segments = req.query.path;
  const path = `/${(Array.isArray(segments) ? segments : [segments ?? '']).join('/')}`;
  let body: Buffer;
  try {
    body = await readRawBody(req);
  } catch (error) {
    if (!(error instanceof BodyTooLargeError)) {
      throw error;
    }
    res.status(413).json(new ApiError('invalid_input', 'The request body is too large.').toBody());
    return;
  }
  await sendWebResponse(res, await handleRestRequest(await toWebRequest(req, body), path));
}
