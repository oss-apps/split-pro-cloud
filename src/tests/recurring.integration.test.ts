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
    health,
    recurringService,
  ] = await Promise.all([
    import('@prisma/client'),
    import('@trpc/server'),
    import('~/server/db'),
    import('~/server/api/services/splitService'),
    import('~/server/api/root'),
    import('~/server/api/services/recurringRunner'),
    import('~/utils/recurrence'),
    import('~/pages/api/healthz'),
    import('~/server/api/services/recurringService'),
  ]);
  const { toFixedNumber } = await import('~/utils/numbers');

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

  /** An edit of a stored expense that changes nothing, as the edit form sends it. */
  const editInput = async (expenseId: string) => {
    const e = await db.expense.findUniqueOrThrow({
      where: { id: expenseId },
      include: { expenseParticipants: true },
    });
    return {
      expenseId,
      groupId: e.groupId!,
      paidBy: e.paidBy,
      name: e.name,
      category: e.category,
      amount: toFixedNumber(e.amount),
      currency: e.currency,
      splitType: e.splitType,
      participants: e.expenseParticipants.map((p) => ({
        userId: p.userId,
        amount: toFixedNumber(p.amount),
      })),
      expenseDate: e.expenseDate,
    };
  };

  /** Each participant's stored cents, by user id. */
  const cents = async (expenseId: string) =>
    (
      await db.expenseParticipant.findMany({
        where: { expenseId },
        orderBy: { userId: 'asc' },
      })
    ).map((p) => [p.userId, p.amount]);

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
    health: health.default,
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
    editInput,
    cents,
  };
};

void test(
  'occurrences copy the latest one through the add path, from the 31st to each month end',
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
        date: '2026-01-31',
        frequency: 'MONTHLY',
      });
      const rule = await t.getRule(source.id);
      assert.equal(rule.status, 'ACTIVE');
      assert.equal(rule.groupId, group.id);
      assert.equal(rule.createdById, alice.id);
      assert.deepEqual(t.fromDbDate(rule.startDate), t.d('2026-01-31'));
      // Nothing is added for the months before it was set up.
      assert.ok(rule.nextOccurrenceAt >= t.getDueAt(t.getLocalDate(new Date(), 'UTC'), 'UTC'));

      await t.setNext(rule.id, '2026-02-28');
      assert.deepEqual(await t.runRecurringTick({ now: new Date('2026-02-27T23:59:59Z') }), {
        skipped: false,
        created: 0,
        paused: 0,
        deferred: 0,
        failed: 0,
      });

      await settle();
      notifiedUserIds.length = 0;
      const tick = await t.runRecurringTick({ now: new Date('2026-03-01T00:00:00Z') });
      assert.equal(tick.created, 1);
      assert.deepEqual(await t.dates(rule.id), ['2026-01-31', '2026-02-28']);
      const [, february] = await t.occurrences(rule.id);
      assert.ok(february);
      assert.equal(february.amount, 10_000);
      assert.equal(february.addedBy, alice.id);
      assert.equal(february.paidBy, alice.id);
      assert.equal(february.groupId, group.id);
      assert.equal(february.expenseDate.toISOString(), '2026-02-28T12:00:00.000Z');
      assert.deepEqual(
        february.expenseParticipants.map((p) => [p.userId, p.amount]),
        [
          [alice.id, 5000],
          [bob.id, -5000],
        ],
      );
      await settle();
      // Like a manual add: everyone but who added it.
      assert.deepEqual(notifiedUserIds, [bob.id]);
      await t.assertBalancesMatchExpenses([alice.id, bob.id]);
      assert.equal(
        (await t.db.balance.findFirst({ where: { userId: bob.id, friendId: alice.id } }))?.amount,
        -10_000,
      );

      // Bob edits the latest one. The next copies it.
      await t.callerFor(bob).group.addOrEditExpense({
        groupId: group.id,
        expenseId: february.id,
        paidBy: alice.id,
        name: 'Rent',
        category: 'rent',
        amount: 90,
        splitType: t.SplitType.EQUAL,
        currency: 'USD',
        participants: [
          { userId: alice.id, amount: 45 },
          { userId: bob.id, amount: -45 },
        ],
        expenseDate: february.expenseDate,
      });
      await t.runRecurringTick({ now: new Date('2026-04-01T00:00:00Z') });
      const latest = (await t.occurrences(rule.id)).at(-1);
      assert.deepEqual(await t.dates(rule.id), ['2026-01-31', '2026-02-28', '2026-03-31']);
      assert.equal(latest?.amount, 9000);
      assert.deepEqual(
        latest?.expenseParticipants.map((p) => p.amount),
        [4500, -4500],
      );
      const after = await t.db.recurringExpense.findUniqueOrThrow({ where: { id: rule.id } });
      assert.deepEqual(t.fromDbDate(after.nextOccurrenceDate), t.d('2026-04-30'));
      await t.assertBalancesMatchExpenses([alice.id, bob.id]);

      // Each runner tick records when it finished, for the health check.
      let body: unknown;
      await t.health(
        {} as never,
        {
          setHeader: () => undefined,
          status: () => ({ json: (value: unknown) => (body = value) }),
        } as never,
      );
      assert.equal((body as { ok: boolean }).ok, true);
      assert.ok(
        Date.now() -
          Date.parse((body as { recurringRunnerLastTickAt: string }).recurringRunnerLastTickAt) <
          60_000,
      );
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'occurrences follow local days across daylight saving changes',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Trip', alice.id, [alice.id, bob.id]);
      const source = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 30,
        userIds: [alice.id, bob.id],
        date: '2026-03-06',
        frequency: 'DAILY',
        timezone: 'America/New_York',
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-03-07', 'America/New_York');

      // 9 March starts at 04:00 UTC in New York, an hour earlier than the days before.
      await t.runRecurringTick({ now: new Date('2026-03-09T03:59:59Z') });
      assert.deepEqual(await t.dates(rule.id), ['2026-03-06', '2026-03-07', '2026-03-08']);
      await t.runRecurringTick({ now: new Date('2026-03-09T04:00:00Z') });
      const all = await t.occurrences(rule.id);
      assert.deepEqual(
        all.slice(1).map((e) => e.expenseDate.toISOString()),
        ['2026-03-07T17:00:00.000Z', '2026-03-08T16:00:00.000Z', '2026-03-09T16:00:00.000Z'],
      );
    } finally {
      await t.cleanUp();
    }
  },
);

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
  'someone leaving pauses the rule and tells its creator, also when found by the runner',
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
        amount: 100,
        userIds: [alice!.id, bob!.id],
        date: '2026-01-01',
        frequency: 'WEEKLY',
      });
      const rule = await t.getRule(source.id);

      // Carol isn't in it: leaving changes nothing.
      await t.callerFor(carol!).group.leaveGroup({ groupId: group.id });
      assert.equal((await t.getRule(source.id)).status, 'ACTIVE');

      // Bob settles up and leaves.
      await t.callerFor(bob!).group.addOrEditExpense({
        groupId: group.id,
        paidBy: bob!.id,
        name: 'Settle up',
        category: 'general',
        amount: 50,
        splitType: t.SplitType.SETTLEMENT,
        currency: 'USD',
        participants: [
          { userId: bob!.id, amount: 50 },
          { userId: alice!.id, amount: -50 },
        ],
      });
      await settle();
      notifiedUserIds.length = 0;
      await t.callerFor(bob!).group.leaveGroup({ groupId: group.id });
      await settle();
      const paused = await t.getRule(source.id);
      assert.equal(paused.status, 'PAUSED');
      assert.equal(paused.statusReason, 'Bob left the group');
      assert.deepEqual(notifiedUserIds, [alice!.id]);

      await t.setNext(rule.id, '2026-01-08');
      assert.equal(
        (await t.runRecurringTick({ now: new Date('2026-02-01T00:00:00Z') })).created,
        0,
      );
      await assert.rejects(
        t.callerFor(alice!).recurring.setPaused({ ruleId: rule.id, paused: false }),
        t.isTrpcError('BAD_REQUEST', /Bob left the group/),
      );

      // Back in the group, it resumes from today on, without the weeks missed.
      await t.db.groupUser.create({ data: { groupId: group.id, userId: bob!.id } });
      const resumed = await t
        .callerFor(alice!)
        .recurring.setPaused({ ruleId: rule.id, paused: false });
      assert.equal(resumed.status, 'ACTIVE');
      assert.ok(resumed.nextOccurrenceAt >= t.getDueAt(t.getLocalDate(new Date(), 'UTC'), 'UTC'));

      // Removed some other way: the runner finds it before adding anything.
      await t.db.groupUser.delete({
        where: { groupId_userId: { groupId: group.id, userId: bob!.id } },
      });
      await t.setNext(rule.id, '2026-01-08');
      await settle();
      notifiedUserIds.length = 0;
      const tick = await t.runRecurringTick({ now: new Date('2026-01-09T00:00:00Z') });
      await settle();
      assert.deepEqual([tick.created, tick.paused], [0, 1]);
      assert.equal((await t.getRule(source.id)).statusReason, 'Bob left the group');
      assert.deepEqual(notifiedUserIds, [alice!.id]);
      assert.equal((await t.occurrences(rule.id)).length, 1);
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

