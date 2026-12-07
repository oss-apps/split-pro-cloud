/**
 * Groups are archived, never deleted: archiving hides a settled group from lists and pickers and
 * makes it read-only, and erases nothing, so every balance stays explained.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

type Person = { id: number; name: string | null; email: string | null };

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.NEXTAUTH_SECRET ??= 'group-archive-test-secret';
  const [
    { db },
    { appRouter },
    { reconcileBalances },
    accountDeletion,
    archive,
    recurring,
    { UNRESTORABLE_SETTLEMENT_MESSAGE },
  ] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
    import('~/scripts/balanceReconcile'),
    import('~/server/api/services/accountDeletion'),
    import('~/server/api/services/groupArchive'),
    import('~/server/api/services/recurringService'),
    import('~/server/api/services/balanceProjection'),
  ]);
  const suffix = `${Date.now()}-${Math.random()}`;
  const createUser = (name: string) =>
    db.user.create({ data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name } });
  const ana = await createUser('Ana');
  const ben = await createUser('Ben');
  const cy = await createUser('Cy');
  const caller = (user: Person) =>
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
  const expense = (payer: Person, other: Person, amount: number, splitType = 'EQUAL') =>
    caller(payer).group.addOrEditExpense({
      groupId: group.id,
      name: 'SETTLEMENT' === splitType ? 'Settle up' : 'Dinner',
      category: 'food',
      amount,
      currency: 'USD',
      splitType: splitType as 'EQUAL' | 'SETTLEMENT',
      paidBy: payer.id,
      participants:
        'SETTLEMENT' === splitType
          ? [
              { userId: payer.id, amount },
              { userId: other.id, amount: -amount },
            ]
          : [
              { userId: payer.id, amount: amount / 2 },
              { userId: other.id, amount: -amount / 2 },
            ],
    });
  /** Ana pays 40 for both, Ben pays her back in the group: settled, with history. */
  const settledHistory = async () => {
    const dinner = await expense(ana, ben, 40);
    await expense(ben, ana, 20, 'SETTLEMENT');
    return dinner;
  };
  const ids = new Set([ana.id, ben.id, cy.id]);
  const mismatches = async () =>
    (await reconcileBalances(db, { limit: null })).mismatches.filter(
      (m) => ids.has(m.userId) && ids.has(m.friendId),
    );
  const snapshot = async () => ({
    balances: await db.balance.findMany({
      where: { userId: { in: [...ids] } },
      orderBy: [{ userId: 'asc' }, { friendId: 'asc' }, { currency: 'asc' }],
      select: { userId: true, friendId: true, currency: true, amount: true },
    }),
    groupBalances: await db.groupBalance.findMany({
      where: { groupId: group.id },
      orderBy: [{ userId: 'asc' }, { firendId: 'asc' }],
      select: { userId: true, firendId: true, amount: true },
    }),
    expenses: await db.expense.count({ where: { groupId: group.id } }),
  });
  const listed = async (user: Person) => ({
    picker: (await caller(user).group.getAllGroups()).map((g) => g.groupId),
    list: (await caller(user).group.getAllGroupsWithBalances()).map((g) => g.id),
    archived: (await caller(user).group.getAllGroupsWithBalances({ archived: true })).map(
      (g) => g.id,
    ),
  });
  return {
    db,
    ana,
    ben,
    cy,
    caller,
    group,
    expense,
    settledHistory,
    mismatches,
    snapshot,
    listed,
    accountDeletion,
    archive,
    recurring,
    suffix,
    UNRESTORABLE_SETTLEMENT_MESSAGE,
  };
};

