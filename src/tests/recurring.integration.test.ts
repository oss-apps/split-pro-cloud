import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

/** Who notifications were looked up for, without sending any. */
const notifiedUserIds: number[] = [];
/** Lets notifications sent after a save look up who gets them. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [
    prisma,
    { TRPCError },
    { db },
    splitService,
    { appRouter },
    runner,
    recurrence,
    recurringService,
  ] = await Promise.all([
    import('@prisma/client'),
    import('@trpc/server'),
    import('~/server/db'),
    import('~/server/api/services/splitService'),
    import('~/server/api/root'),
    import('~/server/api/services/recurringRunner'),
    import('~/utils/recurrence'),
    import('~/server/api/services/recurringService'),
  ]);

  db.pushNotification.findMany = (async (args: {
    where: { userId: number | { in: number[] } };
  }) => {
    const { userId } = args.where;
    notifiedUserIds.push(...('number' === typeof userId ? [userId] : userId.in));
    return [];
  }) as unknown as typeof db.pushNotification.findMany;

  const suffix = `${Date.now()}-${Math.random()}`;
  const userIds: number[] = [];
  const createUser = async (name: string) => {
    const user = await db.user.create({
      data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name, currency: 'USD' },
    });
    userIds.push(user.id);
    return user;
  };

  const createGroup = async (name: string, ownerId: number, memberIds: number[]) => {
    const group = await db.group.create({
      data: { name, publicId: `${name.toLowerCase()}-${suffix}`, userId: ownerId },
    });
    await db.groupUser.createMany({
      data: memberIds.map((userId) => ({ groupId: group.id, userId })),
    });
    return group;
  };

  type TestUser = { id: number; name: string | null; email: string | null };
  const callerFor = (user: TestUser) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
      },
    });

  const d = (value: string) => {
    const [year, month, day] = value.split('-').map(Number);
    return { year: year!, month: month!, day: day! };
  };

  /** Adds an expense split equally between everyone, through the API like the app does. */
  const addEqualExpense = (
    user: TestUser,
    {
      groupId,
      amount,
      userIds: participantIds,
      date,
      frequency,
      timezone = 'UTC',
    }: {
      groupId?: number;
      amount: number;
      userIds: number[];
      date: string;
      frequency?: (typeof recurrence.RECURRING_FREQUENCIES)[number];
      timezone?: string;
    },
  ) => {
    const share = Math.round((amount * 100) / participantIds.length) / 100;
    const input = {
      paidBy: user.id,
      name: 'Rent',
      category: 'rent',
      amount,
      splitType: prisma.SplitType.EQUAL,
      currency: 'USD',
      participants: participantIds.map((id) => ({
        userId: id,
        amount: id === user.id ? amount - share : -share,
      })),
      expenseDate: new Date(`${date}T12:00:00Z`),
      recurrence: frequency ? { frequency, timezone } : undefined,
    };
    return groupId
      ? callerFor(user).group.addOrEditExpense({ ...input, groupId })
      : callerFor(user).user.addOrEditExpense(input);
  };

  const getRule = async (expenseId: string) => {
    const expense = await db.expense.findUniqueOrThrow({ where: { id: expenseId } });
    assert.ok(expense.recurringId);
    return db.recurringExpense.findUniqueOrThrow({ where: { id: expense.recurringId } });
  };

  /** Moves a rule's next date, as if time had passed. */
  const setNext = (ruleId: number, date: string, timezone = 'UTC') =>
    db.recurringExpense.update({
      where: { id: ruleId },
      data: {
        nextOccurrenceDate: recurrence.toDbDate(d(date)),
        nextOccurrenceAt: recurrence.getDueAt(d(date), timezone),
      },
    });

  const occurrences = (ruleId: number) =>
    db.expense.findMany({
      where: { recurringId: ruleId },
      orderBy: { occurrenceDate: 'asc' },
      include: { expenseParticipants: { orderBy: { userId: 'asc' } } },
    });

  const dates = async (ruleId: number) =>
    (await occurrences(ruleId)).map((e) =>
      recurrence.formatLocalDate(recurrence.fromDbDate(e.occurrenceDate!)),
    );

  /** Balance and GroupBalance hold exactly what the expenses of these users add up to. */
  const assertBalancesMatchExpenses = async (ids: number[]) => {
    const expenses = await db.expense.findMany({
      where: { deletedAt: null, expenseParticipants: { some: { userId: { in: ids } } } },
      include: { expenseParticipants: true },
    });
    const expected = new Map<string, number>();
    const add = (key: string, amount: number) =>
      expected.set(key, (expected.get(key) ?? 0) + amount);
    expenses.forEach((e) =>
      e.expenseParticipants
        .filter((p) => p.userId !== e.paidBy)
        .forEach((p) => {
          // Every expense moves `Balance`, a group expense also its `GroupBalance`.
          (null === e.groupId ? [null] : [null, e.groupId]).forEach((groupId) => {
            add(`${groupId}:${e.paidBy}:${p.userId}:${e.currency}`, -p.amount);
            add(`${groupId}:${p.userId}:${e.paidBy}:${e.currency}`, p.amount);
          });
        }),
    );

    const [balances, groupBalances] = await Promise.all([
      db.balance.findMany({ where: { userId: { in: ids } } }),
      db.groupBalance.findMany({ where: { userId: { in: ids } } }),
    ]);
    const actual = new Map<string, number>([
      ...balances.map((b) => [`null:${b.userId}:${b.friendId}:${b.currency}`, b.amount] as const),
      ...groupBalances.map(
        (b) => [`${b.groupId}:${b.userId}:${b.firendId}:${b.currency}`, b.amount] as const,
      ),
    ]);
    const nonZero = (map: Map<string, number>) =>
      Object.fromEntries([...map].filter(([, amount]) => 0 !== amount).sort());
    assert.deepEqual(nonZero(actual), nonZero(expected));
  };

  const cleanUp = () => db.user.deleteMany({ where: { id: { in: userIds } } });

  const isTrpcError = (code: string, message?: RegExp) => (error: unknown) => {
    assert.ok(error instanceof TRPCError, String(error));
    assert.equal(error.code, code);
    if (message) {
      assert.match(error.message, message);
    }
    return true;
  };

  /**
   * A tick, and the next ones while it left a rule for later: under load (the suite runs files in
   * parallel) a balance conflict defers a rule to the next tick, as it would in production.
   */
  const runRecurringTick = async (options: Parameters<typeof runner.runRecurringTick>[0]) => {
    const total = await runner.runRecurringTick(options);
    let { deferred } = total;
    for (let retry = 0; 0 < deferred && 5 > retry; retry++) {
      const tick = await runner.runRecurringTick(options);
      total.created += tick.created;
      total.paused += tick.paused;
      total.failed += tick.failed;
      deferred = tick.deferred;
    }
    return { ...total, deferred };
  };

  return {
    ...prisma,
    db,
    ...splitService,
    ...runner,
    runRecurringTick,
    runSingleTick: runner.runRecurringTick,
    ...recurrence,
    ...recurringService,
    createUser,
    createGroup,
    callerFor,
    d,
    addEqualExpense,
    getRule,
    setNext,
    occurrences,
    dates,
    assertBalancesMatchExpenses,
    cleanUp,
    isTrpcError,
  };
};

