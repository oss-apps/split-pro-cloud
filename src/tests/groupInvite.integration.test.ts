import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { mock, test } from 'node:test';
import nodemailer from 'nodemailer';
import { INVITE_LIMIT_MESSAGE } from '~/lib/constants';
import { getSafeCallbackPath } from '~/utils/callbackPath';

const databaseUrl = process.env.TEST_DATABASE_URL;

/** Every email the server sends, instead of sending it. Call before the first one goes out. */
const fakeMail = async () => {
  // Only now: next-auth's email provider doesn't load in tests
  const { env } = await import('~/env');
  (env as { EMAIL_SERVER_HOST?: string }).EMAIL_SERVER_HOST = 'localhost';
  const sent: { to: string; subject: string; text: string; html: string }[] = [];
  mock.method(nodemailer, 'createTransport', () => ({
    sendMail: (mail: (typeof sent)[number]) => {
      sent.push(mail);
      return Promise.resolve();
    },
  }));
  return sent;
};

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl,
    SKIP_ENV_VALIDATION: '1',
    NEXTAUTH_URL: 'http://localhost:3000',
    ENABLE_SENDING_INVITES: 'true',
    FROM_EMAIL: 'hello@example.com',
  });
  process.env.NEXTAUTH_SECRET ??= 'group-invite-test-secret';
  const [{ db }, { appRouter }] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
  ]);
  const newEmail = () => `${randomUUID()}@example.com`;
  const createUser = (name: string) => db.user.create({ data: { name, email: newEmail() } });
  const createGroup = (userId: number, archivedAt?: Date) =>
    db.group.create({
      data: {
        name: 'Secret Trip',
        publicId: randomUUID(),
        userId,
        archivedAt,
        groupUsers: { create: { userId } },
      },
    });
  const as = ({ id, name, email }: { id: number; name: string | null; email: string | null }) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id, name, email, currency: 'USD' },
      },
    });
  return { db, newEmail, createUser, createGroup, as };
};

void test('opening an invite link', { skip: !databaseUrl }, async (t) => {
  const { db, createUser, createGroup } = await setup();
  const { getServerSideProps } = await import('~/pages/join-group');
  const ana = await createUser('Ana');
  const visit = async (path: string, cookies: Record<string, string> = {}) => {
    const req = Object.assign(new IncomingMessage(new Socket()), { cookies });
    return getServerSideProps({
      req,
      res: new ServerResponse(req),
      resolvedUrl: path,
      query: Object.fromEntries(new URL(path, process.env.NEXTAUTH_URL).searchParams),
    });
  };
  const signIn = async () => {
    const session = await db.session.create({
      data: {
        user: { create: { name: 'Ben' } },
        sessionToken: randomUUID(),
        expires: new Date(Date.now() + 60_000),
      },
    });
    return {
      userId: session.userId,
      cookies: { 'next-auth.session-token': session.sessionToken },
    };
  };
  const linkTo = ({ publicId }: { publicId: string }) => `/join-group?groupId=${publicId}`;

  await t.test('signed out, it only offers to sign in, and survives it', async () => {
    const group = await createGroup(ana.id);
    const invite = linkTo(group);
    // The exact props: nothing about the group or its people reaches a signed-out visitor
    const signInUrl = `/auth/signin?callbackUrl=${encodeURIComponent(invite)}`;
    assert.deepEqual(await visit(invite), { props: { signInUrl } });

    const callback = getSafeCallbackPath(
      new URL(signInUrl, process.env.NEXTAUTH_URL).searchParams.get('callbackUrl'),
    );
    assert.equal(callback, invite);

    const { userId, cookies } = await signIn();
    const opened = { redirect: { destination: `/groups/${group.id}`, permanent: false } };
    assert.deepEqual(await visit(callback, cookies), opened);
    assert.deepEqual(await visit(invite, cookies), opened);
    assert.equal(await db.groupUser.count({ where: { groupId: group.id, userId } }), 1);
  });

  await t.test('unknown and archived groups are invalid, signed out and in', async () => {
    const archived = await createGroup(ana.id, new Date());
    const { userId, cookies } = await signIn();
    const links = [
      linkTo(archived),
      linkTo({ publicId: randomUUID() }),
      '/join-group?groupId=%2F%2Fevil.example',
      '/join-group',
    ];
    for (const link of links) {
      assert.deepEqual(await visit(link), { props: {} }, link);
      assert.deepEqual(await visit(link, cookies), { props: {} }, link);
    }
    assert.equal(await db.groupUser.count({ where: { userId } }), 0);
  });
});

