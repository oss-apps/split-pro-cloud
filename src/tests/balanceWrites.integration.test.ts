/**
 * An expense writes all its balance rows in one statement per table: every pair on both sides,
 * zero shares included, with UTC timestamps, and nothing is lost when people save at the same time.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SplitType } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import { setupPublicApi } from './helpers/publicApi';

void test('balance rows of an expense', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const { db, suffix, makeUser, assertReconciled } = await setupPublicApi();
  const { createGroupExpense, insertExpense } = await import('~/server/api/services/splitService');
  const users = await Promise.all(['Ana', 'Ben', 'Cleo', 'Dan', 'Eve'].map(makeUser));
  const ids = users.map((user) => user.id).sort((a, b) => a - b);
  const [ana, ben, cleo] = ids as [number, number, number];
  const group = await db.group.create({
    data: {
      name: 'Trip',
      publicId: `trip-${suffix}`,
      userId: ana,
      groupUsers: { create: ids.map((userId) => ({ userId })) },
    },
  });

  try {
    await t.test('writes every pair once per side, in UTC', async () => {
      const input = {
        paidBy: ana,
        name: 'Taxi',
        category: 'travel',
        amount: 10,
        splitType: SplitType.EXACT,
        currency: 'EUR',
        participants: [
          { userId: ana, amount: 10 },
          { userId: ben, amount: -10 },
          { userId: cleo, amount: 0 },
        ],
        currentUserId: ana,
        expenseDate: new Date(),
      };
      const before = new Date();
      await db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'Asia/Kolkata'`;
        await insertExpense(tx, group.id, input);
        await insertExpense(tx, group.id, input);
      });
      const after = new Date();

      const where = { currency: 'EUR', userId: { in: ids } };
      const [balances, groupBalances] = await Promise.all([
        db.balance.findMany({ where, orderBy: [{ userId: 'asc' }, { friendId: 'asc' }] }),
        db.groupBalance.findMany({ where, orderBy: [{ userId: 'asc' }, { firendId: 'asc' }] }),
      ]);
      // Cleo's share is zero, but the rows are still there: that is what makes them friends.
      const expected = [
        [ana, ben, 2000],
        [ana, cleo, 0],
        [ben, ana, -2000],
        [cleo, ana, 0],
      ];
      assert.deepEqual(
        balances.map((row) => [row.userId, row.friendId, row.amount]),
        expected,
      );
      assert.deepEqual(
        groupBalances.map((row) => [row.userId, row.firendId, row.amount]),
        expected,
      );
      [
        ...balances.flatMap((row) => [row.createdAt, row.updatedAt]),
        ...groupBalances.map((row) => row.updatedAt),
      ].forEach((date) => assert.ok(before <= date && date <= after, date.toISOString()));
    });

    await t.test('loses nothing when people save at the same time', async () => {
      const results = await Promise.allSettled(
        [...ids, ...ids].map((paidBy) =>
          createGroupExpense(
            group.id,
            paidBy,
            'Snacks',
            'food',
            5,
            SplitType.EQUAL,
            'USD',
            ids.map((userId) => ({ userId, amount: userId === paidBy ? 4 : -1 })),
            paidBy,
            new Date(),
          ),
        ),
      );
      // Conflicts are retried; one that runs out of attempts says so and saves nothing.
      const failed = results.flatMap((r) => ('rejected' === r.status ? [r.reason as unknown] : []));
      failed.forEach((error) =>
        assert.ok(error instanceof TRPCError && 'CONFLICT' === error.code, String(error)),
      );
      assert.ok(failed.length < results.length);
      assert.equal(
        await db.expense.count({ where: { groupId: group.id, currency: 'USD' } }),
        results.length - failed.length,
      );
      await assertReconciled(ids);
    });
  } finally {
    await db.group.delete({ where: { id: group.id } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
