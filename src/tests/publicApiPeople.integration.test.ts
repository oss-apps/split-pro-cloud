import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type ApiExpense } from '~/server/api/public/serialize';
import { setupPublicApi } from './helpers/publicApi';

const options = { skip: !process.env.TEST_DATABASE_URL };

void test(
  'email variants resolve to one member and count once only for new people',
  options,
  async () => {
    const { db, suffix, makeUser, makeKey, callRest } = await setupPublicApi();
    const me = await makeUser('Ana');
    const { key } = await makeKey(me.id);
    const email = `Sam+trip-${suffix}@Example.com`;
    const sam = await db.user.create({ data: { email, name: 'Sam' } });
    const lower = email.toLowerCase();
    const created = await callRest(key, 'POST', '/groups', {
      name: 'Trip',
      members: [{ email: lower }, { email: email.toUpperCase() }],
    });
    assert.equal(created.status, 201);
    const { group } = created.body as { group: { id: number; members: { id: number }[] } };
    assert.deepEqual(
      group.members.map((m) => m.id),
      [me.id, sam.id],
    );
    const added = await callRest(key, 'POST', '/friends', { email: ` ${lower} ` });
    assert.deepEqual(added.body, { friend: { id: sam.id, name: 'Sam' } });

    const fresh = `Jo-${suffix}@example.com`;
    const updated = await callRest(key, 'POST', `/groups/${group.id}/members`, {
      members: [{ email }, { email: fresh }, { email: fresh.toUpperCase() }],
    });
    assert.equal(updated.status, 200);
    assert.equal(await db.groupUser.count({ where: { groupId: group.id } }), 3);
    assert.equal(await db.user.findUnique({ where: { email: lower } }), null);
    const cap = await db.rateLimit.findUniqueOrThrow({ where: { key: `api:people:1h:${me.id}` } });
    assert.equal(cap.count, 1);
  },
);

void test('import a group through MCP and split a bill with its members', options, async () => {
  const { db, suffix, makeUser, makeKey, callTool, callRest } = await setupPublicApi();
  const me = await makeUser('Ana');
  const { key } = await makeKey(me.id);
  const call = async <T>(tool: string, args: Record<string, unknown>) => {
    const { text } = await callTool(key, tool, args);
    const data = text.match(/^data: (.+)$/m)?.[1] ?? text;
    const { result } = JSON.parse(data) as { result: { structuredContent: T } };
    assert.ok(result.structuredContent, text);
    return result.structuredContent;
  };
  const ben = { email: `ben-${suffix}@example.com`, name: 'Ben' };
  const input = {
    name: 'Lisbon',
    currency: 'EUR',
    members: [ben, { email: `cy-${suffix}@example.com` }],
  };
  const { group } = await call<{ group: { id: number; members: { id: number }[] } }>(
    'create_group',
    {
      ...input,
      idempotency_key: 'trip',
    },
  );
  assert.equal(group.members.length, 3);
  assert.ok(group.members.some(({ id }) => id === me.id));
  assert.ok((await db.group.findUniqueOrThrow({ where: { id: group.id } })).artKey);
  const retry = await callRest(key, 'POST', '/groups', input, { 'idempotency-key': 'trip' });
  assert.equal(retry.status, 201);
  assert.equal(retry.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(retry.body, { group });

  const { expense } = await call<{ expense: ApiExpense }>('create_expense', {
    name: 'Dinner',
    group_id: group.id,
    amount: '30.00',
    split: { type: 'equal' },
  });
  assert.equal(expense.amount.currency, 'EUR');
  assert.deepEqual(
    expense.participants.map((p) => p.owed.minor),
    [1000, 1000, 1000],
  );
  assert.ok(expense.participants.some((p) => p.person.name === 'Ben'));

  const { friend } = await call<{ friend: { id: number } }>('add_friend', {
    email: `dee-${suffix}@example.com`,
  });
  const members = [ben, { user_id: friend.id }];
  await call('add_group_members', { group_id: group.id, members });
  const path = `/groups/${group.id}/members`;
  assert.equal((await callRest(key, 'POST', path, { members })).status, 200);
  assert.equal(await db.groupUser.count({ where: { groupId: group.id } }), 4);
  const stranger = await makeUser('Stranger');
  assert.equal(
    (await callRest(key, 'POST', path, { members: [{ user_id: stranger.id }] })).status,
    403,
  );
  await db.group.update({ where: { id: group.id }, data: { archivedAt: new Date() } });
  const archived = await callRest(key, 'POST', path, { members: [{ email: stranger.email }] });
  assert.equal(archived.status, 409);
  assert.match(JSON.stringify(archived.body), /group_archived/);
});

void test(
  'new people are capped across keys and tools, atomically, excluding existing accounts',
  options,
  async () => {
    const { db, suffix, makeUser, makeKey, callRest, callTool } = await setupPublicApi();
    const me = await makeUser('Ana');
    const { key } = await makeKey(me.id);
    const otherKey = (await makeKey(me.id)).key;
    const members = Array.from({ length: 49 }, (_, i) => ({ email: `${i}-${suffix}@example.com` }));
    const created = await callRest(key, 'POST', '/groups', { name: 'Trip', members });
    assert.equal(created.status, 201);
    const path = `/groups/${(created.body as { group: { id: number } }).group.id}/members`;
    const extra = [{ email: `one-${suffix}@example.com` }, { email: `two-${suffix}@example.com` }];
    const blocked = await callRest(otherKey, 'POST', path, { members: extra });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal(await db.user.count({ where: { email: { in: extra.map((c) => c.email) } } }), 0);

    // Exactly one free slot, even under concurrent requests.
    const attempts = await Promise.all(
      extra.map((person) => callRest(key, 'POST', '/friends', person)),
    );
    assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 429]);
    const existing = await makeUser('Ben');
    const added = await callRest(otherKey, 'POST', '/friends', {
      email: existing.email,
      name: 'Ignored',
    });
    assert.deepEqual(added.body, { friend: { id: existing.id, name: 'Ben' } });
    const denied = await callTool(otherKey, 'add_friend', {
      email: `another-${suffix}@example.com`,
    });
    assert.match(denied.text, /rate_limited/);

    // Advance through three more hourly windows without resetting the daily counter.
    const nextHour = () =>
      db.rateLimit.update({
        where: { key: `api:people:1h:${me.id}` },
        data: { expiresAt: new Date(0) },
      });
    for (let hour = 1; hour <= 3; hour++) {
      await nextHour();
      const batch = Array.from({ length: 50 }, (_, i) => ({
        email: `batch${hour}-${i}-${suffix}@example.com`,
      }));
      assert.equal((await callRest(key, 'POST', path, { members: batch })).status, 200);
    }
    await nextHour();
    const daily = await callRest(key, 'POST', '/friends', { email: `last-${suffix}@example.com` });
    assert.equal(daily.status, 429);
    assert.match(JSON.stringify(daily.body), /200 new people a day/);
  },
);