void test(
  'any member archives a settled group: hidden from lists and pickers, nothing changes, and unarchiving brings it back',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      await t.settledHistory();
      const before = await t.snapshot();
      assert.deepEqual(await t.listed(t.ben), {
        picker: [t.group.id],
        list: [t.group.id],
        archived: [],
      });

      // Ben isn't the creator
      assert.deepEqual(await t.caller(t.ben).group.archive({ groupId: t.group.id }), {
        archived: true,
      });
      const archived = await t.caller(t.ana).group.getGroupDetails({ groupId: t.group.id });
      assert.ok(archived?.archivedAt);
      assert.equal(archived.archivedBy?.id, t.ben.id);
      for (const user of [t.ana, t.ben]) {
        assert.deepEqual(await t.listed(user), { picker: [], list: [], archived: [t.group.id] });
      }
      // Archiving again changes nothing
      assert.deepEqual(await t.caller(t.ana).group.archive({ groupId: t.group.id }), {
        archived: false,
      });
      assert.deepEqual(await t.snapshot(), before);
      assert.deepEqual(await t.mismatches(), []);

      await t.caller(t.ana).group.unarchive({ groupId: t.group.id });
      const restored = await t.caller(t.ana).group.getGroupDetails({ groupId: t.group.id });
      assert.equal(restored?.archivedAt, null);
      assert.deepEqual(await t.listed(t.ana), {
        picker: [t.group.id],
        list: [t.group.id],
        archived: [],
      });
      assert.deepEqual(await t.snapshot(), before);
    } finally {
      await t.db.$disconnect();
    }
  },
);

void test('a group with balances to settle is not archived', { skip: !databaseUrl }, async () => {
  const t = await setup();
  try {
    await t.expense(t.ana, t.ben, 40);
    await assert.rejects(t.caller(t.ben).group.archive({ groupId: t.group.id }), {
      message: t.archive.ARCHIVE_UNSETTLED_MESSAGE,
    });
    assert.equal(
      (await t.db.group.findUniqueOrThrow({ where: { id: t.group.id } })).archivedAt,
      null,
    );
  } finally {
    await t.db.$disconnect();
  }
});

void test('an archived group is read-only, except leaving it', { skip: !databaseUrl }, async () => {
  const t = await setup();
  try {
    const dinner = await t.settledHistory();
    await t.db.groupUser.create({ data: { groupId: t.group.id, userId: t.cy.id } });
    await t.caller(t.ana).group.archive({ groupId: t.group.id });
    const before = await t.snapshot();
    const refused = { message: t.archive.ARCHIVED_GROUP_MESSAGE };

    await assert.rejects(t.expense(t.ana, t.ben, 10), refused);
    // Even a rename
    await assert.rejects(
      t.caller(t.ana).group.addOrEditExpense({
        groupId: t.group.id,
        expenseId: dinner.id,
        name: 'Renamed',
        category: 'food',
        amount: 40,
        currency: 'USD',
        splitType: 'EQUAL',
        paidBy: t.ana.id,
        participants: [
          { userId: t.ana.id, amount: 20 },
          { userId: t.ben.id, amount: -20 },
        ],
      }),
      refused,
    );
    await assert.rejects(t.caller(t.ana).user.deleteExpense({ expenseId: dinner.id }), refused);
    await assert.rejects(
      t.caller(t.ana).group.addMembers({ groupId: t.group.id, userIds: [t.cy.id] }),
      refused,
    );
    await assert.rejects(
      t.caller(t.ana).group.setDefaultSplit({ groupId: t.group.id, split: null }),
      refused,
    );
    const outsider = await t.db.user.create({
      data: { email: `dee-${t.suffix}@example.com`, name: 'Dee' },
    });
    await assert.rejects(
      t.caller(outsider).group.joinGroup({ groupId: t.group.publicId }),
      refused,
    );

    assert.deepEqual(await t.snapshot(), before);
    assert.equal(
      (await t.db.expense.findUniqueOrThrow({ where: { id: dinner.id } })).name,
      'Dinner',
    );

    // Leaving doesn't change the group's expenses, so it still works
    await t.caller(t.cy).group.leaveGroup({ groupId: t.group.id });
    assert.equal(await t.db.groupUser.count({ where: { groupId: t.group.id } }), 2);
    assert.deepEqual(await t.mismatches(), []);
  } finally {
    await t.db.$disconnect();
  }
});

