/**
 * send_feedback: needs credentials, saves feedback with where it came from (an API key or a
 * connected app, by name), works with read-only access, and allows 5 an hour per account.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setupPublicApi } from './helpers/publicApi';

void test('send_feedback', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const api = await setupPublicApi();
  const { db } = api;
  const [{ runOperation }, { getOperation }, { scopesOf }] = await Promise.all([
    import('~/server/api/public/operation'),
    import('~/server/api/public/operations'),
    import('~/server/api/public/principal'),
  ]);
  const op = getOperation('send_feedback')!;

  // Without credentials nothing is saved
  const anonymous = await api.callRest(null, 'POST', '/feedback', { message: 'Hello' });
  assert.equal(anonymous.status, 401);

  // An API key, even a read-only one: saved as `api` with the key's name
  const ana = await api.makeUser('Ana');
  const key = await api.makeKey(ana.id, 'READ');
  const sent = await api.callRest(key.key, 'POST', '/feedback', { message: 'Love the app' });
  assert.equal(sent.status, 201);
  const { id } = sent.body as { id: string; message: string };
  const saved = await db.feedback.findUniqueOrThrow({ where: { id } });
  assert.equal(saved.userId, ana.id);
  assert.equal(saved.email, ana.email);
  assert.equal(saved.name, 'Ana');
  assert.equal(saved.message, 'Love the app');
  assert.equal(saved.source, 'api');
  assert.equal(saved.sourceName, 'API key "test"');

  // A connected app: saved as `mcp` with the app's name
  const bo = await api.makeUser('Bo');
  const viaApp = {
    user: { id: bo.id, name: bo.name, email: bo.email, currency: 'USD' },
    credential: {
      kind: 'oauth' as const,
      id: `grant-${api.suffix}`,
      name: 'ChatGPT',
      scopes: scopesOf('READ'),
    },
  };
  const fromApp = (await runOperation(op, viaApp, { message: 'Add dark mode' })).output as {
    id: string;
  };
  const appFeedback = await db.feedback.findUniqueOrThrow({ where: { id: fromApp.id } });
  assert.equal(appFeedback.source, 'mcp');
  assert.equal(appFeedback.sourceName, 'ChatGPT');
  assert.equal(appFeedback.userId, bo.id);

  // 5 an hour per account, across keys and apps
  for (let i = 2; i <= 4; i++) {
    await runOperation(op, viaApp, { message: `Idea ${i}` });
  }
  const another = await api.makeKey(bo.id, 'WRITE');
  assert.equal(
    (await api.callRest(another.key, 'POST', '/feedback', { message: 'Idea 5' })).status,
    201,
  );
  const limited = await api.callRest(another.key, 'POST', '/feedback', { message: 'Idea 6' });
  assert.equal(limited.status, 429);
  assert.equal((limited.body as { error: { code: string } }).error.code, 'rate_limited');
  assert.match(
    (limited.body as { error: { message: string } }).error.message,
    /5 feedback messages an hour/,
  );
  assert.equal(await db.feedback.count({ where: { userId: bo.id } }), 5);
});
