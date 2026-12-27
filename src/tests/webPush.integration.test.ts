/**
 * Web push goes to one browser per user, the last to turn it on. The others compare their own
 * endpoint with the saved one, so their switch shows off.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

void test(
  'web push: the saved endpoint is the last browser that turned it on',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    const [{ db }, { appRouter }] = await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
    ]);
    const user = await db.user.create({ data: { email: `web-push-${Date.now()}@example.com` } });
    const { user: caller } = appRouter.createCaller({
      session: { user, expires: new Date(Date.now() + 60_000).toISOString() },
      db,
    } as never);
    const turnOnIn = (browser: string) =>
      caller.updatePushNotification({
        subscription: JSON.stringify({ endpoint: `https://push.example.com/${browser}` }),
      });

    try {
      assert.equal(await caller.getPushEndpoint(), null);
      await turnOnIn('laptop');
      assert.equal(await caller.getPushEndpoint(), 'https://push.example.com/laptop');
      await turnOnIn('phone');
      assert.equal(await caller.getPushEndpoint(), 'https://push.example.com/phone');
    } finally {
      await db.pushNotification.deleteMany({ where: { userId: user.id } });
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  },
);
