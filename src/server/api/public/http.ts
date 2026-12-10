import { type IncomingMessage, type ServerResponse } from 'http';

import { getClientIp } from '~/server/clientIp';

/** Largest request body the API reads. */
export const MAX_BODY_BYTES = 256 * 1024;

export class BodyTooLargeError extends Error {}

/** The raw body of a Node request, up to `limit` bytes. */
export const readRawBody = async (req: IncomingMessage, limit = MAX_BODY_BYTES) => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.length;
    if (size > limit) {
      throw new BodyTooLargeError();
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
};

/**
 * A web `Request` for a Node request, so the API handlers are plain fetch-style functions that
 * tests call directly. The URL uses the Host the client connected to.
 */
export const toWebRequest = async (
  req: IncomingMessage & { query?: unknown },
  body?: Buffer,
): Promise<Request> => {
  const host =
    (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() ??
    req.headers.host ??
    'localhost';
  const proto =
    (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() ??
    ((req.socket as { encrypted?: boolean }).encrypted ? 'https' : 'http');
  const headers = new Headers();
  Object.entries(req.headers).forEach(([name, value]) => {
    if (Array.isArray(value)) {
      value.forEach((v) => headers.append(name, v));
    } else if (undefined !== value) {
      headers.set(name, value);
    }
  });
  headers.set('x-splitpro-client-ip', getClientIp(req as never));
  const method = req.method ?? 'GET';
  return new Request(`${proto}://${host}${req.url ?? '/'}`, {
    method,
    headers,
    body: 'GET' === method || 'HEAD' === method || !body?.length ? undefined : new Uint8Array(body),
  });
};

/** Writes a web `Response` to a Node response, streaming the body (SSE included). */
export const sendWebResponse = async (res: ServerResponse, response: Response) => {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => {
    res.setHeader(name, value);
  });
  if (!response.body) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  res.on('close', () => {
    reader.cancel().catch(() => undefined);
  });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      res.write(value);
      // Flush SSE events as they come (Next compresses and buffers otherwise)
      (res as { flush?: () => void }).flush?.();
    }
  } finally {
    res.end();
  }
};

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