void test('invite emails', { skip: !databaseUrl }, async (t) => {
  const { db, newEmail, createUser, createGroup, as } = await setup();
  const sent = await fakeMail();
  const ana = await createUser('Ana');
  const group = await createGroup(ana.id);
  const invite = (email: string, groupId?: number) =>
    as(ana).user.inviteFriend({ email, sendInviteEmail: true, groupId });

  await t.test('link to the group, or to sign-in without one', async () => {
    const [toGroup, toSignIn] = [newEmail(), newEmail()];
    await invite(toGroup, group.id);
    await invite(toSignIn);
    assert.deepEqual(
      sent.map(({ to }) => to),
      [toGroup, toSignIn],
    );
    const link = `http://localhost:3000/join-group?groupId=${group.publicId}`;
    assert.ok(sent[0]!.text.includes(`${link}\n`));
    assert.ok(sent[0]!.html.includes(`href="${link}"`));
    assert.ok(sent[0]!.text.includes(toGroup));
    assert.ok(!JSON.stringify(sent[0]).includes(group.name));
    assert.ok(sent[1]!.text.includes('http://localhost:3000/auth/signin\n'));
  });

  await t.test('only go out when asked for, to people new to SplitPro', async () => {
    sent.length = 0;
    const email = newEmail();
    await as(ana).user.inviteFriend({ email, groupId: group.id });
    await invite(email, group.id);
    assert.equal(sent.length, 0);
  });

  await t.test("never link to a group they can't invite to", async () => {
    const email = newEmail();
    const [other, archived] = [
      await createGroup((await createUser('Cy')).id),
      await createGroup(ana.id, new Date()),
    ];
    await assert.rejects(invite(email, other.id), { code: 'NOT_FOUND' });
    await assert.rejects(invite(email, archived.id), { code: 'NOT_FOUND' });
    for (const id of [0, 1.5, 2 ** 31]) {
      await assert.rejects(invite(email, id), { code: 'BAD_REQUEST' });
    }
    assert.equal(sent.length, 0);
    assert.equal(await db.user.count({ where: { email } }), 0);
  });

  await t.test('stop at 20 an hour and 50 a day, without adding the person', async () => {
    const hits = (window: string) => ({ key: `invite-email:${window}:${ana.id}` });
    for (const [window, limit] of [
      ['1h', 20],
      ['24h', 50],
    ] as const) {
      await db.rateLimit.updateMany({
        where: { key: { startsWith: 'invite-email:', endsWith: `:${ana.id}` } },
        data: { count: 0 },
      });
      await db.rateLimit.update({ where: hits(window), data: { count: limit - 1 } });
      sent.length = 0;
      await invite(newEmail());
      const email = newEmail();
      await assert.rejects(invite(email), {
        code: 'TOO_MANY_REQUESTS',
        message: INVITE_LIMIT_MESSAGE,
      });
      assert.equal(sent.length, 1);
      assert.equal(await db.user.count({ where: { email } }), 0);
      // Adding them without an email still works
      await as(ana).user.inviteFriend({ email });
      assert.equal(await db.user.count({ where: { email } }), 1);
    }
  });
});

void test("a name can't add HTML, lines or a long message to an invite email", async () => {
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.NEXTAUTH_URL ??= 'http://localhost:3000';
  const { getInviteEmail } = await import('~/server/mailer');
  const email = "o'neil@example.com";
  const { subject, text, html } = getInviteEmail({
    email,
    inviterName:
      ' <a href="https://evil.example">Ana</a>\r\nBcc: x@example.com\u2028or a much longer one',
  });
  const name = '<a href="https://evil.example">Ana</a> Bcc: x@example.com or';
  assert.equal(subject, `${name} invited you to SplitPro`);
  assert.ok(text.includes(`${name} invited you to SplitPro, `));
  assert.ok(text.includes(email));
  assert.ok(
    html.includes(
      '&lt;a href=&quot;https://evil.example&quot;&gt;Ana&lt;/a&gt; Bcc: x@example.com',
    ),
  );
  assert.ok(html.includes('o&#39;neil@example.com'));
  assert.equal(html.match(/<a /g)?.length, 1);
  assert.equal(
    getInviteEmail({ email, inviterName: ' \n ' }).subject,
    'A friend invited you to SplitPro',
  );
});