void test(
  'the delete call of older apps archives, so no group or expense is erased',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      await t.settledHistory();
      const before = await t.snapshot();
      const result = await t.caller(t.ana).group.delete({ groupId: t.group.id });
      assert.equal(result.id, t.group.id);
      assert.ok(result.archivedAt);
      // Tapped twice
      await t.caller(t.ana).group.delete({ groupId: t.group.id });

      assert.deepEqual(await t.snapshot(), before);
      assert.equal(before.expenses, 2);
      assert.deepEqual(await t.listed(t.ben), { picker: [], list: [], archived: [t.group.id] });
      assert.deepEqual(await t.mismatches(), []);
      // Still refused when not settled
      const other = await t.db.group.create({
        data: { name: 'Other', publicId: `other-${t.suffix}`, userId: t.ana.id },
      });
      await t.db.groupUser.createMany({
        data: [t.ana, t.ben].map((p) => ({ groupId: other.id, userId: p.id })),
      });
      await t.caller(t.ana).group.addOrEditExpense({
        groupId: other.id,
        name: 'Taxi',
        category: 'general',
        amount: 10,
        currency: 'USD',
        splitType: 'EQUAL',
        paidBy: t.ana.id,
        participants: [
          { userId: t.ana.id, amount: 5 },
          { userId: t.ben.id, amount: -5 },
        ],
      });
      await assert.rejects(t.caller(t.ana).group.delete({ groupId: other.id }), {
        message: t.archive.ARCHIVE_UNSETTLED_MESSAGE,
      });
    } finally {
      await t.db.$disconnect();
    }
  },
);

void test(
  'archiving pauses the group repeating expenses, and they stay paused until it is unarchived',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const repeating = await t.caller(t.ana).group.addOrEditExpense({
        groupId: t.group.id,
        name: 'Rent',
        category: 'general',
        amount: 40,
        currency: 'USD',
        splitType: 'EQUAL',
        paidBy: t.ana.id,
        participants: [
          { userId: t.ana.id, amount: 20 },
          { userId: t.ben.id, amount: -20 },
        ],
        expenseDate: new Date('2026-01-01T12:00:00Z'),
        recurrence: { frequency: 'MONTHLY', timezone: 'UTC' },
      });
      await t.expense(t.ben, t.ana, 20, 'SETTLEMENT');
      const { recurringId } = await t.db.expense.findUniqueOrThrow({
        where: { id: repeating.id },
      });
      assert.ok(recurringId);

      await t.caller(t.ana).group.archive({ groupId: t.group.id });
      const rule = await t.db.recurringExpense.findUniqueOrThrow({ where: { id: recurringId } });
      assert.deepEqual(
        [rule.status, rule.statusReason],
        ['PAUSED', t.recurring.GROUP_ARCHIVED_REASON],
      );
      // While archived, its rules can't be resumed, paused again (which would replace the reason)
      // or deleted (which would unlink its expenses)
      for (const change of [
        () => t.caller(t.ana).recurring.setPaused({ ruleId: recurringId, paused: false }),
        () => t.caller(t.ana).recurring.setPaused({ ruleId: recurringId, paused: true }),
        () => t.caller(t.ana).recurring.delete({ ruleId: recurringId }),
      ]) {
        await assert.rejects(change(), { message: t.archive.ARCHIVED_GROUP_MESSAGE });
      }
      const kept = await t.db.recurringExpense.findUniqueOrThrow({ where: { id: recurringId } });
      assert.deepEqual(
        [kept.status, kept.statusReason],
        ['PAUSED', t.recurring.GROUP_ARCHIVED_REASON],
      );

      await t.caller(t.ana).group.unarchive({ groupId: t.group.id });
      await t.caller(t.ana).recurring.setPaused({ ruleId: recurringId, paused: false });
      assert.equal(
        (await t.db.recurringExpense.findUniqueOrThrow({ where: { id: recurringId } })).status,
        'ACTIVE',
      );
    } finally {
      await t.db.$disconnect();
    }
  },
);

