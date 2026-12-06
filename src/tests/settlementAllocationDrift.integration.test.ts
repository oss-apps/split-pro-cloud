/**
 * Deleting a personal settlement, or changing its amount, after the group it settled was deleted
 * or one of the pair left it, used to revert the friend balance while the group side it set aside
 * couldn't be put back, so the friend balance (or group balance) no longer matched the expenses.
 * Now it's refused; renaming it still works.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  const [{ db }, { appRouter }, { reconcileBalances }, { UNRESTORABLE_SETTLEMENT_MESSAGE }] =
    await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/scripts/balanceReconcile'),
      import('~/server/api/services/balanceProjection'),
    ]);
  const suffix = `${Date.now()}-${Math.random()}`;
  const createUser = (name: string) =>
    db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } });
  const ana = await createUser('Ana');
  const ben = await createUser('Ben');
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
  const editPayment = (name: string, amount: number) =>
    caller(ben).user.addOrEditExpense({
      expenseId: payment.id,
      name,
      category: 'general',
      amount,
      currency: 'USD',
      splitType: 'SETTLEMENT',
      paidBy: ben.id,
      participants: [
        { userId: ben.id, amount },
        { userId: ana.id, amount: -amount },
      ],
    });
  /** Deleting it and changing its amount are refused and change nothing; a rename works. */
  const assertOnlyRenameWorks = async () => {
    const before = [
      await balance(),
      await db.settlementAllocation.count({ where: { settlementExpenseId: payment.id } }),
    ];
    await assert.rejects(caller(ben).user.deleteExpense({ expenseId: payment.id }), {
      message: UNRESTORABLE_SETTLEMENT_MESSAGE,
    });
    await assert.rejects(editPayment('Settle up', 10), {
      message: UNRESTORABLE_SETTLEMENT_MESSAGE,
    });
    await editPayment('Paid back', 20);
    const saved = await db.expense.findUniqueOrThrow({ where: { id: payment.id } });
    assert.deepEqual([saved.name, saved.amount, saved.deletedAt], ['Paid back', 2000, null]);
    assert.deepEqual(
      [
        await balance(),
        await db.settlementAllocation.count({ where: { settlementExpenseId: payment.id } }),
      ],
      before,
    );
  };
  return { db, ana, ben, caller, group, payment, mismatches, balance, assertOnlyRenameWorks };
};

void test(
  'deleting a settlement after its group was deleted keeps balances consistent',
  { skip: !databaseUrl },
  async () => {
    const { db, ana, caller, group, mismatches, balance, assertOnlyRenameWorks } = await setup();
    try {
      assert.deepEqual(await mismatches(), []);
      await caller(ana).group.delete({ groupId: group.id });
      assert.deepEqual(await mismatches(), [], 'clean after deleting the settled group');

      // Undoing it would bring back "Ben owes Ana 20" for expenses that no longer exist.
      await assertOnlyRenameWorks();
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
    const { db, ben, caller, group, mismatches, assertOnlyRenameWorks } = await setup();
    try {
      // Ben's group balance is 0 (set aside by the payment), so Ben may leave
      await caller(ben).group.leaveGroup({ groupId: group.id });
      assert.deepEqual(await mismatches(), [], 'clean after leaving');

      // Undoing it would bring back "Ben owes 20" overall, but not in the group Ben left.
      await assertOnlyRenameWorks();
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
