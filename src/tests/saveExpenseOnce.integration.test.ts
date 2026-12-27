/**
 * A new expense saved again with its key (the reply was lost, a double tap, a server that died
 * halfway) is added once: one expense, one move of the balances, one notification, one repeating
 * rule. Without a key, and with another key, saving twice adds two, as always.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setupPublicApi } from './helpers/publicApi';

const waitFor = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 400; i++) {
    if (await check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting');
};

void test(
  'a new expense retried with its key is saved once',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const api = await setupPublicApi();
    const { db, callRest } = api;
    const [{ appRouter }, { KEY_REUSED_MESSAGE, SAVED_THEN_DELETED_MESSAGE }] = await Promise.all([
      import('~/server/api/root'),
      import('~/server/api/services/saveExpenseOnce'),
    ]);
    const [ana, ben] = (await Promise.all(['Ana', 'Ben'].map(api.makeUser))) as [
      Awaited<ReturnType<typeof api.makeUser>>,
      Awaited<ReturnType<typeof api.makeUser>>,
    ];
    await api.befriend(ana.id, ben.id);
    const group = await db.group.create({
      data: {
        name: 'Flat',
        publicId: `once-${api.suffix}`,
        userId: ana.id,
        groupUsers: { create: [{ userId: ana.id }, { userId: ben.id }] },
      },
    });

    // Who notifications are looked up for, without sending any
    let notified = 0;
    db.pushNotification.findMany = (() => {
      notified += 1;
      return Promise.resolve([]);
    }) as unknown as typeof db.pushNotification.findMany;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

    const caller = (user: typeof ana) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        session: {
          expires: new Date(Date.now() + 60_000).toISOString(),
          user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
        },
      });
    const input = (name: string, clientKey?: string) => ({
      name,
      paidBy: ana.id,
      category: 'food',
      amount: 10,
      splitType: 'EQUAL' as const,
      currency: 'USD',
      participants: [
        { userId: ana.id, amount: 5 },
        { userId: ben.id, amount: -5 },
      ],
      expenseDate: new Date('2026-12-01T12:00:00Z'),
      clientKey,
    });
    const newKey = () => crypto.randomUUID();
    const save = (name: string, clientKey?: string, user = ana) =>
      caller(user).group.addOrEditExpense({ ...input(name, clientKey), groupId: group.id });
    const count = (name: string) => db.expense.count({ where: { name, groupId: group.id } });
    const owed = async () =>
      (
        await db.groupBalance.aggregate({
          where: { groupId: group.id, userId: ana.id },
          _sum: { amount: true },
        })
      )._sum.amount ?? 0;
    const storedKey = (clientKey: string, userId = ana.id) => ({
      userId_key: { userId, key: `app ${clientKey}` },
    });
    /** Runs `act`; returns what it added to what Ben owes Ana in the group. */
    const addedBy = async (act: () => Promise<unknown>) => {
      const before = await owed();
      await act();
      return (await owed()) - before;
    };

    await t.test('retried after the reply was lost', async () => {
      const key = newKey();
      notified = 0;
      const repeating = {
        ...input('Rent', key),
        groupId: group.id,
        recurrence: { frequency: 'MONTHLY' as const, timezone: 'UTC' },
      };
      const added = await addedBy(async () => {
        const first = await caller(ana).group.addOrEditExpense(repeating);
        await settle();
        assert.ok(0 < notified);
        notified = 0;
        assert.deepEqual(await caller(ana).group.addOrEditExpense(repeating), first);
        await settle();
      });
      assert.equal(added, 500);
      assert.equal(notified, 0, 'nobody is notified again');
      assert.equal(await count('Rent'), 1);
      assert.equal(await db.recurringExpense.count({ where: { groupId: group.id } }), 1);
    });

    await t.test('a settle-up with a friend', async () => {
      const payment = {
        ...input('Settle up', newKey()),
        splitType: 'SETTLEMENT' as const,
        amount: 5,
        expenseDate: undefined,
      };
      const first = await caller(ana).user.addOrEditExpense(payment);
      assert.equal((await caller(ana).user.addOrEditExpense(payment))?.id, first?.id);
      const where = { addedBy: ana.id, splitType: 'SETTLEMENT' as const };
      assert.equal(await db.expense.count({ where }), 1);
    });

    await t.test('sent several times at once', async () => {
      const key = newKey();
      const added = await addedBy(async () => {
        const saved = await Promise.all(Array.from({ length: 4 }, () => save('Taxi', key)));
        assert.equal(new Set(saved.map((expense) => expense?.id)).size, 1);
      });
      assert.equal(added, 500);
      assert.equal(await count('Taxi'), 1);
    });

    await t.test('two identical expenses, and older apps without a key', async () => {
      const keys = await db.apiIdempotencyKey.count({ where: { userId: ana.id } });
      const added = await addedBy(async () => {
        await save('Coffee');
        await save('Coffee');
        assert.equal(await db.apiIdempotencyKey.count({ where: { userId: ana.id } }), keys);
        await save('Coffee', newKey());
        await save('Coffee', newKey());
      });
      assert.equal(added, 2_000);
      assert.equal(await count('Coffee'), 4);
    });

    await t.test("a refused save doesn't use up the key", async () => {
      const key = newKey();
      await db.group.update({ where: { id: group.id }, data: { archivedAt: new Date() } });
      await assert.rejects(save('Gas', key), /archived/i);
      await db.group.update({ where: { id: group.id }, data: { archivedAt: null } });
      assert.equal(await addedBy(() => save('Gas', key)), 500);
      assert.equal(await count('Gas'), 1);
    });

    await t.test('the first try stalls, or its server died: the retry saves it', async () => {
      const key = newKey();
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const lock = db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${group.id} FOR UPDATE`;
          await released;
        },
        { timeout: 30_000 },
      );
      const added = await addedBy(async () => {
        const stalled = save('Water', key);
        await waitFor(
          async () => !!(await db.apiIdempotencyKey.findUnique({ where: storedKey(key) })),
        );
        const { attemptId } = await db.apiIdempotencyKey.update({
          where: storedKey(key),
          data: { createdAt: new Date(Date.now() - 6_000) },
        });
        const retry = save('Water', key);
        await waitFor(
          async () =>
            attemptId !==
            (await db.apiIdempotencyKey.findUniqueOrThrow({ where: storedKey(key) })).attemptId,
        );
        release();
        await lock;
        const saved = await Promise.all([stalled, retry]);
        assert.equal(saved[0]?.id, saved[1]?.id, 'both end up with the same saved expense');
      });
      assert.equal(added, 500);
      assert.equal(await count('Water'), 1);
    });

    await t.test('the key belongs to one person, one expense and one day', async () => {
      const key = newKey();
      const added = await addedBy(async () => {
        await save('Wifi', key);
        await save('Wifi', key, ben);
        await assert.rejects(
          caller(ana).group.addOrEditExpense({
            ...input('Wifi', key),
            groupId: group.id,
            expenseDate: new Date('2026-12-02T12:00:00Z'),
          }),
          new RegExp(KEY_REUSED_MESSAGE),
        );
        await db.apiIdempotencyKey.update({
          where: storedKey(key),
          data: { expiresAt: new Date(Date.now() - 1_000) },
        });
        await save('Wifi', key);
      });
      assert.equal(added, 1_500);
      assert.equal(await count('Wifi'), 3);
    });

    await t.test('saved, then deleted: a retry says so', async () => {
      const key = newKey();
      const saved = await save('Oops', key);
      await caller(ana).user.deleteExpense({ expenseId: saved.id });
      await assert.rejects(save('Oops', key), new RegExp(SAVED_THEN_DELETED_MESSAGE));
      assert.equal(await count('Oops'), 1);
    });

    await t.test("the public API's keys are separate", async () => {
      const key = newKey();
      const { key: apiKey } = await api.makeKey(ana.id);
      await save('Both', key);
      const response = await callRest(
        apiKey,
        'POST',
        '/expenses',
        {
          name: 'Both',
          amount: '10.00',
          currency: 'USD',
          group_id: group.id,
          split: { type: 'equal' },
        },
        { 'idempotency-key': key },
      );
      assert.equal(response.status, 201);
      assert.equal(await count('Both'), 2);
    });

    await api.assertReconciled([ana.id, ben.id]);
  },
);
