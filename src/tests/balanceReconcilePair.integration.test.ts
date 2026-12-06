/**
 * The pair detail of the reconciliation (src/scripts/balanceReconcilePair.ts): every expense of one
 * Balance pair, live and deleted, with both participant rows, the pair's GroupBalance and Balance
 * rows, served by GET /api/admin/reconcile?pair=<userId>,<friendId>,<currency>.
 * The test database is shared with other tests, so checks are limited to this test's own ids.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePair } from '~/scripts/balanceReconcilePair';

const databaseUrl = process.env.TEST_DATABASE_URL;
const TOKEN = 'p'.repeat(40);

type Sent = { status: number; body: unknown };

const call = async (
  route: (req: never, res: never) => Promise<unknown>,
  query: Record<string, string>,
  { authorization = `Bearer ${TOKEN}` } = {},
) => {
  const sent: Sent = { status: 0, body: undefined };
  const req = { method: 'GET', query, headers: { authorization } };
  const res = {
    setHeader: () => undefined,
    status: (status: number) => {
      sent.status = status;
      return res;
    },
    json: (value: unknown) => {
      sent.body = value;
      return res;
    },
  };
  await route(req as never, res as never);
  return sent;
};

void test('parsePair: two distinct positive ids and a currency', () => {
  assert.deepEqual(parsePair('24962,24963,PHP'), {
    userId: 24962,
    friendId: 24963,
    currency: 'PHP',
  });
  assert.deepEqual(parsePair(' 1 , 2 , usd '), { userId: 1, friendId: 2, currency: 'USD' });
  ['1,1,USD', '0,2,USD', '-1,2,USD', '1,2', '1,2,USD,4', 'a,2,USD', '1,2,U$D', '1.5,2,USD'].forEach(
    (raw) => assert.equal(parsePair(raw), null, raw),
  );
});

void test(
  'reconciliation pair detail: expenses, allocations and balances of one pair',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    process.env.ADMIN_API_TOKEN = TOKEN;

    const [{ db }, { appRouter }, { pairDetail }, { default: route }] = await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/scripts/balanceReconcilePair'),
      import('~/pages/api/admin/reconcile'),
    ]);

    const log = console.log;
    console.log = () => undefined;
    const suffix = `${Date.now()}-${Math.random()}`;
    const [ana, ben, cy] = await Promise.all(
      ['Ana', 'Ben', 'Cy'].map((name) =>
        db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } }),
      ),
    );
    assert.ok(ana && ben && cy);
    const caller = (user: typeof ana) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        session: {
          expires: new Date(Date.now() + 60_000).toISOString(),
          user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
        },
      });

    try {
      const group = await db.group.create({
        data: { name: 'Trip', publicId: `trip-${suffix}`, userId: ana.id },
      });
      await db.groupUser.createMany({
        data: [ana, ben, cy].map((p) => ({ groupId: group.id, userId: p.id })),
      });
      // Group expense paid by Ana, Ben owes 10
      const dinner = (await caller(ana).group.addOrEditExpense({
        groupId: group.id,
        name: 'Dinner',
        category: 'food',
        amount: 30,
        currency: 'PHP',
        splitType: 'EQUAL',
        paidBy: ana.id,
        participants: [
          { userId: ana.id, amount: 20 },
          { userId: ben.id, amount: -10 },
          { userId: cy.id, amount: -10 },
        ],
      })) as { id: string };
      // Personal expense paid by Ben, Ana owes 4, then deleted
      const taxi = (await caller(ben).user.addOrEditExpense({
        name: 'Taxi',
        category: 'travel',
        amount: 8,
        currency: 'PHP',
        splitType: 'EQUAL',
        paidBy: ben.id,
        participants: [
          { userId: ben.id, amount: 4 },
          { userId: ana.id, amount: -4 },
        ],
      })) as { id: string };
      await caller(ben).user.deleteExpense({ expenseId: taxi.id });
      // Ben settles up with Ana: the group balance is allocated to the settlement
      const settlement = (await caller(ben).user.addOrEditExpense({
        name: 'Settle up',
        category: 'general',
        amount: 10,
        currency: 'PHP',
        splitType: 'SETTLEMENT',
        paidBy: ben.id,
        participants: [
          { userId: ben.id, amount: 10 },
          { userId: ana.id, amount: -10 },
        ],
      })) as { id: string };

      const detail = await pairDetail(db, {
        pair: { userId: ana.id, friendId: ben.id, currency: 'PHP' },
      });
      assert.deepEqual(
        detail.expenses.map((e) => [
          e.id,
          e.splitType,
          e.groupId,
          null !== e.deletedAt,
          e.userAmount,
          e.friendAmount,
          e.pairEffect,
        ]),
        [
          [dinner.id, 'EQUAL', group.id, false, 2000, -1000, 1000],
          [taxi.id, 'EQUAL', null, true, -400, 400, -400],
          [settlement.id, 'SETTLEMENT', null, false, -1000, 1000, -1000],
        ],
      );
      assert.equal(detail.expectedFromLiveExpenses, 0);
      assert.equal(detail.expectedFromDeletedGroupAllocations, 0);
      assert.deepEqual(
        detail.balances.map((b) => [b.userId, b.friendId, b.amount]),
        [
          [ana.id, ben.id, 0],
          [ben.id, ana.id, 0],
        ],
      );
      assert.ok(detail.balances.every((b) => b.updatedAt instanceof Date));
      assert.deepEqual(
        detail.settlementAllocations
          .map((a) => [a.settlementExpenseId, a.groupId, a.userId, a.friendId, a.amount])
          .sort((a, b) => Number(a[2]) - Number(b[2])),
        [
          [settlement.id, group.id, ana.id, ben.id, 1000],
          [settlement.id, group.id, ben.id, ana.id, -1000],
        ].sort((a, b) => Number(a[2]) - Number(b[2])),
      );
      assert.deepEqual(
        detail.groupBalances.map((g) => [g.groupId, g.userId, g.friendId, g.amount, g.userInGroup]),
        [
          [group.id, ana.id, ben.id, 0, true],
          [group.id, ben.id, ana.id, 0, true],
        ],
      );
      // Cy is not part of the pair
      assert.ok(!JSON.stringify(detail.groupBalances).includes(`"friendId":${cy.id}`));

      // The endpoint: admin only, validated, ids, cents and timestamps only
      const unauthorised = await call(
        route,
        { pair: `${ana.id},${ben.id},PHP` },
        { authorization: 'Bearer wrong' },
      );
      assert.equal(unauthorised.status, 401);
      assert.equal((await call(route, { pair: `${ana.id},${ana.id},PHP` })).status, 400);
      assert.equal(
        (await call(route, { pair: `${ana.id},${ben.id},PHP`, kind: 'balance' })).status,
        400,
      );
      const served = await call(route, { pair: `${ana.id},${ben.id},php` });
      assert.equal(served.status, 200);
      const body = served.body as { pair: unknown; expenses: unknown[]; durationMs: number };
      assert.deepEqual(body.pair, { userId: ana.id, friendId: ben.id, currency: 'PHP' });
      assert.equal(body.expenses.length, 3);
      const text = JSON.stringify(body);
      assert.ok(!text.includes('@example.com') && !text.includes('Ana') && !text.includes('Trip'));
      assert.ok(!text.includes('Dinner') && !text.includes('Taxi'));
    } finally {
      console.log = log;
      await db.$disconnect();
    }
  },
);
