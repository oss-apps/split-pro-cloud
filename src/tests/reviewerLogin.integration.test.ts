/**
 * The app review demo login: off without its settings, signs in only the one demo account (never a
 * real user, whatever the password), rate limited, returns to the consent screen, and the demo
 * seed gives balances that reconcile, again and again.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type NextApiRequest, type NextApiResponse } from 'next';

const databaseUrl = process.env.TEST_DATABASE_URL;

void test('reviewer demo login', { skip: !databaseUrl }, async (t) => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.NEXTAUTH_URL ??= 'https://splitpro.test';

  const [{ db }, { env }, password, login, route, demo] = await Promise.all([
    import('~/server/db'),
    import('~/env'),
    import('~/server/reviewerPassword'),
    import('~/server/reviewerLogin'),
    import('~/pages/api/reviewer-login'),
    import('~/scripts/reviewerDemo'),
  ]);
  const mutableEnv = env as { -readonly [Key in keyof typeof env]: (typeof env)[Key] };
  mutableEnv.NEXTAUTH_URL = 'https://splitpro.test';
  const suffix = `${Date.now()}${String(Math.random()).slice(2, 8)}`;
  const demoEmail = `reviewer-${suffix}@example.com`;
  const secret = 'correct horse battery staple, but longer!';
  await db.rateLimit.deleteMany({ where: { key: { startsWith: 'reviewer-login:' } } });

  /** Calls the route like Next would, as `ip`. */
  const call = async (body: Record<string, string>, ip = '203.0.113.7') => {
    const res = { statusCode: 200, headers: {} as Record<string, string>, location: '' };
    await route.default(
      { method: 'POST', body, headers: { 'cf-connecting-ip': ip }, socket: {} } as unknown as NextApiRequest,
      {
        setHeader: (name: string, value: string) => {
          res.headers[name.toLowerCase()] = value;
        },
        status: (code: number) => {
          res.statusCode = code;
          return { end: () => undefined };
        },
        redirect: (code: number, url: string) => {
          res.statusCode = code;
          res.location = url;
        },
      } as unknown as NextApiResponse,
    );
    return res;
  };

  await t.test('off unless both settings are set', async () => {
    mutableEnv.REVIEWER_LOGIN_EMAIL = undefined;
    mutableEnv.REVIEWER_LOGIN_PASSWORD_HASH = undefined;
    assert.equal(login.isReviewerLoginEnabled(), false);
    assert.equal((await call({ email: demoEmail, password: secret })).statusCode, 404);
    mutableEnv.REVIEWER_LOGIN_EMAIL = demoEmail;
    assert.equal((await call({ email: demoEmail, password: secret })).statusCode, 404, 'email alone');
    mutableEnv.REVIEWER_LOGIN_PASSWORD_HASH = 'not-a-hash';
    assert.equal(login.isReviewerLoginEnabled(), false, 'a malformed hash keeps it off');
    await assert.rejects(password.hashReviewerPassword('too short'), /at least 24/);
  });

  mutableEnv.REVIEWER_LOGIN_EMAIL = demoEmail;
  mutableEnv.REVIEWER_LOGIN_PASSWORD_HASH = await password.hashReviewerPassword(secret);
  const seeded = await demo.seedReviewerDemo(demoEmail);

  await t.test('signs in the demo account, and returns to the consent screen', async () => {
    const res = await call({ email: demoEmail.toUpperCase(), password: secret, callbackUrl: '/oauth/authorize?client_id=x' });
    assert.equal(res.statusCode, 303);
    assert.equal(res.location, '/oauth/authorize?client_id=x');
    const cookie = res.headers['set-cookie'] ?? '';
    assert.match(cookie, /^__Secure-next-auth\.session-token=[0-9a-f]{64}; Path=\/; Expires=.*; HttpOnly; SameSite=Lax; Secure$/);
    const token = /=([0-9a-f]{64});/.exec(cookie)![1]!;
    const session = await db.session.findUniqueOrThrow({ where: { sessionToken: token } });
    assert.equal(session.userId, seeded.userId);
    assert.ok(session.expires.getTime() - Date.now() <= 24 * 60 * 60_000 + 1000, 'a day at most');
    // Only relative /oauth paths are followed
    const elsewhere = await call({ email: demoEmail, password: secret, callbackUrl: 'https://evil.example/' }, '203.0.113.8');
    assert.equal(elsewhere.location, '/balances');
  });

  await t.test('never signs in anyone else, whatever the password', async () => {
    const real = await db.user.create({ data: { email: `real-${suffix}@example.org`, name: 'Real Person' } });
    const before = await db.session.count({ where: { userId: real.id } });
    for (const [email, pass, ip] of [
      [real.email!, secret, '198.51.100.1'],
      [real.email!, 'anything at all, long enough to try', '198.51.100.2'],
      [demoEmail, 'the wrong password but long enough', '198.51.100.3'],
      [demoEmail, secret.slice(0, 10), '198.51.100.4'],
      [` ${demoEmail}x`, secret, '198.51.100.5'],
    ]) {
      const res = await call({ email: email!, password: pass!, callbackUrl: '/oauth/authorize' }, ip);
      assert.equal(res.statusCode, 303);
      assert.match(res.location, /^\/auth\/reviewer\?error=invalid&callbackUrl=%2Foauth%2Fauthorize$/);
      assert.equal(res.headers['set-cookie'], undefined);
    }
    assert.equal(await db.session.count({ where: { userId: real.id } }), before);
  });

  await t.test('rate limited per address', async () => {
    const ip = '192.0.2.99';
    for (let i = 0; i < 5; i++) {
      assert.match((await call({ email: demoEmail, password: 'wrong wrong wrong wrong wrong', }, ip)).location, /error=invalid/);
    }
    // Even the right password waits now
    assert.match((await call({ email: demoEmail, password: secret }, ip)).location, /error=rate_limited/);
  });

  await t.test('the demo data reconciles, and seeding again changes nothing unless reset', async () => {
    assert.equal(seeded.skipped, false);
    assert.equal(seeded.created, 10);
    assert.equal(await demo.isReconciledFor(seeded.people!), true);
    const again = await demo.seedReviewerDemo(demoEmail);
    assert.equal(again.skipped, true);
    const reset = await demo.seedReviewerDemo(demoEmail, { reset: true });
    assert.equal(reset.created, 10);
    assert.equal(await db.expense.count({ where: { addedBy: seeded.userId, deletedAt: null } }), 10);
    assert.equal(await demo.isReconciledFor(reset.people!), true);
    // Riley's balances in the demo: what the sample expenses say
    const balances = await db.balance.findMany({ where: { userId: seeded.userId, amount: { not: 0 } } });
    assert.ok(balances.length >= 4);
  });

  await t.test('refuses an account connected to real people', async () => {
    const realEmail = `someone-${suffix}@example.org`;
    const owner = await db.user.create({ data: { email: `owner-${suffix}@example.com`, name: 'Owner' } });
    const realFriend = await db.user.create({ data: { email: realEmail, name: 'Friend' } });
    await db.friendship.createMany({ data: [{ userId: owner.id, friendId: realFriend.id }, { userId: realFriend.id, friendId: owner.id }] });
    await assert.rejects(demo.seedReviewerDemo(owner.email!), /outside the demo/);
    assert.equal(await db.expense.count({ where: { addedBy: owner.id } }), 0);
  });
});
