/**
 * Reproduces balance drift on current code: deleting or editing a personal settlement after the
 * group it settled was deleted, or after one of the pair left that group. `restoreSettlementAllocations`
 * skips those allocations and then deletes them, while the settlement's Balance rows are still
 * reverted, so the friend balance (or group balance) no longer matches the expenses.
 * Expected to FAIL until fixed.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  const [{ db }, { appRouter }, { reconcileBalances }] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
    import('~/scripts/balanceReconcile'),
  ]);
  const suffix = `${Date.now()}-${Math.random()}`;
  const [ana, ben] = (
    await Promise.all(
      ['Ana', 'Ben'].map((name) =>
        db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } }),
      ),
    )
  ).sort((a, b) => a.id - b.id) as [
    { id: number; name: string | null; email: string | null },
    { id: number; name: string | null; email: string | null },
  ];
  const caller = (user: typeof ana) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
      },
    });
  const group = await db.group.create({
    data: { name: 'Trip', publicId: `trip-${suffix}`, userId: ana.id },
  });
  await db.groupUser.createMany({
    data: [ana, ben].map((p) => ({ groupId: group.id, userId: p.id })),
  });
  // Ana pays 40 for both in the group: Ben owes Ana 20 there and overall
  await caller(ana).group.addOrEditExpense({
    groupId: group.id,
    name: 'Dinner',
    category: 'food',
    amount: 40,
    currency: 'USD',
    splitType: 'EQUAL',
    paidBy: ana.id,
    participants: [
      { userId: ana.id, amount: 20 },
      { userId: ben.id, amount: -20 },
    ],
  });
  // Ben pays Ana back personally: the pair is settled, the group balance is set aside
  const payment = (await caller(ben).user.addOrEditExpense({
    name: 'Settle up',
    category: 'general',
    amount: 20,
    currency: 'USD',
    splitType: 'SETTLEMENT',
    paidBy: ben.id,
    participants: [
      { userId: ben.id, amount: 20 },
      { userId: ana.id, amount: -20 },
    ],
  })) as { id: string };
  assert.ok(
    0 < (await db.settlementAllocation.count({ where: { settlementExpenseId: payment.id } })),
  );

  const ids = new Set([ana.id, ben.id]);
  const mismatches = async () =>
    (await reconcileBalances(db, { limit: null })).mismatches
      .filter((m) => ids.has(m.userId) && ids.has(m.friendId))
      .map((m) => [m.table, m.userId, m.friendId, m.stored, m.expected]);
  const balance = async () =>
    (
      await db.balance.findUnique({
        where: { userId_currency_friendId: { userId: ana.id, currency: 'USD', friendId: ben.id } },
      })
    )?.amount;
  return { db, ana, ben, caller, group, payment, mismatches, balance };
};

void test(
  'deleting a settlement after its group was deleted keeps balances consistent',
  { skip: !databaseUrl },
  async () => {
    const { db, ana, ben, caller, group, payment, mismatches, balance } = await setup();
    try {
      assert.deepEqual(await mismatches(), []);
      await caller(ana).group.delete({ groupId: group.id });
      assert.deepEqual(await mismatches(), [], 'clean after deleting the settled group');

      // Today this succeeds: Ben owes Ana 20 again, for expenses that no longer exist, and the
      // allocation that explained them is gone. Either refusing the delete or keeping balances
      // explainable is fine; what must not happen is an unexplained balance.
      await caller(ben)
        .user.deleteExpense({ expenseId: payment.id })
        .catch(() => undefined);
      assert.deepEqual(
        await mismatches(),
        [],
        `Balance(ana -> ben) is ${await balance()} with no expense or allocation behind it`,
      );
    } finally {
      await db.$disconnect();
    }
  },
);

void test(
  'deleting a settlement after one of the pair left the group keeps balances consistent',
  { skip: !databaseUrl },
  async () => {
    const { db, ben, caller, group, payment, mismatches } = await setup();
    try {
      // Ben's group balance is 0 (set aside by the payment), so Ben may leave
      await caller(ben).group.leaveGroup({ groupId: group.id });
      assert.deepEqual(await mismatches(), [], 'clean after leaving');

      // Today: Balance goes back to "Ben owes 20", but the group balance stays 0 while the
      // group's expenses say Ben owes 20 there.
      await caller(ben)
        .user.deleteExpense({ expenseId: payment.id })
        .catch(() => undefined);
      assert.deepEqual(await mismatches(), []);
    } finally {
      await db.$disconnect();
    }
  },
);

void test(
  'concurrent double deletes and edit + delete races never drift balances',
  { skip: !databaseUrl },
  async () => {
    const { db, ana, ben, caller, mismatches } = await setup();
    try {
      const add = async (amount: number) =>
        (await caller(ana).user.addOrEditExpense({
          name: 'Race',
          category: 'general',
          amount,
          currency: 'EUR',
          splitType: 'EQUAL',
          paidBy: ana.id,
          participants: [
            { userId: ana.id, amount: amount / 2 },
            { userId: ben.id, amount: -amount / 2 },
          ],
        })) as { id: string };
      for (let i = 0; i < 10; i += 1) {
        const a = await add(10 + i);
        // Two people delete the same expense at once
        await Promise.allSettled([
          caller(ana).user.deleteExpense({ expenseId: a.id }),
          caller(ben).user.deleteExpense({ expenseId: a.id }),
          caller(ana).user.deleteExpense({ expenseId: a.id }),
        ]);
        const b = await add(20 + i);
        // One edits while the other deletes
        await Promise.allSettled([
          caller(ana).user.addOrEditExpense({
            expenseId: b.id,
            name: 'Race edited',
            category: 'general',
            amount: 50,
            currency: 'EUR',
            splitType: 'EXACT',
            paidBy: ana.id,
            participants: [
              { userId: ana.id, amount: 10 },
              { userId: ben.id, amount: -40 },
            ],
          }),
          caller(ben).user.deleteExpense({ expenseId: b.id }),
        ]);
      }
      assert.deepEqual(await mismatches(), []);
    } finally {
      await db.$disconnect();
    }
  },
);