void test('the kill switch stops ticks without a deploy', { skip: !databaseUrl }, async () => {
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

    await t.db.appMetadata.create({
      data: { key: t.RECURRING_RUNNER_ENABLED_KEY, value: 'false' },
    });
    const off = await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
    assert.equal(off.skipped, true);
    assert.equal((await t.occurrences(rule.id)).length, 1);

    await t.db.appMetadata.update({
      where: { key: t.RECURRING_RUNNER_ENABLED_KEY },
      data: { value: 'true' },
    });
    assert.equal((await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') })).created, 1);
  } finally {
    await t.db.appMetadata.deleteMany({ where: { key: t.RECURRING_RUNNER_ENABLED_KEY } });
    await t.cleanUp();
  }
});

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
  'repeat is set, changed and removed on edit; payments and unknown time zones are rejected',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Flat', alice.id, [alice.id, bob.id]);
      const expense = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 100,
        userIds: [alice.id, bob.id],
        date: '2026-01-15',
      });
      assert.equal(
        (await t.db.expense.findUniqueOrThrow({ where: { id: expense.id } })).recurringId,
        null,
      );

      const edit = (
        recurrence:
          | { frequency: 'MONTHLY' | 'LAST_DAY_OF_MONTH'; timezone: string }
          | null
          | undefined,
        amount = 100,
      ) =>
        t.callerFor(bob).group.addOrEditExpense({
          groupId: group.id,
          expenseId: expense.id,
          paidBy: alice.id,
          name: 'Rent',
          category: 'rent',
          amount,
          splitType: t.SplitType.EQUAL,
          currency: 'USD',
          participants: [
            { userId: alice.id, amount: amount / 2 },
            { userId: bob.id, amount: -amount / 2 },
          ],
          expenseDate: new Date('2026-01-15T12:00:00Z'),
          recurrence,
        });

      await assert.rejects(edit({ frequency: 'MONTHLY', timezone: 'Mars/Olympus' }));
      await edit({ frequency: 'MONTHLY', timezone: 'Europe/Berlin' });
      const rule = await t.getRule(expense.id);
      assert.equal(rule.createdById, bob.id);
      assert.equal(rule.timezone, 'Europe/Berlin');
      assert.deepEqual(t.fromDbDate(rule.startDate), t.d('2026-01-15'));

      // Occurrences are added by whoever set up the repeat, here not the payer.
      await t.setNext(rule.id, '2026-02-15', 'Europe/Berlin');
      await t.runRecurringTick({ now: new Date('2026-02-15T12:00:00Z') });
      const [, added] = await t.occurrences(rule.id);
      assert.equal(added?.addedBy, bob.id);
      assert.equal(added?.paidBy, alice.id);
      assert.equal(added?.expenseDate.toISOString(), '2026-02-15T11:00:00.000Z');

      // An edit without a repeat leaves it alone, a changed one keeps the rule.
      await edit(undefined, 80);
      await edit({ frequency: 'LAST_DAY_OF_MONTH', timezone: 'UTC' });
      const changed = await t.getRule(expense.id);
      assert.equal(changed.id, rule.id);
      assert.equal(changed.frequency, 'LAST_DAY_OF_MONTH');
      assert.equal(changed.timezone, 'Europe/Berlin');
      assert.equal(
        t.fromDbDate(changed.nextOccurrenceDate).day,
        t.daysInMonth(
          t.fromDbDate(changed.nextOccurrenceDate).year,
          t.fromDbDate(changed.nextOccurrenceDate).month,
        ),
      );

      await edit(null);
      assert.equal(await t.db.recurringExpense.count({ where: { id: rule.id } }), 0);
      assert.equal(
        (await t.db.expense.findUniqueOrThrow({ where: { id: expense.id } })).amount,
        10_000,
      );

      await assert.rejects(
        t.callerFor(bob).group.addOrEditExpense({
          groupId: group.id,
          paidBy: bob.id,
          name: 'Settle up',
          category: 'general',
          amount: 50,
          splitType: t.SplitType.SETTLEMENT,
          currency: 'USD',
          participants: [
            { userId: bob.id, amount: 50 },
            { userId: alice.id, amount: -50 },
          ],
          recurrence: { frequency: 'MONTHLY', timezone: 'UTC' },
        }),
        t.isTrpcError('BAD_REQUEST', /Payments can't repeat/),
      );
      // Nothing of the rejected payment was saved.
      assert.equal(
        await t.db.expense.count({ where: { groupId: group.id, splitType: 'SETTLEMENT' } }),
        0,
      );
      await t.assertBalancesMatchExpenses([alice.id, bob.id]);
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'personal recurring expenses pause when the two stop being friends',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      await t.db.friendship.createMany({
        data: [
          { userId: alice.id, friendId: bob.id },
          { userId: bob.id, friendId: alice.id },
        ],
      });
      const source = await t.addEqualExpense(alice, {
        amount: 100,
        userIds: [alice.id, bob.id],
        date: '2026-01-01',
        frequency: 'MONTHLY',
      });
      const rule = await t.getRule(source.id);
      assert.equal(rule.groupId, null);

      // Bob pays back, then they remove each other.
      await t.callerFor(bob).user.addOrEditExpense({
        paidBy: bob.id,
        name: 'Settle up',
        category: 'general',
        amount: 50,
        splitType: t.SplitType.SETTLEMENT,
        currency: 'USD',
        participants: [
          { userId: bob.id, amount: 50 },
          { userId: alice.id, amount: -50 },
        ],
      });
      await t.callerFor(bob).user.deleteFriend({ friendId: alice.id });
      const paused = await t.getRule(source.id);
      assert.equal(paused.status, 'PAUSED');
      assert.equal(paused.statusReason, "Bob and Alice aren't friends anymore");
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'archiving a group pauses its rules and tells their creators',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Trip', alice.id, [alice.id, bob.id]);
      const source = await t.addEqualExpense(bob, {
        groupId: group.id,
        amount: 0.02,
        userIds: [bob.id],
        date: '2026-01-01',
        frequency: 'MONTHLY',
      });
      const { id: ruleId } = await t.getRule(source.id);
      await settle();
      notifiedUserIds.length = 0;
      await t.callerFor(alice).group.archive({ groupId: group.id });
      await settle();
      const rule = await t.db.recurringExpense.findUniqueOrThrow({ where: { id: ruleId } });
      assert.deepEqual([rule.status, rule.statusReason], ['PAUSED', 'The group was archived']);
      assert.deepEqual(notifiedUserIds, [bob.id]);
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
  'only who may manage a rule can change it from an old occurrence, and unchanged edits still save',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const carol = await t.createUser('Carol');
      const group = await t.createGroup('Flat', alice.id, [alice.id, bob.id, carol.id]);
      const source = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 10,
        userIds: [alice.id, bob.id],
        date: '2026-01-01',
        frequency: 'DAILY',
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-01-02');
      await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      const [, latest] = await t.occurrences(rule.id);
      assert.ok(latest);

      // Alice moves the next ones to Alice and Carol, and makes them yearly.
      await t.callerFor(alice).group.addOrEditExpense({
        ...(await t.editInput(latest.id)),
        participants: [
          { userId: alice.id, amount: 5 },
          { userId: carol.id, amount: -5 },
        ],
        recurrence: { frequency: 'YEARLY', timezone: 'UTC' },
      });
      const before = await t.getRule(source.id);
      assert.equal(before.frequency, 'YEARLY');
      assert.deepEqual([...before.templateUserIds].sort(), [alice.id, carol.id].sort());

      // Bob is only in the first one: he can't change or stop the rule through it.
      const sourceCents = await t.cents(source.id);
      for (const recurrence of [{ frequency: 'DAILY' as const, timezone: 'UTC' }, null]) {
        await assert.rejects(
          t.callerFor(bob).group.addOrEditExpense({
            ...(await t.editInput(source.id)),
            name: 'Renamed by Bob',
            recurrence,
          }),
          t.isTrpcError('FORBIDDEN', /Only people in this expense/),
        );
      }
      const after = await t.getRule(source.id);
      assert.deepEqual(after, before);
      // The whole edit was refused.
      assert.equal(
        (await t.db.expense.findUniqueOrThrow({ where: { id: source.id } })).name,
        'Rent',
      );

      // Asking for what it already is, or nothing, is an ordinary edit he may still make.
      for (const recurrence of [
        { frequency: 'YEARLY' as const, timezone: 'Asia/Tokyo' },
        undefined,
      ]) {
        await t.callerFor(bob).group.addOrEditExpense({
          ...(await t.editInput(source.id)),
          name: 'Rent, January',
          recurrence,
        });
      }
      assert.equal(
        (await t.db.expense.findUniqueOrThrow({ where: { id: source.id } })).name,
        'Rent, January',
      );
      assert.deepEqual(await t.cents(source.id), sourceCents);
      assert.deepEqual(await t.getRule(source.id), before);

      // Alice may change it from any of its occurrences, like through the recurring API.
      await t.callerFor(alice).group.addOrEditExpense({
        ...(await t.editInput(source.id)),
        recurrence: { frequency: 'MONTHLY', timezone: 'UTC' },
      });
      assert.equal((await t.getRule(source.id)).frequency, 'MONTHLY');
      // Carol, now in it, may stop it from the latest one.
      await t.callerFor(carol).group.addOrEditExpense({
        ...(await t.editInput(latest.id)),
        recurrence: null,
      });
      assert.equal(await t.db.recurringExpense.count({ where: { id: rule.id } }), 0);
      await t.assertBalancesMatchExpenses([alice.id, bob.id, carol.id]);
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'an account being removed never makes the rule copy an older occurrence',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const [alice, carol, dave, zoe, eve] = await Promise.all(
        ['Alice', 'Carol', 'Dave', 'Zoe', 'Eve'].map((name) => t.createUser(name)),
      );
      assert.ok(alice && carol && dave && zoe && eve);
      const group = await t.createGroup('Flat', alice.id, [
        alice.id,
        carol.id,
        dave.id,
        zoe.id,
        eve.id,
      ]);

      // USD 10 paid by Alice, then the latest is changed to EUR 20 paid by Dave.
      const source = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 10,
        userIds: [alice.id, carol.id],
        date: '2026-01-01',
        frequency: 'DAILY',
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-01-02');
      await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      const [, latest] = await t.occurrences(rule.id);
      assert.ok(latest);
      await t.callerFor(alice).group.addOrEditExpense({
        ...(await t.editInput(latest.id)),
        paidBy: dave.id,
        amount: 20,
        currency: 'EUR',
        participants: [
          { userId: dave.id, amount: 10 },
          { userId: carol.id, amount: -10 },
        ],
      });
      assert.deepEqual(
        [...(await t.getRule(source.id)).templateUserIds].sort(),
        [carol.id, dave.id].sort(),
      );

      // Removed straight from the database: the EUR expense goes with Dave's account.
      await t.db.user.delete({ where: { id: dave.id } });
      assert.equal(await t.db.expense.count({ where: { id: latest.id } }), 0);
      notifiedUserIds.length = 0;
      const tick = await t.runRecurringTick({ now: new Date('2026-01-03T01:00:00Z') });
      assert.deepEqual([tick.created, tick.paused], [0, 1]);
      const paused = await t.getRule(source.id);
      assert.deepEqual([paused.status, paused.statusReason], ['PAUSED', t.ACCOUNT_GONE_REASON]);
      assert.deepEqual(await t.dates(rule.id), ['2026-01-01']);
      await settle();
      assert.deepEqual(notifiedUserIds, [alice.id]);
      await assert.rejects(
        t.callerFor(carol).recurring.setPaused({ ruleId: rule.id, paused: false }),
        t.isTrpcError('BAD_REQUEST', /account/),
      );

      // Someone with a zero share counts too.
      const withZero = await t.callerFor(alice).group.addOrEditExpense({
        groupId: group.id,
        paidBy: alice.id,
        name: 'Internet',
        category: 'general',
        amount: 10,
        currency: 'USD',
        splitType: 'EXACT',
        participants: [
          { userId: alice.id, amount: 5 },
          { userId: carol.id, amount: -5 },
          { userId: zoe.id, amount: 0 },
        ],
        expenseDate: new Date('2026-01-01T12:00:00Z'),
        recurrence: { frequency: 'DAILY', timezone: 'UTC' },
      });
      const zeroRule = await t.getRule(withZero.id);
      assert.ok(zeroRule.templateUserIds.includes(zoe.id));
      await t.setNext(zeroRule.id, '2026-01-02');
      await t.db.user.delete({ where: { id: zoe.id } });
      const zeroTick = await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      assert.deepEqual([zeroTick.created, zeroTick.paused], [0, 1]);
      const zeroPaused = await t.getRule(withZero.id);
      assert.deepEqual(
        [zeroPaused.status, zeroPaused.statusReason],
        ['PAUSED', t.ACCOUNT_GONE_REASON],
      );

      // Through the app's account removal, the rule pauses in the same transaction.
      const viaApp = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 30,
        userIds: [alice.id, carol.id, eve.id],
        date: '2026-01-01',
        frequency: 'WEEKLY',
      });
      const viaAppRule = await t.getRule(viaApp.id);
      notifiedUserIds.length = 0;
      const removed = await t.deleteUserAccount(eve.id);
      assert.deepEqual(removed.pausedIds, [viaAppRule.id]);
      const pausedViaApp = await t.getRule(viaApp.id);
      assert.deepEqual(
        [pausedViaApp.status, pausedViaApp.statusReason],
        ['PAUSED', t.ACCOUNT_GONE_REASON],
      );

      // A rule whose creator's account is gone stops: there is no one to add it or tell.
      const byCarol = await t.callerFor(carol).group.addOrEditExpense({
        groupId: group.id,
        paidBy: alice.id,
        name: 'Water',
        category: 'general',
        amount: 10,
        currency: 'USD',
        splitType: 'EQUAL',
        participants: [
          { userId: alice.id, amount: 5 },
          { userId: carol.id, amount: -5 },
        ],
        expenseDate: new Date('2026-01-01T12:00:00Z'),
        recurrence: { frequency: 'DAILY', timezone: 'UTC' },
      });
      const carolRule = await t.getRule(byCarol.id);
      await t.setNext(carolRule.id, '2026-01-02');
      await t.deleteUserAccount(carol.id);
      const stopped = await t.db.recurringExpense.findUniqueOrThrow({
        where: { id: carolRule.id },
      });
      assert.deepEqual(
        [stopped.status, stopped.statusReason, stopped.createdById],
        ['STOPPED', t.CREATOR_GONE_REASON, null],
      );
      assert.equal(
        (await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') })).created,
        0,
      );
      await t.assertBalancesMatchExpenses([alice.id]);
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'a creator removed straight from the database stops their rule when the runner gets to it',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const [alice, bob, carol] = await Promise.all(
        ['Alice', 'Bob', 'Carol'].map((name) => t.createUser(name)),
      );
      assert.ok(alice && bob && carol);
      const group = await t.createGroup('Flat', alice.id, [alice.id, bob.id, carol.id]);
      const expense = await t.callerFor(carol).group.addOrEditExpense({
        groupId: group.id,
        paidBy: alice.id,
        name: 'Water',
        category: 'general',
        amount: 10,
        currency: 'USD',
        splitType: 'EQUAL',
        participants: [
          { userId: alice.id, amount: 5 },
          { userId: bob.id, amount: -5 },
        ],
        expenseDate: new Date('2026-01-01T12:00:00Z'),
        recurrence: { frequency: 'DAILY', timezone: 'UTC' },
      });
      const rule = await t.getRule(expense.id);
      await t.setNext(rule.id, '2026-01-02');
      // Expenses Carol added go with her account.
      await t.db.user.delete({ where: { id: carol.id } });
      const tick = await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      assert.deepEqual([tick.created, tick.paused], [0, 1]);
      const stopped = await t.db.recurringExpense.findUniqueOrThrow({ where: { id: rule.id } });
      assert.deepEqual([stopped.status, stopped.statusReason], ['STOPPED', t.CREATOR_GONE_REASON]);
    } finally {
      await t.cleanUp();
    }
  },
);

