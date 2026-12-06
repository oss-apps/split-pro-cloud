/**
 * The reconciliation drilldown (src/scripts/balanceReconcileDrilldown.ts): each kind of finding,
 * built the way the code before #2 left it, is listed with the facts that explain it, and the
 * admin endpoint serves it with `kind`, `limit` and `offset`.
 * The test database is shared with other tests, so checks are limited to this test's own ids.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;
const TOKEN = 'd'.repeat(40);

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

void test(
  'reconciliation drilldown: legacy findings are explained, paged and counted',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    process.env.ADMIN_API_TOKEN = TOKEN;

    const [{ db }, { appRouter }, { drilldownReconcile }, { default: route }] = await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/scripts/balanceReconcileDrilldown'),
      import('~/pages/api/admin/reconcile'),
    ]);

    const log = console.log;
    console.log = () => undefined;
    const suffix = `${Date.now()}-${Math.random()}`;
    const people = await Promise.all(
      ['Ana', 'Ben', 'Cy', 'Dee', 'Eve'].map((name) =>
        db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } }),
      ),
    );
    type Person = (typeof people)[number];
    const [ana, ben, cy, dee, eve] = people.sort((a, b) => a.id - b.id) as [
      Person,
      Person,
      Person,
      Person,
      Person,
    ];
    const ids = new Set(people.map((p) => p.id));
    const mine = (row: Record<string, unknown>) =>
      ids.has(row.userId as number) || ids.has(row.friendId as number);
    const caller = (user: Person) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        session: {
          expires: new Date(Date.now() + 60_000).toISOString(),
          user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
        },
      });
    const all = async (kind: Parameters<typeof drilldownReconcile>[1]['kind']) => {
      const result = await drilldownReconcile(db, { kind, limit: 1_000 });
      assert.ok(result.total <= 1_000, 'the test database holds more rows than one page');
      return result;
    };

    // A group with everyone and no expenses, so personal expenses are between people who know
    // each other
    const friends = await db.group.create({
      data: { name: 'Friends', publicId: `friends-${suffix}`, userId: ana.id },
    });
    await db.groupUser.createMany({
      data: people.map((p) => ({ groupId: friends.id, userId: p.id })),
    });

    try {
      // ---- A group balance cleared by the old "friend balance at 0" rule ----
      const group = await db.group.create({
        data: { name: 'Trip', publicId: `trip-${suffix}`, userId: ana.id },
      });
      await db.groupUser.createMany({
        data: [ana, ben].map((p) => ({ groupId: group.id, userId: p.id })),
      });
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
      await db.groupBalance.updateMany({
        where: { groupId: group.id, currency: 'USD' },
        data: { amount: 0 },
      });

      const groupResult = await all('groupBalance');
      const groupRows = groupResult.rows.filter((r) => mine(r) && 'USD' === r.currency);
      assert.deepEqual(
        groupRows.map((r) => [r.groupId, r.userId, r.friendId, r.stored, r.expected, r.cause]),
        [
          [group.id, ana.id, ben.id, 0, 2000, 'resetToZero'],
          [group.id, ben.id, ana.id, 0, -2000, 'resetToZero'],
        ],
      );
      assert.equal(groupRows[0]!.bothMembers, true);
      assert.equal(groupRows[0]!.storedZero, true);
      assert.equal(groupRows[0]!.friendBalanceZero, false);
      assert.match(String(groupRows[0]!.resetMonth), /^\d{4}-\d{2}$/);
      // Counts per fact cover every row, including this test's two
      const causes = groupResult.breakdown!.cause!;
      assert.equal(
        causes.reduce((sum, e) => sum + e.count, 0),
        groupResult.total,
      );
      assert.ok(causes.some((e) => 'resetToZero' === e.value && e.count >= 2 && e.cents! >= 4000));

      // ---- Each direction of a group pair is judged on its own delta ----
      // Ana -> Ben was reset, Ben -> Ana is 100 off: only Ana's side is a reset.
      await caller(ana).group.addOrEditExpense({
        groupId: group.id,
        name: 'Ferry',
        category: 'travel',
        amount: 40,
        currency: 'CAD',
        splitType: 'EQUAL',
        paidBy: ana.id,
        participants: [
          { userId: ana.id, amount: 20 },
          { userId: ben.id, amount: -20 },
        ],
      });
      const cadRow = (userId: number, friendId: number) => ({
        groupId_currency_firendId_userId: {
          groupId: group.id,
          currency: 'CAD',
          userId,
          firendId: friendId,
        },
      });
      await db.groupBalance.update({ where: cadRow(ana.id, ben.id), data: { amount: 0 } });
      await db.groupBalance.update({ where: cadRow(ben.id, ana.id), data: { amount: -1900 } });
      const cadRows = (await all('groupBalance')).rows.filter(
        (r) => mine(r) && 'CAD' === r.currency,
      );
      assert.deepEqual(
        cadRows.map((r) => [r.userId, r.stored, r.expected, r.cause, r.resetMonth === null]),
        [
          [ana.id, 0, 2000, 'resetToZero', false],
          [ben.id, -1900, -2000, 'other', true],
        ],
      );

      // ---- A deleted expense reverted twice (no guard before #2) ----
      const taxi = (await caller(cy).user.addOrEditExpense({
        name: 'Taxi',
        category: 'travel',
        amount: 10,
        currency: 'EUR',
        splitType: 'EQUAL',
        paidBy: cy.id,
        participants: [
          { userId: cy.id, amount: 5 },
          { userId: dee.id, amount: -5 },
        ],
      })) as { id: string };
      await caller(cy).user.addOrEditExpense({
        name: 'Lunch',
        category: 'food',
        amount: 30,
        currency: 'EUR',
        splitType: 'EQUAL',
        paidBy: cy.id,
        participants: [
          { userId: cy.id, amount: 15 },
          { userId: dee.id, amount: -15 },
        ],
      });
      await caller(cy).user.deleteExpense({ expenseId: taxi.id });
      // The second revert the old delete did
      await db.balance.update({
        where: { userId_currency_friendId: { userId: cy.id, currency: 'EUR', friendId: dee.id } },
        data: { amount: { decrement: 500 } },
      });
      await db.balance.update({
        where: { userId_currency_friendId: { userId: dee.id, currency: 'EUR', friendId: cy.id } },
        data: { amount: { increment: 500 } },
      });

      // ---- A Splitwise opening balance, with no expense behind it ----
      await db.balance.createMany({
        data: [
          { userId: ana.id, friendId: eve.id, currency: 'GBP', amount: 1234 },
          { userId: eve.id, friendId: ana.id, currency: 'GBP', amount: -1234 },
        ].map((row) => ({ ...row, importedFromSplitwise: true })),
      });

      const balanceRows = (await all('balance')).rows.filter(mine);
      const byPair = (u: Person, f: Person) =>
        balanceRows.find((r) => r.userId === u.id && r.friendId === f.id);
      assert.deepEqual(
        [byPair(cy, dee)?.stored, byPair(cy, dee)?.expected, byPair(cy, dee)?.cause],
        [1000, 1500, 'deletedExpenseRevertedTwice'],
      );
      assert.equal(byPair(dee, cy)?.cause, 'deletedExpenseRevertedTwice');
      assert.equal(byPair(cy, dee)?.hasDeletedExpenses, true);
      assert.deepEqual(
        [byPair(ana, eve)?.stored, byPair(ana, eve)?.expected, byPair(ana, eve)?.cause],
        [1234, 0, 'importedFromSplitwise'],
      );
      assert.equal(byPair(ana, eve)?.imported, true);
      // The group dinner itself is consistent at the friend level
      assert.equal(byPair(ana, ben), undefined);

      // ---- Astra's case: each direction of a friend pair is judged on its own delta ----
      // Ana pays 20 for Dee (Balance(ana -> dee) = 1000), then Ana's side gets 1000 more and Dee's
      // side 100 more. Ana's side is the expense applied twice; Dee's 100 is not that expense.
      await caller(ana).user.addOrEditExpense({
        name: 'Tickets',
        category: 'general',
        amount: 20,
        currency: 'CHF',
        splitType: 'EXACT',
        paidBy: ana.id,
        participants: [
          { userId: ana.id, amount: 10 },
          { userId: dee.id, amount: -10 },
        ],
      });
      await db.balance.update({
        where: { userId_currency_friendId: { userId: ana.id, currency: 'CHF', friendId: dee.id } },
        data: { amount: { increment: 1000 } },
      });
      await db.balance.update({
        where: { userId_currency_friendId: { userId: dee.id, currency: 'CHF', friendId: ana.id } },
        data: { amount: { increment: 100 } },
      });
      const chf = (await all('balance')).rows.filter((r) => mine(r) && 'CHF' === r.currency);
      assert.deepEqual(
        chf.map((r) => [r.userId, r.diff, r.cause, r.diffIsLiveExpense]),
        [
          [ana.id, 1000, 'liveExpenseAppliedTwice', true],
          [dee.id, 100, 'other', false],
        ],
      );
      await db.balance.update({
        where: { userId_currency_friendId: { userId: ana.id, currency: 'CHF', friendId: dee.id } },
        data: { amount: { decrement: 1000 } },
      });
      await db.balance.update({
        where: { userId_currency_friendId: { userId: dee.id, currency: 'CHF', friendId: ana.id } },
        data: { amount: { decrement: 100 } },
      });

      // ---- A group deleted before #2, unsettled: its expenses went, the friend balance stayed ----
      const old = await db.group.create({
        data: { name: 'Old', publicId: `old-${suffix}`, userId: cy.id },
      });
      await db.groupUser.createMany({
        data: [cy, eve].map((p) => ({ groupId: old.id, userId: p.id })),
      });
      await caller(cy).group.addOrEditExpense({
        groupId: old.id,
        name: 'Hut',
        category: 'general',
        amount: 60,
        currency: 'JPY',
        splitType: 'EQUAL',
        paidBy: cy.id,
        participants: [
          { userId: cy.id, amount: 30 },
          { userId: eve.id, amount: -30 },
        ],
      });
      // The 2024 delete: no balance check
      await db.group.delete({ where: { id: old.id } });
      const jpy = (await all('balance')).rows.filter((r) => mine(r) && 'JPY' === r.currency);
      assert.deepEqual(
        jpy.map((r) => [r.userId, r.stored, r.expected, r.cause]),
        [
          [cy.id, 3000, 0, 'noExpensesBetweenPair'],
          [eve.id, -3000, 0, 'noExpensesBetweenPair'],
        ],
      );

      // ---- Expenses whose rows do not add up to zero ----
      const rounded = (await caller(ben).user.addOrEditExpense({
        name: 'Thirds',
        category: 'general',
        amount: 30,
        currency: 'USD',
        splitType: 'EQUAL',
        paidBy: ben.id,
        participants: [
          { userId: ben.id, amount: 15 },
          { userId: cy.id, amount: -15 },
        ],
      })) as { id: string };
      // Rounded per row, as the old client and server did
      await db.expenseParticipant.update({
        where: { expenseId_userId: { expenseId: rounded.id, userId: ben.id } },
        data: { amount: { increment: 1 } },
      });
      const noPayer = (await caller(ben).user.addOrEditExpense({
        name: 'For Dee',
        category: 'general',
        amount: 20,
        currency: 'USD',
        splitType: 'EXACT',
        paidBy: ben.id,
        participants: [
          { userId: ben.id, amount: 20 },
          { userId: dee.id, amount: -20 },
        ],
      })) as { id: string };
      await db.expenseParticipant.delete({
        where: { expenseId_userId: { expenseId: noPayer.id, userId: ben.id } },
      });

      const expenses = await all('expenseNotAddingUpToZero');
      const expenseRow = (id: string) => expenses.rows.find((r) => r.expenseId === id);
      assert.deepEqual(
        [
          expenseRow(rounded.id)?.cause,
          expenseRow(rounded.id)?.net,
          expenseRow(rounded.id)?.netBucket,
        ],
        ['roundingResidue', 1, '1'],
      );
      assert.deepEqual(
        [expenseRow(noPayer.id)?.cause, expenseRow(noPayer.id)?.payerAmount],
        ['payerRowMissing', null],
      );
      assert.equal(expenseRow(rounded.id)?.splitType, 'EQUAL');
      assert.equal(expenseRow(rounded.id)?.inGroup, false);
      assert.equal(expenseRow(rounded.id)?.beforeCutoff, false);

      // ---- Paging: pages are disjoint, in order, and add up to the total ----
      const first = await drilldownReconcile(db, { kind: 'expenseNotAddingUpToZero', limit: 1 });
      const second = await drilldownReconcile(db, {
        kind: 'expenseNotAddingUpToZero',
        limit: 1,
        offset: 1,
      });
      assert.equal(first.rows.length, 1);
      assert.equal(first.total, expenses.total);
      assert.ok(String(first.rows[0]!.expenseId) < String(second.rows[0]!.expenseId));
      await assert.rejects(
        drilldownReconcile(db, { kind: 'balance', limit: 1_001 }),
        /Invalid limit/,
      );
      // Later pages can skip the counts per fact; the rows are the same
      const lean = await drilldownReconcile(db, {
        kind: 'expenseNotAddingUpToZero',
        limit: 1_000,
        breakdown: false,
      });
      assert.equal(lean.breakdown, null);
      assert.deepEqual(lean.rows, expenses.rows);

      // ---- One side of a friend balance moved alone ----
      await db.balance.update({
        where: { userId_currency_friendId: { userId: cy.id, currency: 'EUR', friendId: dee.id } },
        data: { amount: { increment: 3 } },
      });
      const unmirrored = (await all('unmirroredBalance')).rows.filter(mine);
      assert.deepEqual(unmirrored.map((r) => [r.userId, r.friendId, r.mirrorMissing]).sort(), [
        [cy.id, dee.id, false],
        [dee.id, cy.id, false],
      ]);
      await db.balance.update({
        where: { userId_currency_friendId: { userId: cy.id, currency: 'EUR', friendId: dee.id } },
        data: { amount: { decrement: 3 } },
      });

      // ---- Allocations of a deleted group stand in for its expenses ----
      const lodge = await db.group.create({
        data: { name: 'Lodge', publicId: `lodge-${suffix}`, userId: ben.id },
      });
      await db.groupUser.createMany({
        data: [ben, eve].map((p) => ({ groupId: lodge.id, userId: p.id })),
      });
      await caller(ben).group.addOrEditExpense({
        groupId: lodge.id,
        name: 'Room',
        category: 'general',
        amount: 90,
        currency: 'GBP',
        splitType: 'EQUAL',
        paidBy: ben.id,
        participants: [
          { userId: ben.id, amount: 45 },
          { userId: eve.id, amount: -45 },
        ],
      });
      await caller(eve).user.addOrEditExpense({
        name: 'Room back',
        category: 'general',
        amount: 45,
        currency: 'GBP',
        splitType: 'SETTLEMENT',
        paidBy: eve.id,
        participants: [
          { userId: eve.id, amount: 45 },
          { userId: ben.id, amount: -45 },
        ],
      });
      // Groups are archived now; ones deleted before that are still in the data
      await db.group.delete({ where: { id: lodge.id } });
      const allocations = (await all('allocationOfDeletedGroup')).rows.filter(
        (r) => r.groupId === lodge.id,
      );
      assert.ok(0 < allocations.length);
      assert.ok(allocations.every((r) => false === r.balanceMismatched && true === r.paymentLive));
      // A balance off between people whose deleted group left allocations
      const gbpRow = (userId: number, friendId: number) => ({
        userId_currency_friendId: { userId, currency: 'GBP', friendId },
      });
      await db.balance.update({
        where: gbpRow(ben.id, eve.id),
        data: { amount: { increment: 700 } },
      });
      await db.balance.update({
        where: gbpRow(eve.id, ben.id),
        data: { amount: { decrement: 700 } },
      });
      const gbp = (await all('balance')).rows.filter(
        (r) =>
          'GBP' === r.currency &&
          [ben.id, eve.id].includes(r.userId as number) &&
          [ben.id, eve.id].includes(r.friendId as number),
      );
      assert.deepEqual(
        gbp.map((r) => [r.userId, r.diff, r.cause, r.deletedGroupAllocation]).sort(),
        [
          [ben.id, 700, 'deletedGroupAllocation', true],
          [eve.id, -700, 'deletedGroupAllocation', true],
        ].sort(),
      );
      await db.balance.update({
        where: gbpRow(ben.id, eve.id),
        data: { amount: { decrement: 700 } },
      });
      await db.balance.update({
        where: gbpRow(eve.id, ben.id),
        data: { amount: { increment: 700 } },
      });

      // Before the multi-payer migration there is nothing to check, and nothing breaks
      const payers = await drilldownReconcile(db, { kind: 'invalidMultiPayerExpense' });
      if (!payers.context.payerChecks) {
        assert.deepEqual([payers.total, payers.rows], [0, []]);
      }
      assert.ok(payers.context.groups > 0 && payers.context.maxGroupId >= group.id);

      // ---- The admin endpoint ----
      assert.equal((await call(route, { kind: 'balance' }, { authorization: 'x' })).status, 401);
      assert.equal((await call(route, { kind: 'nope' })).status, 400);
      assert.equal((await call(route, { kind: 'balance', limit: '1001' })).status, 400);
      assert.equal((await call(route, { limit: '1001' })).status, 400);
      assert.equal((await call(route, { kind: 'balance', breakdown: 'x' })).status, 400);
      const leanServed = await call(route, { kind: 'balance', limit: '1000', breakdown: '0' });
      assert.equal(leanServed.status, 200);
      assert.equal((leanServed.body as { breakdown: unknown }).breakdown, null);
      assert.equal((await call(route, { kind: 'balance', offset: '-1' })).status, 400);
      const served = await call(route, { kind: 'groupBalance', limit: '1000', offset: '0' });
      assert.equal(served.status, 200);
      const body = served.body as {
        kind: string;
        total: number;
        limit: number;
        rows: Record<string, unknown>[];
        breakdown: Record<string, unknown[]> | null;
        durationMs: number;
      };
      assert.equal(body.kind, 'groupBalance');
      assert.equal(body.limit, 1000);
      assert.equal(body.rows.filter((r) => mine(r) && 'USD' === r.currency).length, 2);
      assert.ok(Array.isArray(body.breakdown?.resetMonth));
      // Ids, cents, flags and months only
      const text = JSON.stringify(body);
      assert.ok(!text.includes('@example.com') && !text.includes('Ana') && !text.includes('Trip'));
      // Without a kind, the summary as before, with a limit of its own
      const summary = await call(route, { limit: '5' });
      assert.equal(summary.status, 200);
      assert.equal((summary.body as { limit: number }).limit, 5);
    } finally {
      console.log = log;
      await db.$disconnect();
    }
  },
);
