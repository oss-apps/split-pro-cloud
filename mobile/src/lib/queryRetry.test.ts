import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { it } from 'node:test';

import { TRPCClientError, createTRPCUntypedClient, httpBatchLink } from '@trpc/client';

import { createQueryFetch } from './queryFetch';
import { retryQuery } from './queryRetry';

const retries = (error: unknown) => [0, 1, 2, 3].filter((count) => retryQuery(count, error)).length;

const refusal = (code: string, httpStatus: number) =>
  TRPCClientError.from({
    error: { message: code, code: -32000, data: { code, httpStatus } },
  } as never);

it('retries a stalled query once', async () => {
  const server = createServer(() => undefined);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const client = createTRPCUntypedClient({
    links: [httpBatchLink({ url, fetch: createQueryFetch(50) })],
  });

  const error: unknown = await client.query('silent').catch((reason: unknown) => reason);
  server.closeAllConnections();
  server.close();
  assert.equal(retries(error), 1);
});

it('retries other errors twice', () => {
  assert.equal(retries(new Error('fetch failed')), 2);
  assert.equal(retries(TRPCClientError.from(new Error('fetch failed'))), 2);
  assert.equal(retries(refusal('INTERNAL_SERVER_ERROR', 500)), 2);
});

it('never retries when signed out', () => {
  assert.equal(retries(refusal('UNAUTHORIZED', 401)), 0);
});
