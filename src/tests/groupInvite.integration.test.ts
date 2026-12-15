import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { test } from 'node:test';
import { getSafeCallbackPath } from '~/utils/callbackPath';

const databaseUrl = process.env.TEST_DATABASE_URL;

void test(
  'an invite survives sign-in and opens the same group on every visit',
  {
    skip: !databaseUrl,
  },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    process.env.NEXTAUTH_URL = 'http://localhost:3000';
    process.env.NEXTAUTH_SECRET ??= 'group-invite-test-secret';
    const { db } = await import('~/server/db');
    const { getServerSideProps } = await import('~/pages/join-group');
    const group = await db.group.create({
      data: { name: 'Trip', publicId: randomUUID(), createdBy: { create: { name: 'Ana' } } },
    });
    const invite = `/join-group?groupId=${group.publicId}`;
    const visit = async (path: string, cookies: Record<string, string> = {}) => {
      const req = Object.assign(new IncomingMessage(new Socket()), { cookies });
      const result = await getServerSideProps({
        req,
        res: new ServerResponse(req),
        resolvedUrl: path,
        query: Object.fromEntries(new URL(path, process.env.NEXTAUTH_URL).searchParams),
      });
      assert.ok('redirect' in result);
      return result.redirect.destination;
    };

    const signIn = new URL(await visit(invite), process.env.NEXTAUTH_URL);
    assert.equal(signIn.pathname, '/auth/signin');
    const callback = getSafeCallbackPath(signIn.searchParams.get('callbackUrl'));
    assert.equal(callback, invite);

    const session = await db.session.create({
      data: {
        user: { create: { name: 'Ben' } },
        sessionToken: randomUUID(),
        expires: new Date(Date.now() + 60_000),
      },
    });
    const cookies = { 'next-auth.session-token': session.sessionToken };
    assert.equal(await visit(callback, cookies), `/groups/${group.id}`);
    assert.equal(await visit(invite, cookies), `/groups/${group.id}`);
    assert.equal(
      await db.groupUser.count({ where: { groupId: group.id, userId: session.userId } }),
      1,
    );
  },
);