void test(
  'deleting the account of the last member archives their settled group instead of deleting it',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      await t.settledHistory();
      await t.caller(t.ben).group.leaveGroup({ groupId: t.group.id });
      const before = await t.snapshot();
      const info = await t.accountDeletion.getAccountDeletionInfo(t.ana.id);
      assert.deepEqual(
        info.groups.map((g) => [g.id, g.willBeArchived, g.willBeDeleted]),
        [[t.group.id, true, false]],
      );

      const code = `code-${t.suffix}`;
      await t.db.verificationToken.create({
        data: {
          identifier: t.accountDeletion.deleteCodeIdentifier(t.ana.id),
          token: t.accountDeletion.hashDeleteCode(t.ana.id, code, process.env.NEXTAUTH_SECRET!),
          expires: new Date(Date.now() + 60_000),
        },
      });
      await t.accountDeletion.deleteAccount(t.ana.id, { code });

      const group = await t.db.group.findUniqueOrThrow({ where: { id: t.group.id } });
      assert.ok(group.archivedAt);
      assert.deepEqual(await t.snapshot(), before);
      assert.deepEqual(await t.mismatches(), []);
    } finally {
      await t.db.$disconnect();
    }
  },
);

void test(
  'a rule paused before archiving keeps its reason through archive and unarchive',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      const repeating = await t.caller(t.ana).group.addOrEditExpense({
        groupId: t.group.id,
        name: 'Rent',
        category: 'general',
        amount: 40,
        currency: 'USD',
        splitType: 'EQUAL',
        paidBy: t.ana.id,
        participants: [
          { userId: t.ana.id, amount: 20 },
          { userId: t.ben.id, amount: -20 },
        ],
        expenseDate: new Date('2026-01-01T12:00:00Z'),
        recurrence: { frequency: 'MONTHLY', timezone: 'UTC' },
      });
      await t.expense(t.ben, t.ana, 20, 'SETTLEMENT');
      const { recurringId } = await t.db.expense.findUniqueOrThrow({ where: { id: repeating.id } });
      assert.ok(recurringId);
      await t.caller(t.ana).recurring.setPaused({ ruleId: recurringId, paused: true });
      const reason = 'Paused by Ana';
      const reasonOf = async () =>
        (await t.db.recurringExpense.findUniqueOrThrow({ where: { id: recurringId } }))
          .statusReason;
      assert.equal(await reasonOf(), reason);

      await t.caller(t.ana).group.archive({ groupId: t.group.id });
      assert.equal(await reasonOf(), reason);
      await t.caller(t.ana).group.unarchive({ groupId: t.group.id });
      assert.equal(await reasonOf(), reason);
    } finally {
      await t.db.$disconnect();
    }
  },
);

void test(
  'a personal payment that settled a group which is now archived is neither deleted nor changed in amount',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      // Ana pays 40 for both in the group, Ben pays her back personally: the payment sets the
      // group balance aside, so the group is settled and can be archived
      await t.expense(t.ana, t.ben, 40);
      const pay = (name: string, amount: number, expenseId?: string) =>
        t.caller(t.ben).user.addOrEditExpense({
          expenseId,
          name,
          category: 'general',
          amount,
          currency: 'USD',
          splitType: 'SETTLEMENT',
          paidBy: t.ben.id,
          participants: [
            { userId: t.ben.id, amount },
            { userId: t.ana.id, amount: -amount },
          ],
        });
      const payment = await pay('Settle up', 20);
      assert.ok(
        0 < (await t.db.settlementAllocation.count({ where: { settlementExpenseId: payment.id } })),
      );
      await t.caller(t.ana).group.archive({ groupId: t.group.id });
      const before = await t.snapshot();
      const refused = { message: t.UNRESTORABLE_SETTLEMENT_MESSAGE };

      await assert.rejects(t.caller(t.ben).user.deleteExpense({ expenseId: payment.id }), refused);
      await assert.rejects(pay('Settle up', 10, payment.id), refused);
      // A rename doesn't touch any balance
      await pay('Paid back', 20, payment.id);

      assert.deepEqual(await t.snapshot(), before);
      assert.ok(before.groupBalances.every((b) => 0 === b.amount));
      assert.deepEqual(await t.mismatches(), []);
    } finally {
      await t.db.$disconnect();
    }
  },
);

