/**
 * Who can do what through the public API: ids from another account are never found, read-only
 * keys and connections can't write, and revoked keys and connections stop working at once.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type ApiErrorBody } from '~/server/api/public/errors';
import { type ApiExpense } from '~/server/api/public/serialize';
import { setupPublicApi } from './helpers/publicApi';

const code = (body: unknown) => (body as ApiErrorBody).error.code;

void test('access to the public API', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const api = await setupPublicApi();
  const { db, callRest, callTool } = api;
  const [{ hashSecret }, { revokeConnection }] = await Promise.all([
    import('~/server/api/public/apiKeys'),
    import('~/server/api/public/oauth/tokens'),
  ]);
  const [ana, ben, dee] = await Promise.all(['Ana', 'Ben', 'Dee'].map(api.makeUser));
  await api.befriend(ana!.id, ben!.id);
  const group = await db.group.create({
    data: {
      name: 'Trip',
      publicId: `trip-${api.suffix}`,
      userId: ana!.id,
      groupUsers: { create: [{ userId: ana!.id }, { userId: ben!.id }] },
    },
  });
  const anaKey = await api.makeKey(ana!.id);
  const created = await callRest(anaKey.key, 'POST', '/expenses', {
    name: 'Dinner',
    amount: '30.00',
    currency: 'USD',
    group_id: group.id,
    split: { type: 'equal' },
  });
  const expenseId = (created.body as { expense: ApiExpense }).expense.id;
  const write = {
    name: 'x',
    amount: '1.00',
    currency: 'USD',
    split: { type: 'equal', participants: [{ user_id: ana!.id }, { user_id: ben!.id }] },
  };

  // Dee shares nothing with Ana: every id of Ana's is "not found", and Ana can't be added
  const deeKey = (await api.makeKey(dee!.id)).key;
  for (const [method, path, body] of [
    ['GET', `/expenses/${expenseId}`],
    ['PATCH', `/expenses/${expenseId}`, { name: 'mine' }],
    ['DELETE', `/expenses/${expenseId}`],
    ['GET', `/expenses?group_id=${group.id}`],
    ['GET', `/expenses?friend_id=${ana!.id}`],
    ['GET', `/balances?group_id=${group.id}`],
    ['GET', `/balances?friend_id=${ana!.id}`],
    ['POST', '/expenses', { ...write, group_id: group.id }],
    ['POST', `/groups/${group.id}/members`, { members: [{ user_id: dee!.id }] }],
    ['PATCH', `/groups/${group.id}`, { name: 'Not my group' }],
    [
      'POST',
      '/settlements',
      { to_user_id: ana!.id, amount: '1.00', currency: 'USD', group_id: group.id },
    ],
  ] as [string, string, unknown?][]) {
    const res = await callRest(deeKey, method, path, body);
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.ok(!JSON.stringify(res.body).includes('Dinner'));
  }
  assert.equal(
    code(
      (
        await callRest(deeKey, 'POST', '/expenses', {
          ...write,
          split: { type: 'equal', participants: [{ user_id: dee!.id }, { user_id: ana!.id }] },
        })
      ).body,
    ),
    'forbidden',
  );
  assert.equal(
    code(
      (
        await callRest(deeKey, 'POST', '/settlements', {
          to_user_id: ana!.id,
          amount: '1.00',
          currency: 'USD',
        })
      ).body,
    ),
    'forbidden',
  );

  // A read-only key reads but never writes
  const readKey = (await api.makeKey(ana!.id, 'READ')).key;
  assert.equal((await callRest(readKey, 'GET', '/balances')).status, 200);
  for (const [method, path, body] of [
    ['POST', '/expenses', write],
    ['POST', '/groups', { name: 'Trip' }],
    ['POST', `/groups/${group.id}/members`, { members: [{ user_id: ben!.id }] }],
    ['POST', '/friends', { email: dee!.email }],
    ['PATCH', `/expenses/${expenseId}`, { name: 'x' }],
    ['DELETE', `/expenses/${expenseId}`],
    ['POST', '/settlements', { to_user_id: ben!.id, amount: '1.00', currency: 'USD' }],
  ] as [string, string, unknown?][]) {
    assert.equal(code((await callRest(readKey, method, path, body)).body), 'insufficient_scope');
  }
  assert.match((await callTool(readKey, 'create_expense', write)).text, /insufficient_scope/);

  // A connection allowed only to read is refused writes (step-up challenge), and its token
  // isn't accepted by the REST API at all
  const grant = async (scope: string) => {
    const token = `spa_${scope.length}${api.suffix}${Math.random()}`;
    const row = await db.oAuthGrant.create({
      data: {
        userId: ana!.id,
        clientId: 'test',
        clientName: 'Test app',
        scope,
        resource: 'https://splitpro.test/mcp',
        accessTokenHash: hashSecret(token),
        accessExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    return { token, id: row.id };
  };
  const reader = await grant('splitpro.read');
  assert.equal((await callTool(reader.token, 'get_balances', {})).status, 200);
  const denied = await callTool(reader.token, 'create_expense', write);
  assert.equal(denied.status, 403);
  assert.match(denied.headers.get('www-authenticate') ?? '', /error="insufficient_scope"/);
  assert.equal((await callRest(reader.token, 'GET', '/me')).status, 401);
  assert.equal(await db.expense.count({ where: { addedBy: ana!.id, name: 'x' } }), 0);

  // Revoked keys and connections stop at once
  assert.equal((await callRest(anaKey.key, 'GET', '/me')).status, 200);
  await db.apiKey.update({ where: { id: anaKey.row.id }, data: { revokedAt: new Date() } });
  assert.equal((await callRest(anaKey.key, 'GET', '/me')).status, 401);
  const writer = await grant('splitpro.read splitpro.write');
  assert.equal((await callTool(writer.token, 'me', {})).status, 200);
  assert.equal(await revokeConnection(ben!.id, writer.id), false, "not Ben's to revoke");
  assert.equal(await revokeConnection(ana!.id, writer.id), true);
  assert.equal((await callTool(writer.token, 'me', {})).status, 401);
});
