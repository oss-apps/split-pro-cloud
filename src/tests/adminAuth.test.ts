/**
 * The admin API reads and writes every account's data: no route may run without the exact admin
 * token, and with no token configured it must not exist at all.
 */
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';

import { isAdminAuthorized } from '~/server/adminAuth';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:1/unused';
const TOKEN = 'a'.repeat(40);
process.env.ADMIN_API_TOKEN = TOKEN;

const { env } = await import('~/env');

const ADMIN_DIR = join(process.cwd(), 'src/pages/api/admin');
const routeFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : [path];
  });

/** Calls a route; the database is unreachable, so only a refusal can come back cleanly. */
const call = async (
  route: (req: never, res: never) => unknown,
  method: string,
  authorization?: string,
) => {
  let read = false;
  const sent = { status: 0 };
  const res = {
    setHeader: () => res,
    status: (status: number) => {
      sent.status = status;
      return res;
    },
    json: () => res,
    end: () => res,
    send: () => res,
  };
  const req = {
    method,
    query: { id: '1', replyId: '1' },
    headers: { authorization, 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      read = true;
      yield Buffer.from('{}');
    },
  };
  await route(req as never, res as never);
  return { status: sent.status, read };
};

void describe('admin auth', () => {
  void it('accepts only the exact bearer token, and nothing without a configured token', () => {
    assert.equal(isAdminAuthorized(`Bearer ${TOKEN}`, TOKEN), true);
    [
      undefined,
      '',
      'Bearer',
      `Basic ${TOKEN}`,
      `Bearer ${TOKEN}b`,
      `Bearer ${TOKEN.slice(1)}`,
      `Bearer ${'b'.repeat(40)}`,
      TOKEN,
    ].forEach((header) => assert.equal(isAdminAuthorized(header, TOKEN), false, String(header)));
    assert.equal(isAdminAuthorized('Bearer ', undefined), false);
    assert.equal(isAdminAuthorized('Bearer undefined', undefined), false);
    assert.equal(isAdminAuthorized(`Bearer ${TOKEN}`, ''), false);
  });

  void it('every admin route refuses a missing or wrong token before reading anything', async () => {
    const files = routeFiles(ADMIN_DIR);
    assert.ok(5 <= files.length, 'admin routes not found');
    const mutableEnv = env as { ADMIN_API_TOKEN?: string };
    for (const file of files) {
      const name = relative(ADMIN_DIR, file);
      const { default: route } = (await import(file)) as {
        default: (req: never, res: never) => unknown;
      };
      for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
        for (const authorization of [undefined, 'Bearer wrong', `Basic ${TOKEN}`]) {
          const sent = await call(route, method, authorization);
          assert.ok([401, 404, 405].includes(sent.status), `${name} ${method}: ${sent.status}`);
          assert.equal(sent.read, false, `${name} ${method} read the body`);
        }
      }
      mutableEnv.ADMIN_API_TOKEN = undefined;
      try {
        const sent = await call(route, 'GET', `Bearer ${TOKEN}`);
        assert.ok([404, 405].includes(sent.status), `${name} without a token: ${sent.status}`);
      } finally {
        mutableEnv.ADMIN_API_TOKEN = TOKEN;
      }
    }
  });
});
