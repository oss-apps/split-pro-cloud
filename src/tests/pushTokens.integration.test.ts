/**
 * A device's push token belongs to the app session that registered it: once that session is
 * signed out, revoked or expired, the device must stop getting that account's notifications.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [{ db }, { appRouter }] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
  ]);
  return { db, appRouter };
};

void test(
  'native push: a token goes with the app session that registered it',
  { skip: !databaseUrl },
  async () => {
    const { db, appRouter } = await setup();
    const [{ getDevicePushTokens }, { createTRPCContext }, { deleteMobileSession }] =
      await Promise.all([
        import('~/server/expoPush'),
        import('~/server/api/trpc'),
        import('~/server/mobileAuth'),
      ]);
    const suffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const revokedToken = `ExponentPushToken[revoked-${suffix}]`;
    const expiredToken = `ExponentPushToken[expired-${suffix}]`;
    const webToken = `ExponentPushToken[web-${suffix}]`;
    const user = await db.user.create({ data: { email: `sessions-${suffix}@example.com` } });
    const createSession = () =>
      db.session.create({
        data: {
          sessionToken: `session-${suffix}-${Math.random()}`,
          userId: user.id,
          expires: new Date(Date.now() + 60_000),
        },
      });
    const contextFor = (sessionToken: string) =>
      createTRPCContext({
        req: {
          headers: { authorization: `Bearer ${sessionToken}`, 'cf-connecting-ip': 'test' },
          cookies: {},
        },
        res: { getHeader: () => undefined, setHeader: () => undefined },
      } as never);
    const register = async (sessionToken: string, token: string) =>
      appRouter
        .createCaller(await contextFor(sessionToken))
        .user.registerPushToken({ token, platform: 'ios' });
    const sessionOf = async (token: string) =>
      (await db.devicePushToken.findUnique({ where: { token }, select: { sessionId: true } }))
        ?.sessionId;

    try {
      // Revoking the session, e.g. from another device, removes the token it registered
      const revoked = await createSession();
      await register(revoked.sessionToken, revokedToken);
      assert.equal(await sessionOf(revokedToken), revoked.id);
      await db.session.delete({ where: { id: revoked.id } });
      assert.equal(await sessionOf(revokedToken), undefined);

      // A sign-out the app sends late, after being offline, has only the session: it removes that
      // session's token, but not the one of a newer sign-in on the same phone
      const late = await createSession();
      await register(late.sessionToken, revokedToken);
      await deleteMobileSession(late.sessionToken);
      assert.equal(await sessionOf(revokedToken), undefined);

      const older = await createSession();
      const newer = await createSession();
      await register(older.sessionToken, revokedToken);
      await register(newer.sessionToken, revokedToken);
      await deleteMobileSession(older.sessionToken);
      assert.equal(await sessionOf(revokedToken), newer.id);
      await deleteMobileSession(newer.sessionToken);

      // An expired session's token is skipped and forgotten, a token without a session is kept
      const expired = await createSession();
      await register(expired.sessionToken, expiredToken);
      await db.devicePushToken.create({
        data: { userId: user.id, token: webToken, platform: 'android' },
      });
      await db.session.update({
        where: { id: expired.id },
        data: { expires: new Date(Date.now() - 1000) },
      });
      assert.deepEqual(await getDevicePushTokens([user.id]), [webToken]);
      assert.equal(await sessionOf(expiredToken), undefined);
      assert.equal(await sessionOf(webToken), null);

      // The app using an expired session deletes it, and the token with it
      const lapsed = await createSession();
      await register(lapsed.sessionToken, expiredToken);
      await db.session.update({
        where: { id: lapsed.id },
        data: { expires: new Date(Date.now() - 1000) },
      });
      assert.equal((await contextFor(lapsed.sessionToken)).session, null);
      assert.equal(await sessionOf(expiredToken), undefined);
    } finally {
      await db.user.deleteMany({ where: { id: user.id } });
      await db.$disconnect();
    }
  },
);
