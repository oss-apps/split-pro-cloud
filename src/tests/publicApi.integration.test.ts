/**
 * The public API through both doors, against a real database: REST (/api/v1) and MCP (/mcp, with
 * the official SDK client, on both hosts and both protocol eras). Covers every operation, the
 * error shapes, idempotent retries, read-only and revoked keys, ids from other accounts, the
 * feature flag, and that balances reconcile after every write.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type ApiErrorBody } from '~/server/api/public/errors';
import { type ApiExpense } from '~/server/api/public/serialize';
import { setupPublicApi } from './helpers/publicApi';

const databaseUrl = process.env.TEST_DATABASE_URL;

type Money = { currency: string; amount: string; minor: number };
type Breakdown = { person: { id: number; name: string | null }; paid: Money; owed: Money; net: Money }[];
type Preview = { amount: Money; paid_by: { id: number }; participants: Breakdown };
type ToolResult = {
  isError?: boolean;
  content: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
};

const errorOf = (body: unknown) => (body as ApiErrorBody).error;

void test('public API: REST and MCP', { skip: !databaseUrl }, async (t) => {
  const api = await setupPublicApi();
  const { db, callRest, makeKey, makeUser, befriend, assertReconciled } = api;

  const [ana, ben, cy, dee] = await Promise.all(['Ana', 'Ben', 'Cy', 'Dee'].map(makeUser));
  const people = [ana!, ben!, cy!, dee!];
  const ids = people.map((p) => p.id);
  await befriend(ana!.id, ben!.id);
  await befriend(ana!.id, cy!.id);
  const group = await db.group.create({
    data: {
      name: `Trip ${api.suffix}`,
      publicId: `trip-${api.suffix}`,
      userId: ana!.id,
      defaultCurrency: 'EUR',
      groupUsers: { create: [{ userId: ana!.id }, { userId: ben!.id }, { userId: cy!.id }] },
    },
  });
  const anaKey = await makeKey(ana!.id, 'WRITE');
  const anaReadKey = await makeKey(ana!.id, 'READ');
  const benKey = await makeKey(ben!.id, 'WRITE');
  // Dee knows nobody here: every id below belongs to someone else's account.
  const deeKey = await makeKey(dee!.id, 'WRITE');

  const created: ApiExpense[] = [];

  await t.test('me and find_people', async () => {
    const me = await callRest(anaKey, 'GET', '/me');
    assert.equal(me.status, 200);
    assert.deepEqual((me.body as { user: unknown }).user, {
      id: ana!.id,
      name: 'Ana',
      email: ana!.email,
      default_currency: 'USD',
    });
    const found = await callRest(anaKey, 'GET', '/people?query=BE');
    assert.deepEqual(
      (found.body as { people: { id: number }[] }).people.map((p) => p.id),
      [ben!.id],
    );
    const groups = await callRest(anaKey, 'GET', `/people?query=${encodeURIComponent('trip')}`);
    assert.deepEqual((groups.body as { groups: { id: number }[] }).groups.map((g) => g.id), [group.id]);
  });

  await t.test('preview, then create the same expense: same breakdown, saved once', async () => {
    const body = {
      name: 'Dinner',
      amount: '100.00',
      group_id: group.id,
      split: { type: 'equal' },
    };
    const preview = await callRest(anaKey, 'POST', '/expenses/preview', body);
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const p = preview.body as Preview;
    assert.equal(p.amount.currency, 'EUR', "the group's currency");
    // 100.00 in three: the extra cent goes to the lowest user id, as in the app.
    const lowest = Math.min(ana!.id, ben!.id, cy!.id);
    assert.deepEqual(
      p.participants.map((row) => [row.person.id, row.owed.minor, row.net.minor]),
      [ana!, ben!, cy!].sort((a, b) => a.id - b.id).map((person) => {
        const owed = person.id === lowest ? 3334 : 3333;
        return [person.id, owed, (person.id === ana!.id ? 10000 : 0) - owed];
      }),
    );
    assert.equal(await db.expense.count({ where: { groupId: group.id } }), 0, 'preview saves nothing');

    const first = await callRest(anaKey, 'POST', '/expenses', body, { 'idempotency-key': `dinner-${api.suffix}` });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const expense = (first.body as { expense: ApiExpense }).expense;
    assert.equal(expense.added_via, 'api');
    assert.deepEqual(
      expense.participants.map((row) => [row.person.id, row.paid.minor, row.owed.minor, row.net.minor]),
      p.participants.map((row) => [row.person.id, row.paid.minor, row.owed.minor, row.net.minor]),
    );
    created.push(expense);

    // A retry with the same key and body returns the first result and adds nothing.
    const retry = await callRest(anaKey, 'POST', '/expenses', body, { 'idempotency-key': `dinner-${api.suffix}` });
    assert.equal(retry.status, 201);
    assert.equal(retry.headers.get('idempotent-replayed'), 'true');
    assert.deepEqual(retry.body, first.body);
    assert.equal(await db.expense.count({ where: { groupId: group.id } }), 1);

    // The same key with a different body is refused.
    const reused = await callRest(anaKey, 'POST', '/expenses', { ...body, amount: '101.00' }, { 'idempotency-key': `dinner-${api.suffix}` });
    assert.equal(reused.status, 422);
    assert.equal(errorOf(reused.body).code, 'idempotency_key_reused');
    assert.equal(errorOf(reused.body).retryable, false);

    const row = await db.expense.findUniqueOrThrow({ where: { id: expense.id } });
    assert.equal(row.source, 'api');
    assert.equal(row.sourceName, null);
    await assertReconciled(ids);
  });

  await t.test('a personal expense with exact amounts, then edits', async () => {
    const res = await callRest(anaKey, 'POST', '/expenses', {
      name: 'Groceries',
      amount: '45.67',
      currency: 'USD',
      paid_by: ben!.id,
      date: '2026-12-01',
      category: 'groceries',
      split: {
        type: 'exact',
        participants: [
          { user_id: ana!.id, amount: '20.00' },
          { user_id: ben!.id, amount: '25.67' },
        ],
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const expense = (res.body as { expense: ApiExpense }).expense;
    assert.equal(expense.date, '2026-12-01T12:00:00.000Z');
    assert.equal(expense.paid_by.id, ben!.id);
    assert.deepEqual(expense.you, {
      paid: { currency: 'USD', amount: '0.00', minor: 0 },
      owed: { currency: 'USD', amount: '20.00', minor: 2000 },
      net: { currency: 'USD', amount: '-20.00', minor: -2000 },
    });
    created.push(expense);
    await assertReconciled(ids);

    const before = await db.balance.findMany({ where: { userId: { in: [ana!.id, ben!.id] } }, orderBy: [{ userId: 'asc' }, { friendId: 'asc' }, { currency: 'asc' }] });
    const renamed = await callRest(anaKey, 'PATCH', `/expenses/${expense.id}`, { name: 'Weekly groceries', category: 'food' });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal((renamed.body as { expense: ApiExpense }).expense.name, 'Weekly groceries');
    const after = await db.balance.findMany({ where: { userId: { in: [ana!.id, ben!.id] } }, orderBy: [{ userId: 'asc' }, { friendId: 'asc' }, { currency: 'asc' }] });
    assert.deepEqual(after.map((b) => b.amount), before.map((b) => b.amount), 'renaming moves no money');

    const needsSplit = await callRest(anaKey, 'PATCH', `/expenses/${expense.id}`, { amount: '50.00' });
    assert.equal(needsSplit.status, 400);
    assert.match(errorOf(needsSplit.body).message, /split: Required/);

    const resplit = await callRest(anaKey, 'PATCH', `/expenses/${expense.id}`, {
      amount: '50.00',
      split: { type: 'shares', participants: [{ user_id: ana!.id, shares: '3' }, { user_id: ben!.id, shares: '1' }] },
    });
    assert.equal(resplit.status, 200, JSON.stringify(resplit.body));
    const edited = (resplit.body as { expense: ApiExpense }).expense;
    assert.deepEqual(edited.you?.owed.minor, 3750);
    assert.equal(edited.paid_by.id, ben!.id, 'the payer stays when not sent');
    await assertReconciled(ids);
  });

  await t.test('settle-ups, personal and in a group', async () => {
    const personal = await callRest(benKey, 'POST', '/settlements', {
      to_user_id: ana!.id,
      amount: '10.00',
      currency: 'USD',
    }, { 'idempotency-key': `settle-${api.suffix}` });
    assert.equal(personal.status, 201, JSON.stringify(personal.body));
    const settlement = (personal.body as { settlement: ApiExpense }).settlement;
    assert.equal(settlement.is_settlement, true);
    assert.equal(settlement.name, 'Settle up');
    await assertReconciled(ids);

    const inGroup = await callRest(anaKey, 'POST', '/settlements', {
      from_user_id: ben!.id,
      to_user_id: cy!.id,
      amount: '5.00',
      currency: 'EUR',
      group_id: group.id,
      note: 'Taxi share',
    });
    assert.equal(inGroup.status, 201, JSON.stringify(inGroup.body));
    await assertReconciled(ids);

    const outside = await callRest(anaKey, 'POST', '/settlements', { from_user_id: ben!.id, to_user_id: cy!.id, amount: '1.00', currency: 'USD' });
    assert.equal(outside.status, 403);
    assert.equal(errorOf(outside.body).code, 'forbidden');
  });

  await t.test('balances and lists', async () => {
    const overall = await callRest(anaKey, 'GET', '/balances');
    assert.equal(overall.status, 200);
    const stored = await db.balance.findMany({ where: { userId: ana!.id, amount: { not: 0 } } });
    const totals = (overall.body as { people: { person: { id: number }; balances: Money[] }[] }).people
      .flatMap((p) => p.balances.map((b) => [p.person.id, b.currency, b.minor]))
      .sort();
    assert.deepEqual(totals, stored.map((b) => [b.friendId, b.currency, b.amount]).sort());

    const withBen = await callRest(anaKey, 'GET', `/balances?friend_id=${ben!.id}`);
    assert.equal(withBen.status, 200);
    const inGroup = await callRest(anaKey, 'GET', `/balances?group_id=${group.id}`);
    assert.equal(inGroup.status, 200);

    const page1 = await callRest(anaKey, 'GET', '/expenses?limit=2');
    const first = page1.body as { expenses: ApiExpense[]; next_cursor: string | null };
    assert.equal(first.expenses.length, 2);
    assert.ok(first.next_cursor);
    const page2 = await callRest(anaKey, 'GET', `/expenses?limit=2&cursor=${first.next_cursor}`);
    const second = page2.body as { expenses: ApiExpense[] };
    assert.ok(second.expenses.every((e) => !first.expenses.some((f) => f.id === e.id)), 'no repeats across pages');

    const searched = await callRest(anaKey, 'GET', '/expenses?search=GROCER');
    assert.deepEqual((searched.body as { expenses: ApiExpense[] }).expenses.map((e) => e.name), ['Weekly groceries']);
    const ranged = await callRest(anaKey, 'GET', '/expenses?from_date=2026-12-01&to_date=2026-12-01');
    assert.deepEqual((ranged.body as { expenses: ApiExpense[] }).expenses.map((e) => e.name), ['Weekly groceries']);

    const groups = await callRest(anaKey, 'GET', '/groups');
    assert.ok((groups.body as { groups: { id: number }[] }).groups.some((g) => g.id === group.id));
    const friends = await callRest(anaKey, 'GET', '/friends');
    assert.deepEqual((friends.body as { friends: { id: number }[] }).friends.map((f) => f.id).sort(), [ben!.id, cy!.id].sort());

    const one = await callRest(anaKey, 'GET', `/expenses/${created[0]!.id}`);
    assert.equal((one.body as { expense: ApiExpense }).expense.id, created[0]!.id);
  });

  await t.test('errors: shape, codes and status', async () => {
    const cases: [string, string, unknown, number, string][] = [
      ['POST', '/expenses', { name: 'x', amount: '10', split: { type: 'equal' } }, 400, 'invalid_input'],
      ['POST', '/expenses', { name: 'x', amount: 10, split: { type: 'equal', participants: [{ user_id: ana!.id }] } }, 400, 'invalid_input'],
      ['POST', '/expenses', { name: 'x', amount: '10.001', currency: 'USD', split: { type: 'equal', participants: [{ user_id: ana!.id }] } }, 400, 'invalid_input'],
      ['POST', '/expenses', { name: 'x', amount: '10', currency: 'JPY', split: { type: 'exact', participants: [{ user_id: ana!.id, amount: '3' }, { user_id: ben!.id, amount: '6' }] } }, 422, 'amounts_do_not_add_up'],
      ['POST', '/expenses', { name: 'x', amount: '10', currency: 'USD', split: { type: 'percent', participants: [{ user_id: ana!.id, percent: '50' }, { user_id: ben!.id, percent: '49.99' }] } }, 422, 'amounts_do_not_add_up'],
      ['POST', '/expenses', { name: 'x', amount: '10', currency: 'USD', payers: [{ user_id: ana!.id, amount: '5' }, { user_id: ben!.id, amount: '5' }], split: { type: 'equal', participants: [{ user_id: ana!.id }, { user_id: ben!.id }] } }, 422, 'multi_payer_disabled'],
      ['POST', '/expenses', { name: 'x', amount: '10', currency: 'XXX', split: { type: 'equal', participants: [{ user_id: ana!.id }] } }, 400, 'invalid_input'],
      ['POST', '/expenses', { name: 'x', amount: '10', currency: 'USD', unknown: 1, split: { type: 'equal', participants: [{ user_id: ana!.id }] } }, 400, 'invalid_input'],
      ['POST', '/expenses', { name: 'x', amount: '10', currency: 'USD', split: { type: 'equal', participants: [{ user_id: ana!.id }, { user_id: dee!.id }] } }, 403, 'forbidden'],
      ['GET', '/expenses/does-not-exist', undefined, 404, 'not_found'],
      ['GET', '/nope', undefined, 404, 'not_found'],
    ];
    for (const [method, path, body, status, code] of cases) {
      const res = await callRest(anaKey, method, path, body);
      assert.equal(res.status, status, `${method} ${path} ${JSON.stringify(body)}: ${JSON.stringify(res.body)}`);
      const error = errorOf(res.body);
      assert.equal(error.code, code);
      assert.equal(typeof error.message, 'string');
      assert.ok(error.message.length > 10);
      assert.equal(typeof error.retryable, 'boolean');
    }
    const invalid = await callRest(anaKey, 'POST', '/expenses', { name: '', amount: '1.00', split: { type: 'nope' } });
    const issues = (errorOf(invalid.body).details as { issues: { field: string }[] }).issues.map((i) => i.field);
    assert.deepEqual(issues.sort(), ['name', 'split.type']);
    assert.equal(await db.expense.count({ where: { addedBy: ana!.id, name: 'x' } }), 0, 'no failed write saved anything');
  });

  await t.test('archived groups are read-only', async () => {
    await db.group.update({ where: { id: group.id }, data: { archivedAt: new Date(), archivedById: ana!.id } });
    const res = await callRest(anaKey, 'POST', '/expenses', { name: 'Late', amount: '5.00', group_id: group.id, split: { type: 'equal' } });
    assert.equal(res.status, 409);
    assert.equal(errorOf(res.body).code, 'group_archived');
    const edit = await callRest(anaKey, 'PATCH', `/expenses/${created[0]!.id}`, { name: 'Renamed' });
    assert.equal(errorOf(edit.body).code, 'group_archived');
    const del = await callRest(anaKey, 'DELETE', `/expenses/${created[0]!.id}`);
    assert.equal(errorOf(del.body).code, 'group_archived');
    await db.group.update({ where: { id: group.id }, data: { archivedAt: null, archivedById: null } });
  });

  await t.test('read-only and revoked keys', async () => {
    const read = await callRest(anaReadKey, 'GET', '/balances');
    assert.equal(read.status, 200);
    const preview = await callRest(anaReadKey, 'POST', '/expenses/preview', { name: 'x', amount: '1.00', currency: 'USD', split: { type: 'equal', participants: [{ user_id: ana!.id }, { user_id: ben!.id }] } });
    assert.equal(preview.status, 200, 'preview is a read');
    for (const [method, path, body] of [
      ['POST', '/expenses', { name: 'x', amount: '1.00', currency: 'USD', split: { type: 'equal', participants: [{ user_id: ana!.id }] } }],
      ['PATCH', `/expenses/${created[1]!.id}`, { name: 'x' }],
      ['DELETE', `/expenses/${created[1]!.id}`, undefined],
      ['POST', '/settlements', { to_user_id: ben!.id, amount: '1.00', currency: 'USD' }],
    ] as const) {
      const res = await callRest(anaReadKey, method, path, body);
      assert.equal(res.status, 403, path);
      assert.equal(errorOf(res.body).code, 'insufficient_scope');
    }

    const temp = await api.apiKeys.createApiKey(ana!.id, 'temp', 'WRITE');
    assert.equal((await callRest(temp.key, 'GET', '/me')).status, 200);
    assert.equal(await api.apiKeys.revokeApiKey(ana!.id, temp.row.id), true);
    const revoked = await callRest(temp.key, 'GET', '/me');
    assert.equal(revoked.status, 401);
    assert.equal(errorOf(revoked.body).code, 'unauthorized');
    assert.match(revoked.headers.get('www-authenticate') ?? '', /^Bearer /);
    assert.equal((await callRest(null, 'GET', '/me')).status, 401);
    assert.equal((await callRest('sp_wrong', 'GET', '/me')).status, 401);
    assert.equal((await callRest(`${anaKey.slice(0, -1)}x`, 'GET', '/me')).status, 401);
    const stored = await db.apiKey.findUniqueOrThrow({ where: { id: temp.row.id } });
    assert.notEqual(stored.tokenHash, temp.key, 'only a hash is stored');
    assert.ok(!JSON.stringify(stored).includes(temp.key.slice(10)));
  });

  await t.test('ids from other accounts are never found, for every operation that takes one', async () => {
    const expenseId = created[0]!.id;
    const attempts: [string, string, unknown][] = [
      ['GET', `/expenses/${expenseId}`, undefined],
      ['PATCH', `/expenses/${expenseId}`, { name: 'mine now' }],
      ['DELETE', `/expenses/${expenseId}`, undefined],
      ['GET', `/expenses?group_id=${group.id}`, undefined],
      ['GET', `/expenses?friend_id=${ana!.id}`, undefined],
      ['GET', `/balances?group_id=${group.id}`, undefined],
      ['GET', `/balances?friend_id=${ana!.id}`, undefined],
      ['POST', '/expenses', { name: 'x', amount: '1.00', group_id: group.id, split: { type: 'equal' } }],
      ['POST', '/expenses/preview', { name: 'x', amount: '1.00', group_id: group.id, split: { type: 'equal' } }],
      ['POST', '/settlements', { to_user_id: ana!.id, amount: '1.00', currency: 'USD', group_id: group.id }],
    ];
    for (const [method, path, body] of attempts) {
      const res = await callRest(deeKey, method, path, body);
      assert.equal(res.status, 404, `${method} ${path}: ${JSON.stringify(res.body)}`);
      assert.equal(errorOf(res.body).code, 'not_found');
      assert.ok(!JSON.stringify(res.body).includes('Ana'), 'nothing about the other account leaks');
    }
    // People they don't know can't be put on an expense or a settle-up.
    for (const body of [
      { name: 'x', amount: '1.00', currency: 'USD', split: { type: 'equal', participants: [{ user_id: dee!.id }, { user_id: ana!.id }] } },
    ]) {
      const res = await callRest(deeKey, 'POST', '/expenses', body);
      assert.equal(errorOf(res.body).code, 'forbidden');
    }
    const settle = await callRest(deeKey, 'POST', '/settlements', { to_user_id: ana!.id, amount: '1.00', currency: 'USD' });
    assert.equal(errorOf(settle.body).code, 'forbidden');
    const found = await callRest(deeKey, 'GET', '/people?query=ana');
    assert.deepEqual(found.body, { people: [], groups: [] });
    const lists = await callRest(deeKey, 'GET', '/expenses');
    assert.deepEqual((lists.body as { expenses: unknown[] }).expenses, []);

    // A group member who is not in a group expense can see it but not change it.
    const third = await callRest(anaKey, 'POST', '/expenses', { name: 'Just us', amount: '8.00', group_id: group.id, split: { type: 'equal', participants: [{ user_id: ana!.id }, { user_id: ben!.id }] } });
    const thirdId = (third.body as { expense: ApiExpense }).expense.id;
    const cyKey = await makeKey(cy!.id);
    assert.equal((await callRest(cyKey, 'GET', `/expenses/${thirdId}`)).status, 200);
    const cyEdit = await callRest(cyKey, 'PATCH', `/expenses/${thirdId}`, { name: 'nope' });
    assert.equal(errorOf(cyEdit.body).code, 'forbidden');
    await assertReconciled(ids);
  });

  await t.test('delete is idempotent and reverses balances', async () => {
    const id = created[1]!.id;
    const first = await callRest(anaKey, 'DELETE', `/expenses/${id}`, undefined, { 'idempotency-key': `del-${api.suffix}` });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(first.body, { expense_id: id, deleted: true, already_deleted: false });
    const replay = await callRest(anaKey, 'DELETE', `/expenses/${id}`, undefined, { 'idempotency-key': `del-${api.suffix}` });
    assert.deepEqual(replay.body, first.body);
    const again = await callRest(anaKey, 'DELETE', `/expenses/${id}`);
    assert.deepEqual(again.body, { expense_id: id, deleted: true, already_deleted: true });
    const edit = await callRest(anaKey, 'PATCH', `/expenses/${id}`, { name: 'back' });
    assert.equal(errorOf(edit.body).code, 'expense_deleted');
    await assertReconciled(ids);
  });

  await t.test('MCP: tools, annotations and a create with retries', async () => {
    const client = await api.connectMcp(anaKey);
    assert.match(client.getInstructions() ?? '', /Does not|never moves|only records/i);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), [
      'me', 'find_people', 'list_friends', 'list_groups', 'get_balances', 'list_expenses', 'get_expense',
      'preview_expense', 'create_expense', 'edit_expense', 'delete_expense', 'record_settlement',
    ]);
    tools.forEach((tool) => {
      assert.ok(tool.title, `${tool.name} has a title`);
      assert.ok(tool.name.length <= 64);
      assert.equal(typeof tool.annotations?.readOnlyHint, 'boolean', tool.name);
      assert.equal(typeof tool.annotations?.destructiveHint, 'boolean', tool.name);
      assert.equal(tool.annotations?.openWorldHint, false, tool.name);
      assert.ok(tool.outputSchema, `${tool.name} has an output schema`);
    });
    const hints = Object.fromEntries(tools.map((tool) => [tool.name, [tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint]]));
    assert.deepEqual(hints.preview_expense, [true, false]);
    assert.deepEqual(hints.create_expense, [false, false]);
    assert.deepEqual(hints.edit_expense, [false, true]);
    assert.deepEqual(hints.delete_expense, [false, true]);
    assert.deepEqual(hints.record_settlement, [false, true]);
    assert.match(tools.find((tool) => 'record_settlement' === tool.name)!.description!, /no money is moved/i);
    assert.ok('idempotency_key' in ((tools.find((tool) => 'create_expense' === tool.name)!.inputSchema.properties ?? {}) as object));

    const args = {
      name: 'Museum',
      amount: '30.00',
      currency: 'USD',
      split: { type: 'percent', participants: [{ user_id: ana!.id, percent: '50' }, { user_id: cy!.id, percent: '50' }] },
      idempotency_key: `museum-${api.suffix}`,
    };
    const first = (await client.callTool({ name: 'create_expense', arguments: args })) as ToolResult;
    assert.equal(first.isError, undefined, JSON.stringify(first));
    const expense = (first.structuredContent as { expense: ApiExpense }).expense;
    assert.equal(expense.added_via, 'api');
    const retry = (await client.callTool({ name: 'create_expense', arguments: args })) as ToolResult;
    assert.deepEqual(retry.structuredContent, first.structuredContent);
    assert.match(retry.content[0]!.text!, /Already done earlier/);
    assert.equal(await db.expense.count({ where: { name: 'Museum', addedBy: ana!.id } }), 1);
    await assertReconciled(ids);
    await client.close();
  });

  await t.test('MCP: errors are tool results the model can act on', async () => {
    const client = await api.connectMcp(anaKey, { modern: true });
    const bad = (await client.callTool({
      name: 'create_expense',
      arguments: { name: 'x', amount: '10.00', currency: 'USD', split: { type: 'exact', participants: [{ user_id: ana!.id, amount: '4.00' }, { user_id: ben!.id, amount: '5.00' }] } },
    })) as ToolResult;
    assert.equal(bad.isError, true);
    const error = (bad.structuredContent as ApiErrorBody).error;
    assert.equal(error.code, 'amounts_do_not_add_up');
    assert.equal(error.retryable, false);
    assert.match(bad.content[0]!.text!, /add up to 9\.00 .* 10\.00 .*short by 1\.00/);
    assert.match(bad.content[0]!.text!, /error code: amounts_do_not_add_up/);

    const invalid = (await client.callTool({ name: 'get_expense', arguments: { expense_id: 42 } })) as ToolResult;
    assert.equal(invalid.isError, true);
    assert.equal((invalid.structuredContent as ApiErrorBody).error.code, 'invalid_input');
    assert.match(invalid.content[0]!.text!, /expense_id/);

    const missing = (await client.callTool({ name: 'get_expense', arguments: { expense_id: 'nope' } })) as ToolResult;
    assert.equal((missing.structuredContent as ApiErrorBody).error.code, 'not_found');
    assert.match(missing.content[0]!.text!, /list_expenses/);

    await assert.rejects(client.callTool({ name: 'transfer_money', arguments: {} }), (err: { code?: number }) => -32602 === err.code);
    await client.close();

    const reader = await api.connectMcp(anaReadKey);
    const denied = (await reader.callTool({ name: 'delete_expense', arguments: { expense_id: created[0]!.id } })) as ToolResult;
    assert.equal((denied.structuredContent as ApiErrorBody).error.code, 'insufficient_scope');
    await reader.close();
  });

  await t.test('MCP: both hosts, and 401 with a challenge without credentials', async () => {
    for (const url of ['https://splitpro.test/mcp', 'https://mcp.splitpro.test/mcp']) {
      for (const modern of [false, true]) {
        const client = await api.connectMcp(benKey, { url, modern });
        const result = (await client.callTool({ name: 'me', arguments: {} })) as ToolResult;
        assert.equal((result.structuredContent as { user: { id: number } }).user.id, ben!.id, `${url} ${modern}`);
        await client.close();
      }
    }
    const unauthenticated = await api.mcpFetch('https://mcp.splitpro.test/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(unauthenticated.status, 401);
    assert.match(unauthenticated.headers.get('www-authenticate') ?? '', /^Bearer .*scope="splitpro\.read splitpro\.write"/);
    const badOrigin = await api.mcpFetch('https://mcp.splitpro.test/mcp', {
      method: 'POST',
      headers: { origin: 'https://evil.example', authorization: `Bearer ${benKey}`, 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(badOrigin.status, 403);
  });

  await t.test('rate limits answer 429 with Retry-After', async () => {
    const key = await makeKey(cy!.id, 'READ', 'busy');
    for (let i = 0; i < 120; i++) {
      assert.equal((await callRest(key, 'GET', '/me')).status, 200);
    }
    const last = await callRest(key, 'GET', '/me');
    assert.equal(last.status, 429);
    assert.equal(errorOf(last.body).code, 'rate_limited');
    assert.equal(errorOf(last.body).retryable, true);
    assert.ok(Number(last.headers.get('retry-after')) > 0);
  });

  await t.test('everything is off without API_ENABLED', async () => {
    api.env.API_ENABLED = false;
    try {
      assert.equal((await callRest(anaKey, 'GET', '/me')).status, 404);
      assert.equal((await callRest(anaKey, 'GET', '/openapi.json')).status, 404);
      const mcp = await api.mcpFetch('https://mcp.splitpro.test/mcp', { method: 'POST', headers: { authorization: `Bearer ${anaKey}` }, body: '{}' });
      assert.equal(mcp.status, 404);
    } finally {
      api.env.API_ENABLED = true;
    }
  });

  await t.test('the OpenAPI document lists every operation and error code', async () => {
    const res = await callRest(null, 'GET', '/openapi.json');
    const doc = res.body as { openapi: string; paths: Record<string, Record<string, { operationId: string }>>; components: { schemas: { Error: { 'x-error-codes': Record<string, unknown> } } } };
    assert.equal(doc.openapi, '3.1.0');
    const operationIds = Object.values(doc.paths).flatMap((methods) => Object.values(methods).map((op) => op.operationId));
    assert.equal(operationIds.length, 12);
    assert.ok('amounts_do_not_add_up' in doc.components.schemas.Error['x-error-codes']);
  });
});
