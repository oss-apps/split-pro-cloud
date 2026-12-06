/**
 * The read-only reconciliation (src/scripts/balanceReconcile.ts): balances written by the real
 * service reconcile, every kind of corruption is reported precisely, and it cannot write.
 * The test database is shared with other tests, so checks are limited to this test's own ids.
 * With ExpenseParticipant.paid (multi-payer), the multi-payer checks are on and exercised too.
 * The admin endpoint is checked at the end: auth, one run at a time, and its response.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;
const TOKEN = 'r'.repeat(40);

type Sent = { status: number; body: unknown; headers: Record<string, string> };

/** Calls an admin API route with a fake request and response. */
const call = async (
  route: (req: never, res: never) => Promise<unknown>,
  { method = 'GET', authorization = `Bearer ${TOKEN}` } = {},
) => {
  const sent: Sent = { status: 0, body: undefined, headers: {} };
  const req = { method, query: {}, headers: { authorization } };
  const res = {
    setHeader: (name: string, value: string) => {
      sent.headers[name] = value;
    },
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
  'reconciliation: clean balances match, and every corruption is reported',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    process.env.ADMIN_API_TOKEN = TOKEN;

    const [
      { db },
      { appRouter },
      { reconcileBalances, readOnlySnapshot },
      { reconcileBalancesReference },
      { default: route },
    ] = await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/scripts/balanceReconcile'),
      import('./helpers/balanceReconcileReference'),
      import('~/pages/api/admin/reconcile'),
    ]);
    const { runReconcile } = await import('~/server/api/services/adminReconcile');
    const { MULTI_PAYER_FEATURE } = await import('~/utils/multiPayer');

    const log = console.log;
    console.log = () => undefined;
    const suffix = `${Date.now()}-${Math.random()}`;
    const people = await Promise.all(
      ['Ana', 'Ben', 'Cy', 'Dee'].map((name) =>
        db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } }),
      ),
    );
    const [ana, ben, cy, dee] = people.sort((a, b) => a.id - b.id) as [
      (typeof people)[number],
      (typeof people)[number],
      (typeof people)[number],
      (typeof people)[number],
    ];
    const ids = new Set(people.map((p) => p.id));
    const group = await db.group.create({
      data: { name: 'Trip', publicId: `trip-${suffix}`, userId: ana.id },
    });
    await db.groupUser.createMany({
      data: people.map((p) => ({ groupId: group.id, userId: p.id })),
    });
    const caller = (user: (typeof people)[number]) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        clientFeatures: [MULTI_PAYER_FEATURE],
        session: {
          expires: new Date(Date.now() + 60_000).toISOString(),
          user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
        },
      });

    // A group dinner, a personal single-payer expense, a group payment, a deleted
    // expense, and a personal payment that settles Cy with Ana and so clears their group balance.
    const dinner = (await caller(ana).group.addOrEditExpense({
      groupId: group.id,
      name: 'Dinner',
      category: 'food',
      amount: 120,
      currency: 'USD',
      splitType: 'EQUAL',
      paidBy: ana.id,
      participants: [
        { userId: ana.id, amount: 90 },
        { userId: ben.id, amount: -30 },
        { userId: cy.id, amount: -30 },
        { userId: dee.id, amount: -30 },
      ],
    })) as { id: string };
    // Brunch EUR 120.00 paid by two: Ana 80, Ben 40, split equally among four (in EUR, so it
    // leaves the USD balances the checks below look at alone).
    const brunch = (await caller(ana).group.addOrEditExpense({
      groupId: group.id,
      name: 'Brunch',
      category: 'food',
      amount: 120,
      currency: 'EUR',
      splitType: 'EQUAL',
      paidBy: ana.id,
      participants: [
        { userId: ana.id, amount: 50 },
        { userId: ben.id, amount: 10 },
        { userId: cy.id, amount: -30 },
        { userId: dee.id, amount: -30 },
      ],
      payers: [
        { userId: ana.id, amount: 80 },
        { userId: ben.id, amount: 40 },
      ],
    })) as { id: string };
    await caller(ben).user.addOrEditExpense({
      name: 'Taxi',
      category: 'travel',
      amount: 10,
      currency: 'EUR',
      splitType: 'EQUAL',
      paidBy: ben.id,
      participants: [
        { userId: ben.id, amount: 5 },
        { userId: dee.id, amount: -5 },
      ],
    });
    await caller(dee).group.addOrEditExpense({
      groupId: group.id,
      name: 'Payment',
      category: 'general',
      amount: 30,
      currency: 'USD',
      splitType: 'SETTLEMENT',
      paidBy: dee.id,
      participants: [
        { userId: dee.id, amount: 30 },
        { userId: ana.id, amount: -30 },
      ],
    });
    const gone = (await caller(cy).user.addOrEditExpense({
      name: 'Gone',
      category: 'general',
      amount: 7,
      currency: 'USD',
      splitType: 'EQUAL',
      paidBy: cy.id,
      participants: [
        { userId: cy.id, amount: 3.5 },
        { userId: ana.id, amount: -3.5 },
      ],
    })) as { id: string };
    await caller(cy).user.deleteExpense({ expenseId: gone.id });
    const payment = (await caller(cy).user.addOrEditExpense({
      name: 'Settle up',
      category: 'general',
      amount: 30,
      currency: 'USD',
      splitType: 'SETTLEMENT',
      paidBy: cy.id,
      participants: [
        { userId: cy.id, amount: 30 },
        { userId: ana.id, amount: -30 },
      ],
    })) as { id: string };
    assert.ok(
      0 < (await db.settlementAllocation.count({ where: { settlementExpenseId: payment.id } })),
    );

    // A second group: Ben pays a group expense with Dee, Dee pays Ben back personally (which
    // clears the group), then Ben deletes the group, and with it its expenses. Ben and Dee's
    // friend balance still includes them, through the payment's allocations.
    const lodge = await db.group.create({
      data: { name: 'Lodge', publicId: `lodge-${suffix}`, userId: ben.id },
    });
    await db.groupUser.createMany({
      data: [ben, dee].map((p) => ({ groupId: lodge.id, userId: p.id })),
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
        { userId: dee.id, amount: -45 },
      ],
    });
    const lodgePayment = (await caller(dee).user.addOrEditExpense({
      name: 'Room back',
      category: 'general',
      amount: 45,
      currency: 'GBP',
      splitType: 'SETTLEMENT',
      paidBy: dee.id,
      participants: [
        { userId: dee.id, amount: 45 },
        { userId: ben.id, amount: -45 },
      ],
    })) as { id: string };
    assert.ok(
      0 <
        (await db.settlementAllocation.count({ where: { settlementExpenseId: lodgePayment.id } })),
    );
    // Groups are archived now; ones deleted before that are still in the data
    await db.group.delete({ where: { id: lodge.id } });
    assert.equal(await db.expense.count({ where: { groupId: lodge.id } }), 0);

    const touches = (m: { userId: number; friendId: number }) =>
      ids.has(m.userId) || ids.has(m.friendId);
    const byKey = (a: object, b: object) => JSON.stringify(a).localeCompare(JSON.stringify(b));
    // This test's part of a report: other tests share the database and may run alongside.
    const mine = (
      report: Awaited<ReturnType<typeof reconcileBalances>>,
      expenseIds: Set<string>,
    ) => ({
      mismatches: report.mismatches.filter(touches),
      unmirrored: report.unmirrored.filter(touches).sort(byKey),
      expensesNotAddingUpToZero: report.expensesNotAddingUpToZero.filter((id) =>
        expenseIds.has(id),
      ),
      invalidMultiPayerExpenses: report.invalidMultiPayerExpenses.filter((e) =>
        expenseIds.has(e.expenseId),
      ),
      allocationsOfDeletedPayments: report.allocationsOfDeletedPayments.filter((id) =>
        expenseIds.has(id),
      ),
    });

    /** The Postgres version, checked against the in-memory reference on this test's rows. */
    const ours = async () => {
      const expenseIds = new Set(
        (
          await db.expense.findMany({
            where: { paidBy: { in: [...ids] } },
            select: { id: true },
          })
        ).map((e) => e.id),
      );
      const report = await reconcileBalances(db, { limit: null });
      const reference = await reconcileBalancesReference(db, { batchSize: 500, pauseMs: 0 });
      assert.deepEqual(mine(report, expenseIds), mine(reference, expenseIds));
      assert.equal(report.payerChecks, reference.payerChecks);
      // Capped lists keep complete counts.
      const capped = await reconcileBalances(db, { limit: 1 });
      assert.ok(capped.mismatches.length <= 2 && capped.unmirrored.length <= 2);
      assert.ok(capped.expensesNotAddingUpToZero.length <= 1);
      return { report, ...mine(report, expenseIds) };
    };

    try {
      // ---- Clean ----
      const clean = await ours();
      assert.deepEqual(clean.mismatches, []);
      assert.deepEqual(clean.unmirrored, []);
      assert.ok(!clean.report.expensesNotAddingUpToZero.includes(dinner.id));
      assert.ok(1 <= clean.report.counts.multiPayerExpenses);
      assert.deepEqual(clean.invalidMultiPayerExpenses, []);
      assert.ok(!clean.report.allocationsOfDeletedPayments.includes(payment.id));
      assert.ok(clean.report.counts.allocationsOfDeletedGroups >= 2);
      assert.equal(clean.report.payerChecks, true);
      // Ids and cents only: nothing in the report is a name or an email.
      assert.ok(!JSON.stringify(clean.report).includes('@example.com'));
      assert.ok(!JSON.stringify(clean.report).includes('Ana'));

      // ---- One cent off on one side of a friend balance ----
      const balanceRow = {
        userId_currency_friendId: { userId: ben.id, currency: 'USD', friendId: ana.id },
      };
      await db.balance.update({ where: balanceRow, data: { amount: { increment: 1 } } });
      let found = await ours();
      assert.deepEqual(
        found.mismatches.map((m) => [
          m.table,
          m.currency,
          m.userId,
          m.friendId,
          m.stored - m.expected,
        ]),
        [['Balance', 'USD', ben.id, ana.id, 1]],
      );
      assert.deepEqual(
        found.unmirrored.map((u) => [u.table, u.userId, u.friendId]).sort(),
        [
          ['Balance', ana.id, ben.id],
          ['Balance', ben.id, ana.id],
        ].sort(),
      );
      await db.balance.update({ where: balanceRow, data: { amount: { increment: -1 } } });

      // ---- A group balance moved on both sides ----
      const groupRow = (userId: number, friendId: number) => ({
        groupId_currency_firendId_userId: {
          groupId: group.id,
          currency: 'USD',
          userId,
          firendId: friendId,
        },
      });
      await db.groupBalance.update({
        where: groupRow(dee.id, ana.id),
        data: { amount: { increment: 500 } },
      });
      await db.groupBalance.update({
        where: groupRow(ana.id, dee.id),
        data: { amount: { increment: -500 } },
      });
      found = await ours();
      assert.deepEqual(
        found.mismatches
          .map((m) => [m.table, m.groupId, m.userId, m.friendId, m.stored - m.expected])
          .sort(),
        [
          ['GroupBalance', group.id, ana.id, dee.id, -500],
          ['GroupBalance', group.id, dee.id, ana.id, 500],
        ].sort(),
      );
      assert.deepEqual(found.unmirrored, []);
      await db.groupBalance.update({
        where: groupRow(dee.id, ana.id),
        data: { amount: { increment: -500 } },
      });
      await db.groupBalance.update({
        where: groupRow(ana.id, dee.id),
        data: { amount: { increment: 500 } },
      });

      // ---- A lost settlement allocation shows as group balance mismatches ----
      const allocations = await db.settlementAllocation.findMany({
        where: { settlementExpenseId: payment.id },
      });
      await db.settlementAllocation.deleteMany({ where: { settlementExpenseId: payment.id } });
      found = await ours();
      assert.deepEqual(
        found.mismatches.map((m) => [m.table, m.userId, m.friendId]).sort(),
        allocations.map((a) => ['GroupBalance', a.userId, a.friendId]).sort(),
      );
      await db.settlementAllocation.createMany({ data: allocations });

      // ---- An expense whose rows no longer add up to zero ----
      const anaRow = { expenseId_userId: { expenseId: dinner.id, userId: ana.id } };
      await db.expenseParticipant.update({ where: anaRow, data: { amount: { increment: 1 } } });
      found = await ours();
      assert.ok(found.report.expensesNotAddingUpToZero.includes(dinner.id));
      await db.expenseParticipant.update({ where: anaRow, data: { amount: { increment: -1 } } });

      // ---- A payment deleted behind the service's back, its allocations left in place ----
      await db.expense.update({
        where: { id: payment.id },
        data: { deletedAt: new Date(), deletedBy: cy.id },
      });
      found = await ours();
      assert.deepEqual(found.allocationsOfDeletedPayments, [payment.id]);
      assert.ok(0 < found.mismatches.length);
      // deletedAt without deletedBy
      await db.expense.update({ where: { id: payment.id }, data: { deletedBy: null } });
      found = await ours();
      assert.ok(0 < found.report.counts.deletedAtDeletedByDisagree);
      await db.expense.update({ where: { id: payment.id }, data: { deletedAt: null } });

      // ---- A multi-payer expense whose paidBy is not the largest payer, or paid not adding up ----
      await db.expense.update({ where: { id: brunch.id }, data: { paidBy: ben.id } });
      found = await ours();
      assert.deepEqual(
        found.invalidMultiPayerExpenses.map((e) => [e.expenseId, e.reason]),
        [[brunch.id, 'paidBy is not the largest payer']],
      );
      await db.expense.update({ where: { id: brunch.id }, data: { paidBy: ana.id } });
      const benBrunch = { expenseId_userId: { expenseId: brunch.id, userId: ben.id } };
      await db.expenseParticipant.update({ where: benBrunch, data: { paid: 3_999 } });
      found = await ours();
      assert.deepEqual(
        found.invalidMultiPayerExpenses.map((e) => [e.expenseId, e.reason]),
        [[brunch.id, 'paid amounts do not add up to the amount']],
      );
      await db.expenseParticipant.update({ where: benBrunch, data: { paid: 4_000 } });

      // ---- Back to clean ----
      const again = await ours();
      assert.deepEqual(
        [again.mismatches, again.unmirrored, again.invalidMultiPayerExpenses],
        [[], [], []],
      );
      assert.ok(!again.report.expensesNotAddingUpToZero.includes(dinner.id));

      // ---- The admin endpoint ----
      assert.equal((await call(route, { authorization: 'Bearer wrong' })).status, 401);
      assert.equal((await call(route, { method: 'POST' })).status, 405);
      await db.balance.update({ where: balanceRow, data: { amount: { increment: 7 } } });
      // Two at once: one runs, the other is turned away rather than queued.
      const [first, second] = await Promise.all([call(route), call(route)]);
      await db.balance.update({ where: balanceRow, data: { amount: { increment: -7 } } });
      const ok = [first, second].find((r) => 200 === r.status)!;
      assert.deepEqual([first, second].map((r) => r.status).sort(), [200, 429]);
      assert.deepEqual([first, second].find((r) => 429 === r.status)!.body, {
        error: 'A reconciliation is already running',
      });
      assert.equal(ok.headers['Cache-Control'], 'no-store');
      const body = ok.body as {
        generatedAt: string;
        clean: boolean;
        payerChecks: boolean;
        total: number;
        truncated: boolean;
        counts: Record<string, number>;
        mismatches: {
          kind: string;
          ids: Record<string, unknown>;
          expectedCents: number | null;
          actualCents: number | null;
        }[];
      };
      assert.ok(!Number.isNaN(Date.parse(body.generatedAt)));
      assert.equal(body.clean, false);
      assert.equal(body.payerChecks, true);
      assert.ok(body.mismatches.length <= 200 && body.total >= body.mismatches.length);
      const balanceHit = body.mismatches.find(
        (m) => 'balance' === m.kind && m.ids.userId === ben.id && m.ids.friendId === ana.id,
      );
      assert.deepEqual(balanceHit, {
        kind: 'balance',
        ids: { currency: 'USD', userId: ben.id, friendId: ana.id },
        expectedCents: balanceHit!.actualCents! - 7,
        actualCents: balanceHit!.actualCents,
        importedFromSplitwise: false,
      });
      assert.ok(!JSON.stringify(body).includes('@example.com'));
      assert.ok(!JSON.stringify(body).includes('Ana'));
      // The run is over: the next one is allowed again.
      assert.equal((await call(route)).status, 200);

      // ---- A failed construction or connection never leaves the guard held ----
      await assert.rejects(
        runReconcile({
          databaseUrl: databaseUrl!,
          createClient: () => {
            throw new Error('constructor failed');
          },
        }),
        /constructor failed/,
      );
      const closedPort = new URL(databaseUrl!);
      closedPort.port = '1';
      await assert.rejects(runReconcile({ databaseUrl: closedPort.toString() }));
      const after = await runReconcile({ databaseUrl: databaseUrl! });
      assert.ok(after, 'a run after failures must not be turned away');
      assert.equal((await call(route)).status, 200);

      // ---- It cannot write ----
      await assert.rejects(
        db.$transaction(
          async (tx) => {
            await readOnlySnapshot(tx, 5_000);
            await tx.$executeRaw`UPDATE "Balance" SET amount = amount WHERE "userId" = ${ana.id}`;
          },
          { isolationLevel: 'RepeatableRead' },
        ),
        /read-only transaction/,
      );
    } finally {
      console.log = log;
      await db.$disconnect();
    }
  },
);
