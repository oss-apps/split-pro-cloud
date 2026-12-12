import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type NextApiRequest } from 'next';

void test('Only a Cloudflare peer can supply the client IP to Railway', async () => {
  process.env.SKIP_ENV_VALIDATION = '1';
  const { env } = await import('~/env');
  const { clientIpDetails } = await import('~/server/clientIp');
  const mutable = env as { RAILWAY_ENVIRONMENT_ID?: string };
  const original = mutable.RAILWAY_ENVIRONMENT_ID;
  const address = (peer: string, cf = '192.0.2.5') =>
    clientIpDetails({
      headers: {
        'x-real-ip': peer,
        'cf-connecting-ip': cf,
        'x-forwarded-for': '104.16.1.1, 104.16.1.2',
      },
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as NextApiRequest).ip;
  try {
    mutable.RAILWAY_ENVIRONMENT_ID = 'test';
    assert.equal(address('::ffff:198.51.100.8'), '198.51.100.8');
    assert.equal(address('104.16.1.1'), '192.0.2.5');
    assert.equal(address('2606:4700::1'), '192.0.2.5');
    assert.equal(address('104.16.1.1', '192.0.2.5, 192.0.2.6'), '104.16.1.1');
    mutable.RAILWAY_ENVIRONMENT_ID = undefined;
    assert.equal(address('104.16.1.1'), '127.0.0.1');
  } finally {
    mutable.RAILWAY_ENVIRONMENT_ID = original;
  }
});