void test(
  'writes racing an archive wait for it and are then refused',
  { skip: !databaseUrl },
  async () => {
    const t = await setup();
    try {
      await t.settledHistory();
      const outsider = await t.db.user.create({
        data: { email: `dee-${t.suffix}@example.com`, name: 'Dee' },
      });
      await t.db.friendship.createMany({
        data: [
          { userId: t.ana.id, friendId: t.cy.id },
          { userId: t.cy.id, friendId: t.ana.id },
        ],
      });

      // An archive that has locked and archived the group, and hasn't committed yet. It also
      // counts the writes waiting for its lock on its own connection: the writes hold every other
      // one in a small pool (CI has 5), so a query on `db` would wait for them forever.
      const settle = <T>(promise: Promise<T>) =>
        promise.then(
          () => undefined,
          (error: unknown) => (error as Error).message,
        );
      const WRITES = 4;
      const { promise: isLocked, resolve: locked } = Promise.withResolvers<void>();
      const { promise: started, resolve: start } = Promise.withResolvers<void>();
      const archiving = t.db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${t.group.id} FOR UPDATE`;
          await tx.group.update({
            where: { id: t.group.id },
            data: { archivedAt: new Date(), archivedById: t.ana.id },
          });
          locked();
          await started;
          let waiting = 0;
          for (let i = 0; 250 > i && waiting < WRITES; i++) {
            // A transaction keeps its first reading of the statistics views unless cleared
            await tx.$executeRaw`SELECT pg_stat_clear_snapshot()`;
            const rows = await tx.$queryRaw<{ count: bigint }[]>`
              SELECT count(*) AS count FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`;
            waiting = Number(rows[0]?.count ?? 0);
            if (waiting < WRITES) {
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
          }
          return waiting;
        },
        { timeout: 30_000 },
      );
      // However the test fails, the archive ends, so its connection and the writes are freed
      const archived = settle(archiving);
      await Promise.race([isLocked, archived]);

      const writes = [
        settle(t.caller(t.ana).group.addMembers({ groupId: t.group.id, userIds: [t.cy.id] })),
        settle(
          t.caller(t.ana).group.setDefaultSplit({
            groupId: t.group.id,
            split: { splitType: 'SHARE', shares: { [t.ana.id]: 1, [t.ben.id]: 2 } },
          }),
        ),
        settle(t.caller(outsider).group.joinGroup({ groupId: t.group.publicId })),
        settle(t.expense(t.ana, t.ben, 10)),
      ];
      assert.equal(writes.length, WRITES);
      start();
      // Every one is held by the archive's lock
      assert.equal(await archiving, WRITES, 'every write waits for the archive');
      await archived;

      assert.deepEqual(
        await Promise.all(writes),
        writes.map(() => t.archive.ARCHIVED_GROUP_MESSAGE),
      );
      const group = await t.db.group.findUniqueOrThrow({
        where: { id: t.group.id },
        include: { groupUsers: true },
      });
      assert.deepEqual(group.groupUsers.map((g) => g.userId).sort(), [t.ana.id, t.ben.id]);
      assert.equal(group.defaultSplitType, null);
      assert.equal(await t.db.expense.count({ where: { groupId: t.group.id } }), 2);
      assert.deepEqual(await t.mismatches(), []);
    } finally {
      await t.db.$disconnect();
    }
  },
);