type Setup = Awaited<ReturnType<typeof setup>>;

/**
 * Runs `edit` up to just before it commits, starts `contender`, waits until the contender is
 * blocked on a lock, then lets the edit commit. Returns how the contender ended.
 */
const whileEditHeld = async <T>(
  t: Setup,
  edit: () => Promise<unknown>,
  contender: () => Promise<T>,
) => {
  const original = t.db.$transaction.bind(t.db);
  type Transaction = (
    callback: (tx: unknown) => Promise<unknown>,
    options?: { isolationLevel?: string },
  ) => Promise<unknown>;
  const run = original as unknown as Transaction;
  let held = false;
  let release: () => void = () => undefined;
  let reached: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  const isHeld = new Promise<void>((resolve) => (reached = resolve));
  // Only the edit's own (serializable) transaction is held; everything else runs as usual.
  (t.db as unknown as { $transaction: Transaction }).$transaction = (callback, options) => {
    if (held || 'Serializable' !== options?.isolationLevel) {
      return run(callback, options);
    }
    held = true;
    return run(async (tx) => {
      const result = await callback(tx);
      reached();
      await released;
      return result;
    }, options);
  };

  try {
    const editing = edit();
    await Promise.race([
      isHeld,
      editing.then(() => assert.fail('the edit committed without being held')),
    ]);
    const contending = contender().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    let waiting = false;
    for (let i = 0; 250 > i && !waiting; i++) {
      const rows = await t.db.$queryRaw<unknown[]>`
        SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%RecurringExpense%FOR UPDATE%'`;
      waiting = 0 < rows.length;
      if (!waiting) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    release();
    await editing;
    assert.ok(waiting, 'the second request waits for the rule lock held by the edit');
    return await contending;
  } finally {
    release();
    (t.db as unknown as { $transaction: Transaction }).$transaction = run;
  }
};

void test(
  'pause, resume, delete and repeat changes check who may manage the rule only once it is locked',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const [alice, bob, carol] = await Promise.all(
        ['Alice', 'Bob', 'Carol'].map((name) => t.createUser(name)),
      );
      assert.ok(alice && bob && carol);
      const group = await t.createGroup('Flat', alice.id, [alice.id, bob.id, carol.id]);

      /** Alice and Bob repeat it, then Alice's edit gives Bob's part to Carol. */
      const startRule = async (paused: boolean) => {
        const source = await t.addEqualExpense(alice, {
          groupId: group.id,
          amount: 100,
          userIds: [alice.id, bob.id],
          date: '2026-01-01',
          frequency: 'DAILY',
        });
        const rule = await t.getRule(source.id);
        if (paused) {
          await t.callerFor(alice).recurring.setPaused({ ruleId: rule.id, paused: true });
        }
        const toCarol = async () =>
          t.callerFor(alice).group.addOrEditExpense({
            ...(await t.editInput(source.id)),
            participants: [
              { userId: alice.id, amount: 50 },
              { userId: carol.id, amount: -50 },
            ],
          });
        return { source, rule, toCarol };
      };
      const expectForbidden = (outcome: { ok: boolean; error?: unknown }) => {
        assert.equal(outcome.ok, false, 'Bob is not in the rule anymore');
        t.isTrpcError('FORBIDDEN', /Only people in this expense/)(outcome.error);
      };

      // Resuming waits for the edit, then sees Bob is no longer in it.
      const resumed = await startRule(true);
      expectForbidden(
        await whileEditHeld(t, resumed.toCarol, () =>
          t.callerFor(bob).recurring.setPaused({ ruleId: resumed.rule.id, paused: false }),
        ),
      );
      const afterResume = await t.getRule(resumed.source.id);
      assert.deepEqual(
        [afterResume.status, afterResume.statusReason, afterResume.templateUserIds.sort()],
        ['PAUSED', 'Paused by Alice', [alice.id, carol.id].sort()],
      );

      // So does deleting it.
      const deleted = await startRule(false);
      expectForbidden(
        await whileEditHeld(t, deleted.toCarol, () =>
          t.callerFor(bob).recurring.delete({ ruleId: deleted.rule.id }),
        ),
      );
      const afterDelete = await t.getRule(deleted.source.id);
      assert.deepEqual(
        [afterDelete.status, afterDelete.templateUserIds.sort()],
        ['ACTIVE', [alice.id, carol.id].sort()],
      );

      // And changing how it repeats from an older occurrence Bob is still in.
      const changed = await startRule(false);
      await t.setNext(changed.rule.id, '2026-01-02');
      await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      const [, latest] = await t.occurrences(changed.rule.id);
      assert.ok(latest);
      const latestToCarol = async () =>
        t.callerFor(alice).group.addOrEditExpense({
          ...(await t.editInput(latest.id)),
          participants: [
            { userId: alice.id, amount: 50 },
            { userId: carol.id, amount: -50 },
          ],
        });
      const before = await t.getRule(changed.source.id);
      expectForbidden(
        await whileEditHeld(t, latestToCarol, async () =>
          t.callerFor(bob).group.addOrEditExpense({
            ...(await t.editInput(changed.source.id)),
            name: 'Changed by Bob',
            recurrence: { frequency: 'WEEKLY', timezone: 'UTC' },
          }),
        ),
      );
      const afterChange = await t.getRule(changed.source.id);
      assert.deepEqual(
        [afterChange.frequency, afterChange.templateExpenseId, afterChange.templateUserIds.sort()],
        [before.frequency, latest.id, [alice.id, carol.id].sort()],
      );
      assert.equal(
        (await t.db.expense.findUniqueOrThrow({ where: { id: changed.source.id } })).name,
        'Rent',
      );

      // Deleting an occurrence locks its rule before any balance, then sees the rule as committed.
      const stops = await startRule(false);
      await t.setNext(stops.rule.id, '2026-01-02');
      await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      const [, stopsLatest] = await t.occurrences(stops.rule.id);
      assert.ok(stopsLatest);
      const deleting = await whileEditHeld(
        t,
        async () =>
          t.callerFor(alice).group.addOrEditExpense({
            ...(await t.editInput(stopsLatest.id)),
            participants: [
              { userId: alice.id, amount: 50 },
              { userId: carol.id, amount: -50 },
            ],
          }),
        () => t.callerFor(bob).user.deleteExpense({ expenseId: stops.source.id }),
      );
      assert.equal(deleting.ok, true);
      const stoppedRule = await t.getRule(stops.source.id);
      assert.deepEqual(
        [stoppedRule.status, stoppedRule.statusReason, stoppedRule.templateUserIds.sort()],
        ['STOPPED', t.SOURCE_DELETED_REASON, [alice.id, carol.id].sort()],
      );
      await t.assertBalancesMatchExpenses([alice.id, bob.id, carol.id]);

      // Leaving the group locks their rules, paused ones too, so a resume waits and sees them gone.
      const withBob = await t.callerFor(alice).group.addOrEditExpense({
        groupId: group.id,
        paidBy: alice.id,
        name: 'Water',
        category: 'general',
        amount: 10,
        currency: 'USD',
        splitType: 'EQUAL',
        participants: [
          { userId: alice.id, amount: 5 },
          { userId: carol.id, amount: -5 },
          { userId: bob.id, amount: 0 },
        ],
        expenseDate: new Date('2026-01-01T12:00:00Z'),
        recurrence: { frequency: 'DAILY', timezone: 'UTC' },
      });
      const waterRule = await t.getRule(withBob.id);
      await t.callerFor(alice).recurring.setPaused({ ruleId: waterRule.id, paused: true });
      // Bob still owes Alice from the expenses above; only an empty balance lets him leave.
      await t.db.groupBalance.deleteMany({ where: { groupId: group.id, userId: bob.id } });
      expectForbidden(
        await whileEditHeld(
          t,
          () => t.callerFor(bob).group.leaveGroup({ groupId: group.id }),
          () => t.callerFor(bob).recurring.setPaused({ ruleId: waterRule.id, paused: false }),
        ),
      );
      assert.equal((await t.getRule(withBob.id)).status, 'PAUSED');
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'editing the occurrence a rule copies never drops someone whose account is gone',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const [alice, carol, zed, yan] = await Promise.all(
        ['Alice', 'Carol', 'Zed', 'Yan'].map((name) => t.createUser(name)),
      );
      assert.ok(alice && carol && zed && yan);
      const group = await t.createGroup('Flat', alice.id, [alice.id, carol.id, zed.id, yan.id]);
      /** Alice and Carol split it, someone else is in it with a zero share. */
      const withZeroShare = (zero: number, createdBy = alice) =>
        t.callerFor(createdBy).group.addOrEditExpense({
          groupId: group.id,
          paidBy: alice.id,
          name: 'Rent',
          category: 'rent',
          amount: 10,
          currency: 'USD',
          splitType: 'EQUAL',
          participants: [
            { userId: alice.id, amount: 5 },
            { userId: carol.id, amount: -5 },
            { userId: zero, amount: 0 },
          ],
          expenseDate: new Date('2026-01-01T12:00:00Z'),
          recurrence: { frequency: 'DAILY', timezone: 'UTC' },
        });
      const rename = async (expenseId: string, name: string) =>
        t.callerFor(alice).group.addOrEditExpense({ ...(await t.editInput(expenseId)), name });

      // With everyone still there, renaming it changes nothing about the rule.
      const kept = await withZeroShare(zed.id);
      const keptBefore = await t.getRule(kept.id);
      await rename(kept.id, 'Rent and water');
      const keptAfter = await t.getRule(kept.id);
      assert.deepEqual(
        [keptAfter.status, keptAfter.templateExpenseId, keptAfter.templateUserIds],
        ['ACTIVE', kept.id, keptBefore.templateUserIds],
      );

      // Taking out someone who still has an account updates who is in it.
      await t.callerFor(alice).group.addOrEditExpense({
        ...(await t.editInput(kept.id)),
        participants: [
          { userId: alice.id, amount: 5 },
          { userId: carol.id, amount: -5 },
        ],
      });
      const removed = await t.getRule(kept.id);
      assert.deepEqual(
        [removed.status, removed.templateUserIds.sort()],
        ['ACTIVE', [alice.id, carol.id].sort()],
      );
      await t.setNext(removed.id, '2026-01-02');
      assert.equal(
        (await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') })).created,
        1,
      );

      // Sol's repro: Zed's account is removed straight from the database, then it is renamed.
      const gone = await withZeroShare(yan.id);
      const goneRule = await t.getRule(gone.id);
      await t.db.user.delete({ where: { id: yan.id } });
      await settle();
      notifiedUserIds.length = 0;
      await rename(gone.id, 'Rent only');
      await settle();
      const paused = await t.getRule(gone.id);
      assert.deepEqual(
        [paused.status, paused.statusReason, paused.templateUserIds],
        ['PAUSED', t.ACCOUNT_GONE_REASON, goneRule.templateUserIds],
      );
      assert.ok(paused.templateUserIds.includes(yan.id));
      assert.ok(notifiedUserIds.includes(alice.id), 'the creator is told');
      await t.setNext(paused.id, '2026-01-02');
      const tick = await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      assert.equal(tick.created, 0);
      assert.equal(await t.db.expense.count({ where: { recurringId: paused.id } }), 1);
      // Renaming it again keeps it paused and still records them.
      await rename(gone.id, 'Rent again');
      assert.deepEqual(await t.getRule(gone.id), {
        ...paused,
        nextOccurrenceDate: (await t.getRule(gone.id)).nextOccurrenceDate,
        nextOccurrenceAt: (await t.getRule(gone.id)).nextOccurrenceAt,
        updatedAt: (await t.getRule(gone.id)).updatedAt,
      });

      // A rule whose creator's account is gone stops instead.
      const byZed = await withZeroShare(zed.id, zed);
      const zedRule = await t.getRule(byZed.id);
      assert.equal(zedRule.createdById, zed.id);
      // Repeating an expense someone else added: it stays when Zed's account goes.
      const addedByAlice = await t.callerFor(alice).group.addOrEditExpense({
        ...(await t.editInput(byZed.id)),
        expenseId: undefined,
        recurrence: undefined,
      });
      await t.callerFor(zed).group.addOrEditExpense({
        ...(await t.editInput(addedByAlice.id)),
        recurrence: { frequency: 'WEEKLY', timezone: 'UTC' },
      });
      const zedsRepeat = await t.getRule(addedByAlice.id);
      assert.equal(zedsRepeat.createdById, zed.id);
      await t.db.user.delete({ where: { id: zed.id } });
      await rename(addedByAlice.id, 'Rent, Zed gone');
      const stopped = await t.getRule(addedByAlice.id);
      assert.deepEqual(
        [stopped.status, stopped.statusReason, stopped.templateUserIds],
        ['STOPPED', t.CREATOR_GONE_REASON, zedsRepeat.templateUserIds],
      );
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

const isDeadlock = (error: unknown) =>
  /40P01|deadlock detected/.test(
    error instanceof Error ? `${error.message} ${JSON.stringify(error.cause ?? '')}` : '',
  ) || '40P01' === (error as { meta?: { code?: string } } | undefined)?.meta?.code;

/**
 * Holds the first serializable transaction that runs a raw query matching `isHoldPoint` right
 * after that query, starts `contender`, waits until something is blocked on a lock, then lets the
 * held one go on. Returns how both ended, and every deadlock any transaction attempt hit.
 */
const whileHeldAfter = async <A, B>(
  t: Setup,
  isHoldPoint: (query: string, rows: unknown) => boolean,
  held: () => Promise<A>,
  contender: () => Promise<B>,
) => {
  type Transaction = (
    callback: (tx: Record<string | symbol, unknown>) => Promise<unknown>,
    options?: { isolationLevel?: string },
  ) => Promise<unknown>;
  const run = t.db.$transaction.bind(t.db) as unknown as Transaction;
  const deadlocks: unknown[] = [];
  let isHolding = false;
  let release: () => void = () => undefined;
  let reached: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  const isHeld = new Promise<void>((resolve) => (reached = resolve));
  const settle = <T>(promise: Promise<T>) =>
    promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );

  (t.db as unknown as { $transaction: Transaction }).$transaction = (callback, options) => {
    const attempt = run(async (tx) => {
      if (isHolding || 'Serializable' !== options?.isolationLevel) {
        return callback(tx);
      }
      const queryRaw = (tx.$queryRaw as (...args: unknown[]) => Promise<unknown>).bind(tx);
      const holdingQueryRaw = async (...args: unknown[]) => {
        const rows = await queryRaw(...args);
        const query = Array.isArray(args[0]) ? args[0].join('') : String(args[0]);
        if (!isHolding && isHoldPoint(query, rows)) {
          isHolding = true;
          reached();
          await released;
        }
        return rows;
      };
      return callback(
        new Proxy(tx, {
          get: (target, property) =>
            '$queryRaw' === property ? holdingQueryRaw : Reflect.get(target, property),
        }),
      );
    }, options);
    attempt.catch((error: unknown) => {
      if (isDeadlock(error)) {
        deadlocks.push(error);
      }
    });
    return attempt;
  };

  try {
    const holding = settle(held());
    await Promise.race([isHeld, holding.then(() => assert.fail('it ended without being held'))]);
    const contending = settle(contender());
    let waiting = false;
    for (let i = 0; 250 > i && !waiting; i++) {
      const rows = await t.db.$queryRaw<unknown[]>`
        SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      waiting = 0 < rows.length;
      if (!waiting) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    // Long enough for a lock cycle to be found (deadlock_timeout is 1s), had there been one.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    release();
    const [first, second] = await Promise.all([holding, contending]);
    assert.ok(waiting, 'the second one waits for a lock held by the first');
    return { held: first, contender: second, deadlocks };
  } finally {
    release();
    (t.db as unknown as { $transaction: Transaction }).$transaction = run;
  }
};

void test(
  'removing an account locks the rules of groups it owns first, so it never deadlocks with the runner',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const owner = await t.createUser('Owner');
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Flat', owner.id, [owner.id, alice.id, bob.id]);
      // The owner is neither in the expense nor set it up.
      const source = await t.addEqualExpense(alice, {
        groupId: group.id,
        amount: 100,
        userIds: [alice.id, bob.id],
        date: '2026-01-01',
        frequency: 'DAILY',
      });
      const rule = await t.getRule(source.id);
      assert.ok(!rule.templateUserIds.includes(owner.id) && rule.createdById !== owner.id);
      await t.setNext(rule.id, '2026-01-02');

      // The runner has the rule; the account delete waits for it instead of locking the group.
      const result = await whileHeldAfter(
        t,
        (query, rows) =>
          query.includes('SKIP LOCKED') &&
          Array.isArray(rows) &&
          rows.some((row: { id: number }) => row.id === rule.id),
        () => t.runSingleTick({ now: new Date('2026-01-02T01:00:00Z') }),
        () => t.deleteUserAccount(owner.id),
      );
      assert.deepEqual(result.deadlocks, []);
      assert.ok(result.held.ok && result.contender.ok, 'both finish');
      assert.equal(result.held.value.created, 1);
      assert.equal(await t.db.user.findUnique({ where: { id: owner.id } }), null);
      // The rule went with the group, and its creator is told.
      assert.equal(await t.db.recurringExpense.findUnique({ where: { id: rule.id } }), null);
      assert.deepEqual(
        result.contender.value.deletedGroups.map((g) => [
          g.name,
          g.recurringExpenses.map((r) => r.createdById),
        ]),
        [['Flat', [alice.id]]],
      );
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'removing an account and archiving its group at once never deadlock, with several rules',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const owner = await t.createUser('Owner');
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Flat', owner.id, [owner.id, alice.id, bob.id]);
      const lower = await t.getRule(
        (
          await t.addEqualExpense(alice, {
            groupId: group.id,
            amount: 100,
            userIds: [alice.id, bob.id],
            date: '2026-01-01',
            frequency: 'DAILY',
          })
        ).id,
      );
      const higher = await t.getRule(
        (
          await t.addEqualExpense(owner, {
            groupId: group.id,
            amount: 90,
            userIds: [owner.id, alice.id, bob.id],
            date: '2026-01-01',
            frequency: 'DAILY',
          })
        ).id,
      );
      assert.ok(lower.id < higher.id);
      // Only a group without balances can be archived.
      await t.db.groupBalance.deleteMany({ where: { groupId: group.id } });

      // The account delete has its rules and the account; the archive waits for the rules.
      const result = await whileHeldAfter(
        t,
        (query) => query.includes('"User"') && query.includes('FOR UPDATE'),
        () => t.deleteUserAccount(owner.id),
        () => t.callerFor(owner).group.archive({ groupId: group.id }),
      );
      assert.deepEqual(result.deadlocks, []);
      assert.ok(result.held.ok, 'the account is removed');
      assert.equal(await t.db.user.findUnique({ where: { id: owner.id } }), null);
      assert.equal(await t.db.group.findUnique({ where: { id: group.id } }), null);
      assert.equal(
        await t.db.recurringExpense.count({ where: { id: { in: [lower.id, higher.id] } } }),
        0,
      );
      // Removing the account (not anonymising it) takes the groups it created with it, so the
      // group was already gone by the time the archive could look at it.
      if (!result.contender.ok) {
        assert.ok(t.isTrpcError('NOT_FOUND')(result.contender.error));
      }
    } finally {
      await t.cleanUp();
    }
  },
);

void test(
  'removing an account that paid an older occurrence never deadlocks with deleting the rule',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    // Unique per run, as the test database is shared with the other files.
    const key = Math.floor(Math.random() * 1_000_000_000);
    const trigger = `hold_expense_delete_${key}`;
    try {
      const removed = await t.createUser('Removed');
      const alice = await t.createUser('Alice');
      const bob = await t.createUser('Bob');
      const group = await t.createGroup('Flat', bob.id, [removed.id, alice.id, bob.id]);
      const input = {
        groupId: group.id,
        paidBy: alice.id,
        name: 'Rent',
        category: 'rent',
        amount: 10,
        currency: 'USD',
        splitType: 'EQUAL' as const,
        participants: [
          { userId: alice.id, amount: 5 },
          { userId: bob.id, amount: -5 },
        ],
        expenseDate: new Date('2026-01-01T12:00:00Z'),
      };
      // Added by them, repeated by Alice; the second one is later paid by them, the third not.
      const source = await t.callerFor(removed).group.addOrEditExpense(input);
      await t.callerFor(alice).group.addOrEditExpense({
        ...input,
        expenseId: source.id,
        recurrence: { frequency: 'DAILY', timezone: 'UTC' },
      });
      const rule = await t.getRule(source.id);
      await t.setNext(rule.id, '2026-01-02');
      await t.runRecurringTick({ now: new Date('2026-01-02T01:00:00Z') });
      const [, second] = await t.occurrences(rule.id);
      assert.ok(second);
      await t.callerFor(alice).group.addOrEditExpense({
        ...input,
        expenseId: second.id,
        paidBy: removed.id,
        participants: [
          { userId: removed.id, amount: 5 },
          { userId: bob.id, amount: -5 },
        ],
      });
      await t.runRecurringTick({ now: new Date('2026-01-03T01:00:00Z') });
      const [, , third] = await t.occurrences(rule.id);
      assert.ok(third);
      await t.callerFor(bob).group.addOrEditExpense({ ...input, expenseId: third.id });
      const current = await t.getRule(source.id);
      assert.equal(current.templateExpenseId, third.id);
      assert.ok(!current.templateUserIds.includes(removed.id) && current.createdById === alice.id);

      // The account delete stops in its cascade at the occurrence they paid, until released.
      await t.db.$executeRawUnsafe(`
        CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.id = '${second.id}' THEN PERFORM pg_advisory_xact_lock(${key}); END IF;
          RETURN OLD;
        END $$`);
      await t.db.$executeRawUnsafe(
        `CREATE TRIGGER ${trigger} BEFORE DELETE ON "Expense" FOR EACH ROW EXECUTE FUNCTION ${trigger}()`,
      );

      type Transaction = (
        callback: (tx: { $executeRawUnsafe: (query: string) => Promise<unknown> }) => unknown,
        options?: object,
      ) => Promise<unknown>;
      const run = t.db.$transaction.bind(t.db) as unknown as Transaction;
      const deadlocks: unknown[] = [];
      (t.db as unknown as { $transaction: Transaction }).$transaction = (callback, options) => {
        const attempt = run(callback, options);
        attempt.catch((error: unknown) => {
          if (isDeadlock(error)) {
            deadlocks.push(error);
          }
        });
        return attempt;
      };
      let release: () => void = () => undefined;
      let reached: () => void = () => undefined;
      const released = new Promise<void>((resolve) => (release = resolve));
      const isReached = new Promise<void>((resolve) => (reached = resolve));
      const blocker = run(
        async (tx) => {
          await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${key})`);
          reached();
          await released;
        },
        { timeout: 30_000 },
      );
      const waitFor = async (like: string) => {
        for (let i = 0; 250 > i; i++) {
          const rows = await t.db.$queryRaw<unknown[]>`
            SELECT pid FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type IN ('Lock', 'Advisory')
              AND query LIKE ${like}`;
          if (rows.length) {
            return true;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      const settle = <T>(promise: Promise<T>) =>
        promise.then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error }),
        );

      try {
        await isReached;
        const removing = settle(t.deleteUserAccount(removed.id));
        assert.ok(await waitFor('%DELETE%User%'), 'the account delete is held in its cascade');
        const deleting = settle(t.callerFor(alice).recurring.delete({ ruleId: rule.id }));
        // It waits for the rule the account delete locked first, before touching any expense.
        const isWaiting = await waitFor('%RecurringExpense%FOR UPDATE%');
        // Long enough for a lock cycle to be found (deadlock_timeout is 1s), had there been one.
        await new Promise((resolve) => setTimeout(resolve, 1200));
        release();
        await blocker;
        const [account, ruleDelete] = await Promise.all([removing, deleting]);
        assert.deepEqual(deadlocks, []);
        assert.ok(account.ok, 'the account is removed');
        assert.ok(
          ruleDelete.ok,
          `the rule is deleted: ${String(!ruleDelete.ok && ruleDelete.error)}`,
        );
        assert.ok(isWaiting, 'the rule delete waits for the rule lock');
      } finally {
        release();
        await blocker.catch(() => undefined);
        (t.db as unknown as { $transaction: Transaction }).$transaction = run;
      }

      assert.equal(await t.db.user.findUnique({ where: { id: removed.id } }), null);
      assert.equal(await t.db.recurringExpense.findUnique({ where: { id: rule.id } }), null);
      // What it added or paid went with the account; the rest stays, no longer repeating.
      const left = await t.db.expense.findMany({ where: { groupId: group.id } });
      assert.deepEqual(
        left.map((e) => [e.id, e.recurringId]),
        [[third.id, null]],
      );
    } finally {
      await t.db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${trigger} ON "Expense"`);
      await t.db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${trigger}()`);
      await t.cleanUp();
    }
  },
);
