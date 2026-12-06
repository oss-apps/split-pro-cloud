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
  'reconciliation pair detail: capped lists, totals over every row, same expected as the summary',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    process.env.ADMIN_API_TOKEN = TOKEN;

    const [{ db }, { appRouter }, { pairDetail }, { reconcileBalances }, { drilldownReconcile }] =
      await Promise.all([
        import('~/server/db'),
        import('~/server/api/root'),
        import('~/scripts/balanceReconcilePair'),
        import('~/scripts/balanceReconcile'),
        import('~/scripts/balanceReconcileDrilldown'),
      ]);
    const { default: route } = await import('~/pages/api/admin/reconcile');

    const log = console.log;
    const warn = console.warn;
    console.log = () => undefined;
    console.warn = () => undefined;
    const suffix = `${Date.now()}-${Math.random()}`;
    const people = (
      await Promise.all(
        ['Ana', 'Ben', 'Cy'].map((name) =>
          db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } }),
        ),
      )
    ).sort((a, b) => a.id - b.id);
    const [ana, ben, cy] = [people[0]!, people[1]!, people[2]!];
    const caller = (user: typeof ana) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        session: {
          expires: new Date(Date.now() + 60_000).toISOString(),
          user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
        },
      });
    const pair = { userId: ana.id, friendId: ben.id, currency: 'PHP' };

    try {
      const makeGroup = async (name: string) => {
        const group = await db.group.create({
          data: { name, publicId: `${name}-${suffix}`, userId: ana.id },
        });
        await db.groupUser.createMany({
          data: [ana, ben, cy].map((p) => ({ groupId: group.id, userId: p.id })),
        });
        return group;
      };
      const trip = await makeGroup('Trip');
      const camp = await makeGroup('Camp');

      // Group expenses paid by Ana: Ben owes 10 in each group
      const dinner = (await caller(ana).group.addOrEditExpense({
        groupId: trip.id,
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
      await caller(ana).group.addOrEditExpense({
        groupId: camp.id,
        name: 'Tent',
        category: 'general',
        amount: 20,
        currency: 'PHP',
        splitType: 'EQUAL',
        paidBy: ana.id,
        participants: [
          { userId: ana.id, amount: 10 },
          { userId: ben.id, amount: -10 },
        ],
      });
      // Ben settles everything with Ana: both group balances are allocated to the payment
      const settlement = (await caller(ben).user.addOrEditExpense({
        name: 'Settle up',
        category: 'general',
        amount: 20,
        currency: 'PHP',
        splitType: 'SETTLEMENT',
        paidBy: ben.id,
        participants: [
          { userId: ben.id, amount: 20 },
          { userId: ana.id, amount: -20 },
        ],
      })) as { id: string };
      // Camp is deleted: its expense goes, its allocation stays in the expected Balance
      // Groups are archived now; ones deleted before that are still in the data
      await db.group.delete({ where: { id: camp.id } });

      // A personal expense paid by Ben, then deleted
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
      // Paid by Cy: listed, moves nothing between Ana and Ben
      const ferry = (await caller(cy).group.addOrEditExpense({
        groupId: trip.id,
        name: 'Ferry',
        category: 'travel',
        amount: 30,
        currency: 'PHP',
        splitType: 'EQUAL',
        paidBy: cy.id,
        participants: [
          { userId: cy.id, amount: 20 },
          { userId: ana.id, amount: -10 },
          { userId: ben.id, amount: -10 },
        ],
      })) as { id: string };
      // Legacy shape: paid by Ana, who has no participant row. Still moves Ana -> Ben by 100
      const legacy = await db.expense.create({
        data: {
          paidBy: ana.id,
          addedBy: ana.id,
          name: 'Legacy',
          category: 'general',
          amount: 100,
          currency: 'PHP',
          splitType: 'EXACT',
          createdAt: new Date(Date.now() + 60_000),
          expenseParticipants: {
            create: [
              { userId: ben.id, amount: -100 },
              { userId: cy.id, amount: 100 },
            ],
          },
        },
      });
      // Off by 7 in Balance, so the pair is a finding of the summary and the drilldown
      await db.balance.update({
        where: { userId_currency_friendId: { userId: ana.id, currency: 'PHP', friendId: ben.id } },
        data: { amount: { increment: 7 } },
      });
      await db.balance.update({
        where: { userId_currency_friendId: { userId: ben.id, currency: 'PHP', friendId: ana.id } },
        data: { amount: { decrement: 7 } },
      });

      const report = await reconcileBalances(db, { limit: null });
      const summary = report.mismatches.find(
        (m) =>
          'Balance' === m.table &&
          'PHP' === m.currency &&
          m.userId === ana.id &&
          m.friendId === ben.id,
      );
      assert.ok(summary, 'the pair is a summary finding');
      const drilldown = (await drilldownReconcile(db, { kind: 'balance', limit: 1_000 })).rows.find(
        (r) => 'PHP' === r.currency && r.userId === ana.id && r.friendId === ben.id,
      );
      assert.ok(drilldown, 'the pair is a drilldown finding');

      const detail = await pairDetail(db, { pair });
      // dinner +1000, settlement -2000, ferry 0, legacy +100, Camp's allocation +1000
      assert.deepEqual(detail.expected, {
        total: 100,
        fromLiveExpenses: -900,
        fromDeletedGroupAllocations: 1000,
      });
      assert.equal(detail.expected.total, summary.expected);
      assert.equal(detail.expected.total, Number(drilldown.expected));
      // The legacy row was written without touching Balance: stored is only the 7
      assert.equal(summary.stored, 7);
      assert.deepEqual(
        detail.expenses.rows.map((e) => [e.id, e.live, e.pairEffect]),
        [
          [dinner.id, true, 1000],
          [settlement.id, true, -2000],
          [taxi.id, false, -400],
          [ferry.id, true, 0],
          [legacy.id, true, 100],
        ],
      );
      assert.equal(detail.expenses.rows[4]!.userAmount, null);
      assert.deepEqual([detail.expenses.total, detail.expenses.truncated], [5, false]);
      assert.deepEqual(
        detail.balances.map((b) => [b.userId, b.friendId, b.amount]),
        [
          [ana.id, ben.id, 7],
          [ben.id, ana.id, -7],
        ],
      );
      assert.equal(detail.settlementAllocations.total, 4);
      assert.deepEqual(
        detail.settlementAllocations.rows
          .filter((a) => a.userId === ana.id)
          .map((a) => [a.settlementExpenseId, a.groupId, a.groupDeleted, a.amount])
          .sort((a, b) => Number(a[1]) - Number(b[1])),
        [
          [settlement.id, trip.id, false, 1000],
          [settlement.id, camp.id, true, 1000],
        ],
      );
      assert.deepEqual(
        detail.groupBalances.rows.map((g) => [g.groupId, g.userId, g.friendId, g.amount]),
        [
          [trip.id, ana.id, ben.id, 0],
          [trip.id, ben.id, ana.id, 0],
        ],
      );

      // Capped lists: the totals and the expected balance still cover every row
      const capped = await pairDetail(db, { pair, limit: 1 });
      assert.deepEqual(capped.expected, detail.expected);
      assert.deepEqual(
        [capped.expenses.rows.length, capped.expenses.total, capped.expenses.truncated],
        [1, 5, true],
      );
      assert.deepEqual(
        [
          capped.settlementAllocations.rows.length,
          capped.settlementAllocations.total,
          capped.settlementAllocations.truncated,
        ],
        [1, 4, true],
      );
      assert.deepEqual(
        [
          capped.groupBalances.rows.length,
          capped.groupBalances.total,
          capped.groupBalances.truncated,
        ],
        [1, 2, true],
      );
      await assert.rejects(pairDetail(db, { pair, limit: 1_001 }), /Invalid limit/);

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
      const body = served.body as {
        pair: unknown;
        limit: number;
        expected: { total: number };
        expenses: { total: number };
      };
      assert.deepEqual(body.pair, pair);
      assert.equal(body.limit, 1_000);
      assert.equal(body.expected.total, summary.expected);
      assert.equal(body.expenses.total, 5);
      const text = JSON.stringify(body);
      assert.ok(!text.includes('@example.com') && !text.includes('Ana') && !text.includes('Trip'));
      assert.ok(!text.includes('Dinner') && !text.includes('Legacy'));
    } finally {
      console.log = log;
      console.warn = warn;
      await db.$disconnect();
    }
  },
);