void test(
  'two runners at once add every occurrence exactly once and keep balances right',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const [alice, bob, carol] = await Promise.all(
        ['Alice', 'Bob', 'Carol'].map((name) => t.createUser(name)),
      );
      const big = await t.createGroup('Big', alice!.id, [alice!.id, bob!.id, carol!.id]);
      const small = await t.createGroup('Small', alice!.id, [alice!.id, bob!.id]);

      const ruleIds: number[] = [];
      for (const [index, payer] of [alice!, bob!, carol!, alice!].entries()) {
        const group = 2 < index && payer !== carol ? small : big;
        const members = group === small ? [alice!.id, bob!.id] : [alice!.id, bob!.id, carol!.id];
        const source = await t.addEqualExpense(payer, {
          groupId: group.id,
          amount: 10 + index,
          userIds: members,
          date: '2025-12-31',
          frequency: 'DAILY',
        });
        const rule = await t.getRule(source.id);
        await t.setNext(rule.id, '2026-01-01');
        ruleIds.push(rule.id);
      }
      // And one without a group.
      const personal = await t.addEqualExpense(alice!, {
        amount: 7,
        userIds: [alice!.id, carol!.id],
        date: '2025-12-31',
        frequency: 'DAILY',
      });
      const personalRule = await t.getRule(personal.id);
      await t.setNext(personalRule.id, '2026-01-01');
      ruleIds.push(personalRule.id);

      const now = new Date('2026-01-03T01:00:00Z');
      let created = 0;
      for (let round = 0; round < 10; round++) {
        const results = await Promise.all([t.runSingleTick({ now }), t.runSingleTick({ now })]);
        created += results.reduce((sum, result) => sum + result.created, 0);
        const due = await t.db.recurringExpense.count({
          where: { id: { in: ruleIds }, nextOccurrenceAt: { lte: now } },
        });
        if (0 === due) {
          break;
        }
      }

      assert.equal(created, 3 * ruleIds.length);
      for (const ruleId of ruleIds) {
        assert.deepEqual(await t.dates(ruleId), [
          '2025-12-31',
          '2026-01-01',
          '2026-01-02',
          '2026-01-03',
        ]);
      }
      await t.assertBalancesMatchExpenses([alice!.id, bob!.id, carol!.id]);
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'after downtime only the latest missed occurrences are added',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Flat', alice.id, [alice.id, bob.id]);
      const source = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 20,
        userIds: [alice.id, bob.id],
        date: '2025-12-31',
        frequency: 'DAILY',
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-01-01');

      const tick = await t.runRecurringTick({ now: new Date('2026-01-11T00:30:00Z') });
      assert.equal(tick.created, t.MAX_CATCH_UP_OCCURRENCES);
      assert.deepEqual(await t.dates(rule.id), [
        '2025-12-31',
        '2026-01-09',
        '2026-01-10',
        '2026-01-11',
      ]);
      const after = await t.db.recurringExpense.findUniqueOrThrow({ where: { id: rule.id } });
      assert.deepEqual(t.fromDbDate(after.nextOccurrenceDate), t.d('2026-01-12'));
      assert.equal(
        (await t.runRecurringTick({ now: new Date('2026-01-11T23:00:00Z') })).created,
        0,
      );
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'deleting the latest occurrence pauses the rule instead of copying an older one, and the first stops it',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Flat', alice.id, [alice.id, bob.id]);
      const source = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 100,
        userIds: [alice.id, bob.id],
        date: '2026-01-01',
        frequency: 'DAILY',
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-01-02');
      await t.runRecurringTick({ now: new Date('2026-01-04T01:00:00Z') });
      const [, second, third, fourth] = await t.occurrences(rule.id);
      assert.ok(second && third && fourth);
      assert.equal((await t.getRule(source.id)).templateExpenseId, fourth.id);

      // Deleting one in between changes nothing, and its date is never added again.
      await t.callerFor(bob).user.deleteExpense({ expenseId: second.id });
      assert.equal((await t.getRule(source.id)).status, 'ACTIVE');
      await t.callerFor(bob).recurring.setPaused({ ruleId: rule.id, paused: true });
      const resumed = await t.setRulePaused(
        rule.id,
        false,
        bob.id,
        new Date('2026-01-04T05:00:00Z'),
      );
      assert.deepEqual(t.fromDbDate(resumed.nextOccurrenceDate), t.d('2026-01-05'));

      // Deleting the one it copies pauses it and tells its creator. It never falls back to an
      // older occurrence, also not when resumed.
      notifiedUserIds.length = 0;
      await t.callerFor(bob).user.deleteExpense({ expenseId: fourth.id });
      const paused = await t.getRule(source.id);
      assert.equal(paused.status, 'PAUSED');
      assert.equal(paused.statusReason, t.LATEST_DELETED_REASON);
      await settle();
      assert.ok(notifiedUserIds.includes(alice.id));
      await t.db.recurringExpense.update({ where: { id: rule.id }, data: { status: 'ACTIVE' } });
      const tick = await t.runRecurringTick({ now: new Date('2026-01-06T00:00:00Z') });
      assert.deepEqual([tick.created, tick.paused], [0, 1]);
      assert.equal((await t.getRule(source.id)).statusReason, t.LATEST_DELETED_REASON);
      await assert.rejects(
        t.callerFor(bob).recurring.setPaused({ ruleId: rule.id, paused: false }),
        t.isTrpcError('BAD_REQUEST', /latest expense was deleted/),
      );
      assert.deepEqual(await t.dates(rule.id), [
        '2026-01-01',
        '2026-01-02',
        '2026-01-03',
        '2026-01-04',
      ]);

      await t.callerFor(bob).user.deleteExpense({ expenseId: source.id });
      const stopped = await t.getRule(third.id);
      assert.equal(stopped.status, 'STOPPED');
      assert.equal(stopped.statusReason, 'The first expense was deleted');
      assert.equal(
        (await t.runRecurringTick({ now: new Date('2026-02-01T00:00:00Z') })).created,
        0,
      );
      await assert.rejects(
        t.callerFor(bob).recurring.setPaused({ ruleId: rule.id, paused: false }),
        t.isTrpcError('BAD_REQUEST'),
      );
      // What it added stays.
      assert.equal(
        (await t.db.expense.findUniqueOrThrow({ where: { id: third.id } })).deletedAt,
        null,
      );
      await t.assertBalancesMatchExpenses([alice.id, bob.id]);
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'only people in the expense can pause, resume or stop it',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const [alice, bob, carol, dave] = await Promise.all(
        ['Alice', 'Bob', 'Carol', 'Dave'].map((name) => t.createUser(name)),
      );
      const group = await t.createGroup('Flat', alice!.id, [alice!.id, bob!.id, carol!.id]);
      const source = await t.addEqualExpense(alice!, {
        groupId: group.id,
        amount: 100,
        userIds: [alice!.id, bob!.id],
        date: '2026-01-01',
        frequency: 'MONTHLY',
      });
      const { id: ruleId } = await t.getRule(source.id);

      // Carol is in the group but not in the expense; Dave in neither.
      for (const user of [carol!, dave!]) {
        await assert.rejects(
          t.callerFor(user).recurring.setPaused({ ruleId, paused: true }),
          t.isTrpcError('FORBIDDEN'),
        );
        await assert.rejects(
          t.callerFor(user).recurring.delete({ ruleId }),
          t.isTrpcError('FORBIDDEN'),
        );
      }
      await assert.rejects(
        t.callerFor(dave!).recurring.getRule({ ruleId }),
        t.isTrpcError('NOT_FOUND'),
      );
      await assert.rejects(
        t.callerFor(dave!).recurring.getGroupRules({ groupId: group.id }),
        t.isTrpcError('FORBIDDEN'),
      );
      const [listed] = await t.callerFor(carol!).recurring.getGroupRules({ groupId: group.id });
      assert.equal(listed?.canManage, false);
      assert.equal((await t.callerFor(bob!).recurring.getRule({ ruleId })).canManage, true);

      await t.callerFor(bob!).recurring.setPaused({ ruleId, paused: true });
      assert.equal((await t.getRule(source.id)).statusReason, 'Paused by Bob');
      await t.callerFor(alice!).recurring.setPaused({ ruleId, paused: false });
      await t.callerFor(bob!).recurring.delete({ ruleId });
      // The expenses stay, no longer repeating.
      const kept = await t.db.expense.findUniqueOrThrow({ where: { id: source.id } });
      assert.equal(kept.recurringId, null);
      assert.equal(kept.deletedAt, null);
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  "a participant's account being removed pauses the rule instead of adding a partial copy",
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const [alice, bob, carol] = await Promise.all(
        ['Alice', 'Bob', 'Carol'].map((name) => t.createUser(name)),
      );
      const group = await t.createGroup('Flat', alice!.id, [alice!.id, bob!.id, carol!.id]);
      const source = await t.addEqualExpense(alice!, {
        groupId: group.id,
        amount: 90,
        userIds: [alice!.id, bob!.id, carol!.id],
        date: '2026-01-01',
        frequency: 'DAILY',
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-01-02');

      await t.db.user.delete({ where: { id: carol!.id } });
      const tick = await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      assert.deepEqual([tick.created, tick.paused], [0, 1]);
      const paused = await t.getRule(source.id);
      assert.equal(paused.status, 'PAUSED');
      assert.equal(paused.statusReason, t.ACCOUNT_GONE_REASON);
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'an occurrence is never added twice for a date, even if a rule points back at it',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Flat', alice.id, [alice.id, bob.id]);
      const source = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 100,
        userIds: [alice.id, bob.id],
        date: '2026-01-01',
        frequency: 'DAILY',
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-01-02');
      await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      assert.deepEqual(await t.dates(rule.id), ['2026-01-01', '2026-01-02']);

      // As a second instance with an older pointer would: the date is taken, so it waits.
      await t.setNext(rule.id, '2026-01-02');
      const tick = await t.runSingleTick({ now: new Date('2026-01-02T02:00:00Z') });
      assert.deepEqual([tick.created, tick.deferred, tick.failed], [0, 1, 0]);
      assert.deepEqual(await t.dates(rule.id), ['2026-01-01', '2026-01-02']);
      await t.assertBalancesMatchExpenses([alice.id, bob.id]);
    } finally {
      await t.cleanUp();
    }
  },
);
