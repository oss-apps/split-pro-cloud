import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

void test(
  'OAuth requires a matching verified email unless the provider ID is already linked',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i);
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    const { canSignInWithOAuth } = await import('~/server/auth');
    const { db } = await import('~/server/db');
    const account = { provider: 'google', providerAccountId: randomUUID() };
    const email = `${account.providerAccountId}@example.com`;
    const user = await db.user.create({ data: { email } });
    try {
      const check = (profile: Parameters<typeof canSignInWithOAuth>[1]) =>
        canSignInWithOAuth(account, profile, email);
      assert.equal(await check({ email }), false);
      assert.equal(await check({ email, email_verified: false }), false);
      assert.equal(await check({ email, email_verified: 'true' }), true);
      assert.equal(await check({ email, email_verified: 'false' }), false);
      assert.equal(await check({ email: 'other@example.com', email_verified: true }), false);
      assert.equal(await check({ email: email.toUpperCase(), email_verified: true }), true);

      await db.account.create({ data: { ...account, type: 'oauth', userId: user.id } });
      assert.equal(await check(undefined), true);
      assert.equal(
        await canSignInWithOAuth({ ...account, provider: 'authentik' }, {}, email),
        false,
      );
    } finally {
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  },
);
