import assert from 'node:assert/strict';
import { type ServerResponse, createServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { after, before, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { createTRPCUntypedClient, httpBatchLink } from '@trpc/client';

import { createQueryFetch, isStalledError } from './queryFetch';

const STALL_MS = 400;
const BODY = JSON.stringify([{ result: { data: 'é'.repeat(20) } }]);

/** What the server does for each procedure. */
const answers: Record<string, (res: ServerResponse) => unknown> = {
  // Alive for three times the limit, one byte at a time (so characters are split too)
  slow: async (res) => {
    const bytes = Buffer.from(BODY);
    for (const byte of bytes) {
      res.write(Buffer.from([byte]));
      await sleep((3 * STALL_MS) / bytes.length);
    }
    res.end();
  },
  silent: () => undefined,
  cutOff: (res) => res.write(BODY.slice(0, 10)),
  save: (res) => sleep(3 * STALL_MS).then(() => res.end(BODY)),
};

const requests: string[] = [];
const server = createServer((req, res) => {
  const path = new URL(req.url ?? '', 'http://x').pathname.slice(1);
  requests.push(`${req.method} ${path}`);
  void answers[path]?.(res);
});

const createClient = () =>
  createTRPCUntypedClient({
    links: [
      httpBatchLink({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        fetch: createQueryFetch(STALL_MS),
      }),
    ],
  });

const failsAfter = async (request: Promise<unknown>) => {
  const start = Date.now();
  await assert.rejects(request, isStalledError);
  return Date.now() - start;
};

before(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)));
after(() => {
  server.closeAllConnections();
  server.close();
});

it('fails a query that never answers, or stops halfway', async () => {
  const waits = await Promise.all([
    failsAfter(createClient().query('silent')),
    failsAfter(createClient().query('cutOff')),
  ]);
  waits.forEach((ms) => assert.ok(STALL_MS - 20 <= ms && ms < 2.5 * STALL_MS, `${ms} ms`));
});

it('never cuts off a slow query that still delivers, nor lets it keep a dead one waiting', async () => {
  const slow = createClient().query('slow');
  const waited = await failsAfter(createClient().query('silent'));
  assert.ok(waited < 2.5 * STALL_MS, `${waited} ms`);
  assert.equal(await slow, 'é'.repeat(20));
});

it('leaves saves alone, even when sent together with a query', async () => {
  requests.length = 0;
  const client = createClient();
  const [save] = await Promise.all([client.mutation('save'), failsAfter(client.query('silent'))]);
  assert.equal(save, 'é'.repeat(20));
  assert.deepEqual(requests.sort(), ['GET silent', 'POST save']);
});
