/**
 * Retries and races: a write retried with its idempotency key is saved once, even when the first
 * attempt stalls past its lease and a retry takes over; and concurrent edits never lose one: a
 * rename can't write back old money, and a money edit made from an old version is refused.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type ApiErrorBody } from '~/server/api/public/errors';
import { type ApiExpense } from '~/server/api/public/serialize';
import { setupPublicApi } from './helpers/publicApi';

const waitFor = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting');
};

void test(
  'idempotent retries and concurrent edits',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const api = await setupPublicApi();
    const { db, callRest } = api;
    const [ana, ben] = await Promise.all(['Ana', 'Ben'].map(api.makeUser));
    await api.befriend(ana!.id, ben!.id);
    const group = await db.group.create({
      data: {
        name: 'Flat',
        publicId: `flat-${api.suffix}`,
        userId: ana!.id,
        groupUsers: { create: [{ userId: ana!.id }, { userId: ben!.id }] },
      },
    });
    const { key } = await api.makeKey(ana!.id);
    const body = (name: string) => ({
      name,
      amount: '10.00',
      currency: 'USD',
      group_id: group.id,
      split: { type: 'equal' },
    });
    const count = (name: string) =>
      db.expense.count({ where: { name, addedBy: ana!.id, deletedAt: null } });

    // Retried, and raced, with the same key: saved once, the first result replayed
    const idem = { 'idempotency-key': `k-${api.suffix}` };
    const [first, racing] = await Promise.all([
      callRest(key, 'POST', '/expenses', body('Rent'), idem),
      callRest(key, 'POST', '/expenses', body('Rent'), idem),
    ]);
    const retry = await callRest(key, 'POST', '/expenses', body('Rent'), idem);
    assert.equal(await count('Rent'), 1);
    assert.deepEqual(retry.body, 201 === first.status ? first.body : racing.body);
    assert.equal(
      (await callRest(key, 'POST', '/expenses', body('Other'), idem)).status,
      422,
      'same key, other request',
    );

    // The first attempt stalls (it waits on a lock) past its lease; a retry takes the key over.
    // Whichever commits, only one expense is saved, and a retry replays it.
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const lock = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${group.id} FOR UPDATE`;
        await released;
      },
      { timeout: 30_000 },
    );
    const stalledKey = { 'idempotency-key': `stall-${api.suffix}` };
    const where = { userId_key: { userId: ana!.id, key: stalledKey['idempotency-key'] } };
    const stalled = callRest(key, 'POST', '/expenses', body('Gas'), stalledKey);
    await waitFor(async () => !!(await db.apiIdempotencyKey.findUnique({ where })));
    const { attemptId } = await db.apiIdempotencyKey.update({
      where,
      data: { createdAt: new Date(Date.now() - 10 * 60_000) },
    });
    const takeover = callRest(key, 'POST', '/expenses', body('Gas'), stalledKey);
    await waitFor(
      async () => (await db.apiIdempotencyKey.findUniqueOrThrow({ where })).attemptId !== attemptId,
    );
    release();
    await lock;
    const results = await Promise.all([stalled, takeover]);
    assert.equal(await count('Gas'), 1, 'never saved twice');
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const winner = results.find((r) => 201 === r.status)!;
    assert.deepEqual(
      (await callRest(key, 'POST', '/expenses', body('Gas'), stalledKey)).body,
      winner.body,
    );

    // Concurrent edits: a rename alongside a money change keeps both; two money changes from the
    // same version: one wins, the other gets a retryable conflict, never a silent overwrite
    for (let round = 0; round < 5; round++) {
      await db.rateLimit.deleteMany({ where: { key: { startsWith: 'api:' } } });
      const created = await callRest(key, 'POST', '/expenses', body(`Edit ${round}`));
      const id = (created.body as { expense: ApiExpense }).expense.id;
      const toAmount = (amount: string) =>
        callRest(key, 'PATCH', `/expenses/${id}`, { amount, split: { type: 'equal' } });
      const [money, rename] = await Promise.all([
        toAmount('20.00'),
        callRest(key, 'PATCH', `/expenses/${id}`, { name: `Renamed ${round}` }),
      ]);
      assert.equal(rename.status, 200);
      let row = await db.expense.findUniqueOrThrow({ where: { id } });
      assert.equal(row.name, `Renamed ${round}`);
      assert.equal(
        row.amount,
        200 === money.status ? 2000 : 1000,
        'the rename never wrote back the old amount',
      );
      if (200 !== money.status) {
        assert.equal((money.body as ApiErrorBody).error.code, 'conflict');
      }

      const both = await Promise.all([toAmount('30.00'), toAmount('40.00')]);
      row = await db.expense.findUniqueOrThrow({ where: { id } });
      const won = both
        .filter((r) => 200 === r.status)
        .map((r) => (r.body as { expense: ApiExpense }).expense.amount.minor);
      assert.ok(won.length >= 1, JSON.stringify(both.map((r) => r.body)));
      both
        .filter((r) => 200 !== r.status)
        .forEach((r) => {
          assert.equal((r.body as ApiErrorBody).error.code, 'conflict');
          assert.equal((r.body as ApiErrorBody).error.retryable, true);
        });
      assert.ok(won.includes(row.amount), 'what is saved is what a successful edit returned');
    }
    await api.assertReconciled([ana!.id, ben!.id]);
  },
);
