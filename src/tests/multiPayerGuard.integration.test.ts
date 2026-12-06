/**
 * Requests from clients that don't send `x-splitpro-features: multi-payer` (every app version
 * and web build so far) must never create a multi-payer expense or change the money of one, but
 * can still rename it, recategorise it, change its date or receipt. Also covers what even new
 * clients can't do yet: several payers on payments or repeating expenses.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CLIENT_FEATURES_HEADER,
  MULTI_PAYER_FEATURE,
  MULTI_PAYER_UPDATE_MESSAGE,
  formatPayerNames,
  parseClientFeatures,
} from '~/utils/multiPayer';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to clean a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [{ db }, { appRouter }, recurringService] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
    import('~/server/api/services/recurringService'),
  ]);
  const suffix = `${Date.now()}-${Math.random()}`;
  // One at a time, so user ids follow this order (Ana < Ben < Cy < Dee): tests can then tell an
  // order by amount from an order by id.
  const people: Awaited<ReturnType<typeof db.user.create>>[] = [];
  for (const name of ['Ana', 'Ben', 'Cy', 'Dee']) {
    people.push(
      await db.user.create({
        data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name },
      }),
    );
  }
  const [ana, ben, cy, dee] = people as [
    (typeof people)[number],
    (typeof people)[number],
    (typeof people)[number],
    (typeof people)[number],
  ];
  const group = await db.group.create({
    data: { name: 'Trip', publicId: `trip-${suffix}`, userId: ana.id },
  });
  await db.groupUser.createMany({
    data: people.map((p) => ({ groupId: group.id, userId: p.id })),
  });

  const caller = (user: (typeof people)[number], features: string[]) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      clientFeatures: features,
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
      },
    } as never);
  const newApp = (user = ana) => caller(user, [MULTI_PAYER_FEATURE]);
  const oldApp = (user = ana) => caller(user, []);

  /** Dinner 120.00: Ana paid 80, Ben 40, split equally among four. */
  const dinner = {
    name: 'Dinner',
    category: 'food',
    amount: 120,
    currency: 'USD',
    splitType: 'EQUAL' as const,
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
  };

  const snapshot = async (expenseId: string) => {
    const [expense, participants, balances, groupBalances] = await Promise.all([
      db.expense.findUniqueOrThrow({ where: { id: expenseId } }),
      db.expenseParticipant.findMany({ where: { expenseId }, orderBy: { userId: 'asc' } }),
      db.balance.findMany({
        where: { userId: { in: people.map((p) => p.id) } },
        orderBy: [{ userId: 'asc' }, { friendId: 'asc' }, { currency: 'asc' }],
      }),
      db.groupBalance.findMany({
        where: { groupId: group.id },
        orderBy: [{ userId: 'asc' }, { firendId: 'asc' }, { currency: 'asc' }],
      }),
    ]);
    return {
      money: {
        amount: expense.amount,
        currency: expense.currency,
        paidBy: expense.paidBy,
        splitType: expense.splitType,
      },
      participants: participants.map((p) => [p.userId, p.amount, p.paid]),
      balances: balances.map((b) => [b.userId, b.friendId, b.currency, b.amount]),
      groupBalances: groupBalances.map((b) => [b.userId, b.firendId, b.currency, b.amount]),
      meta: { name: expense.name, category: expense.category, date: expense.expenseDate },
    };
  };

  const addDinner = async () =>
    (await newApp().group.addOrEditExpense({ ...dinner, groupId: group.id })) as { id: string };

  return {
    db,
    people,
    ana,
    ben,
    cy,
    dee,
    group,
    dinner,
    newApp,
    oldApp,
    caller,
    snapshot,
    addDinner,
    recurringService,
  };
};

/** Rows in the order the snapshot reads them: by user id. */
const byUser = (rows: (number | null)[][]) => [...rows].sort((a, b) => a[0]! - b[0]!);

const rejectsWith = (promise: Promise<unknown>, message: string) =>
  assert.rejects(promise, (error: Error & { code?: string }) => {
    assert.equal(error.message, message);
    assert.equal(error.code, 'BAD_REQUEST');
    return true;
  });

void describe('the client features header', () => {
  void it('is read case-insensitively from a comma-separated list', () => {
    assert.equal(CLIENT_FEATURES_HEADER, 'x-splitpro-features');
    assert.deepEqual(parseClientFeatures(undefined), []);
    assert.deepEqual(parseClientFeatures(''), []);
    assert.deepEqual(parseClientFeatures('Multi-Payer'), ['multi-payer']);
    assert.deepEqual(parseClientFeatures(' other , multi-payer '), ['other', 'multi-payer']);
    assert.deepEqual(parseClientFeatures(['a', 'multi-payer']), ['a', 'multi-payer']);
  });

  void it('names payers for notifications', () => {
    assert.equal(formatPayerNames(['Ana']), 'Ana');
    assert.equal(formatPayerNames(['Ana', 'Ben']), 'Ana and Ben');
    assert.equal(formatPayerNames(['Ana', 'Ben', 'Cy']), 'Ana, Ben and 1 other');
    assert.equal(formatPayerNames(['Ana', 'Ben', 'Cy', 'Dee']), 'Ana, Ben and 2 others');
  });
});

void describe('the API context', () => {
  void it('takes the client features from the request header, and none without it', async () => {
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';
    const { createTRPCContext } = await import('~/server/api/trpc');
    const contextFor = (headers: Record<string, string>) =>
      createTRPCContext({
        // The app's bearer path, so no cookie session is involved; the token matches nothing.
        req: { headers: { authorization: 'Bearer unknown', ...headers }, socket: {} },
        res: {},
      } as never);

    assert.deepEqual(
      (await contextFor({ [CLIENT_FEATURES_HEADER]: 'multi-payer' })).clientFeatures,
      [MULTI_PAYER_FEATURE],
    );
    assert.deepEqual((await contextFor({})).clientFeatures, []);
    assert.deepEqual((await contextFor({ 'x-other': 'multi-payer' })).clientFeatures, []);
  });

  void it('treats a context without a feature list as an old client', async () => {
    const { getMultiPayerOptions } = await import('~/server/api/services/splitService');
    assert.equal(getMultiPayerOptions({}, {}).supportsMultiPayer, false);
    assert.equal(getMultiPayerOptions({}, { clientFeatures: [] }).supportsMultiPayer, false);
    assert.equal(
      getMultiPayerOptions({}, { clientFeatures: [MULTI_PAYER_FEATURE] }).supportsMultiPayer,
      true,
    );
  });
});

void describe('old app versions and multi-payer expenses', () => {
  void it('a new app saves who paid what and balances go through the largest payer', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    const s = await t.snapshot(id);

    assert.deepEqual(s.money, {
      amount: 12_000,
      currency: 'USD',
      paidBy: t.ana.id,
      splitType: 'EQUAL',
    });
    assert.deepEqual(
      s.participants,
      byUser([
        [t.ana.id, 5_000, 8_000],
        [t.ben.id, 1_000, 4_000],
        [t.cy.id, -3_000, 0],
        [t.dee.id, -3_000, 0],
      ]),
    );
    const balance = (u: number, f: number) =>
      s.balances.find(([userId, friendId]) => userId === u && friendId === f)?.[3];
    assert.equal(balance(t.ana.id, t.cy.id), 3_000); // Cy owes Ana 30
    assert.equal(balance(t.ana.id, t.dee.id), 3_000);
    assert.equal(balance(t.ana.id, t.ben.id), -1_000); // Ana owes Ben 10
    assert.equal(balance(t.ben.id, t.ana.id), 1_000);
    assert.equal(balance(t.cy.id, t.dee.id), undefined);
    assert.deepEqual(s.groupBalances, s.balances);
    await t.db.$disconnect();
  });

  void it('an old app cannot create one', async () => {
    const t = await setup();
    const before = await t.db.expense.count({ where: { groupId: t.group.id } });
    await rejectsWith(
      t.oldApp().group.addOrEditExpense({ ...t.dinner, groupId: t.group.id }),
      MULTI_PAYER_UPDATE_MESSAGE,
    );
    // Not as a personal expense either, and an unknown feature is not enough.
    await rejectsWith(t.oldApp().user.addOrEditExpense(t.dinner), MULTI_PAYER_UPDATE_MESSAGE);
    await rejectsWith(
      t.caller(t.ana, ['something-else']).user.addOrEditExpense(t.dinner),
      MULTI_PAYER_UPDATE_MESSAGE,
    );
    assert.equal(await t.db.expense.count({ where: { groupId: t.group.id } }), before);
    assert.equal(
      await t.db.balance.count({ where: { userId: { in: t.people.map((p) => p.id) } } }),
      0,
    );
    await t.db.$disconnect();
  });

  void it('an old app cannot change its amount, split, people, payer or currency', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    const before = await t.snapshot(id);
    // What an old app sends: the stored rows, without payers, with one thing changed.
    const stored = { ...t.dinner, payers: undefined, expenseId: id, groupId: t.group.id };
    const changes = [
      {
        amount: 121,
        participants: [...t.dinner.participants.slice(0, 3), { userId: t.dee.id, amount: -31 }],
      },
      { splitType: 'EXACT' as const },
      { splitType: 'SHARE' as const },
      {
        participants: [
          { userId: t.ana.id, amount: 80 },
          { userId: t.ben.id, amount: -40 },
          { userId: t.cy.id, amount: -40 },
        ],
      },
      // The old app's own single-payer reading: Ana paid all 120, everyone owes 30.
      {
        participants: [
          { userId: t.ana.id, amount: 90 },
          { userId: t.ben.id, amount: -30 },
          { userId: t.cy.id, amount: -30 },
          { userId: t.dee.id, amount: -30 },
        ],
      },
      { paidBy: t.ben.id },
      { currency: 'EUR' },
      { amount: -120 },
    ];
    for (const change of changes) {
      await rejectsWith(
        t.oldApp().group.addOrEditExpense({ ...stored, ...change }),
        MULTI_PAYER_UPDATE_MESSAGE,
      );
      // Ben, a co-payer, on an old app too.
      await rejectsWith(
        t.oldApp(t.ben).group.addOrEditExpense({ ...stored, ...change }),
        MULTI_PAYER_UPDATE_MESSAGE,
      );
    }
    assert.deepEqual(await t.snapshot(id), before);
    await t.db.$disconnect();
  });

  void it('a client without the header cannot change who paid, even with nothing else changed', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    const before = await t.snapshot(id);
    await rejectsWith(
      t.oldApp().group.addOrEditExpense({
        ...t.dinner,
        expenseId: id,
        groupId: t.group.id,
        payers: [
          { userId: t.ana.id, amount: 70 },
          { userId: t.ben.id, amount: 50 },
        ],
      }),
      MULTI_PAYER_UPDATE_MESSAGE,
    );
    assert.deepEqual(await t.snapshot(id), before);
    await t.db.$disconnect();
  });

  void it('an old app can still rename it, recategorise it and change its date', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    const before = await t.snapshot(id);
    const expenseDate = new Date('2026-11-01T12:00:00Z');
    const renamed = await t.oldApp(t.cy).group.addOrEditExpense({
      ...t.dinner,
      payers: undefined,
      expenseId: id,
      groupId: t.group.id,
      name: 'Team dinner',
      category: 'entertainment',
      expenseDate,
    });
    const after = await t.snapshot(id);
    assert.deepEqual(after.meta, {
      name: 'Team dinner',
      category: 'entertainment',
      date: expenseDate,
    });
    assert.deepEqual(renamed, { id });
    // Who paid what, the rows and every balance are untouched.
    assert.deepEqual({ ...after, meta: null }, { ...before, meta: null });
    await t.db.$disconnect();
  });

  void it('an old app can still send a personal payment in any shape, as before', async () => {
    const t = await setup();
    // Older apps sent zeros; the server always stored the canonical shape.
    const { id } = (await t.oldApp(t.cy).user.addOrEditExpense({
      name: 'Settle up',
      category: 'general',
      amount: 25,
      currency: 'USD',
      splitType: 'SETTLEMENT',
      paidBy: t.cy.id,
      participants: [
        { userId: t.cy.id, amount: 0 },
        { userId: t.ana.id, amount: 0 },
      ],
    })) as { id: string };
    const s = await t.snapshot(id);
    assert.deepEqual(
      s.participants,
      byUser([
        [t.cy.id, 2_500, null],
        [t.ana.id, -2_500, null],
      ]),
    );
    await t.db.$disconnect();
  });

  void it('an old app still edits single-payer expenses as before', async () => {
    const t = await setup();
    const single = {
      ...t.dinner,
      payers: undefined,
      participants: [
        { userId: t.ana.id, amount: 90 },
        { userId: t.ben.id, amount: -30 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
    };
    const { id } = (await t
      .oldApp()
      .group.addOrEditExpense({ ...single, groupId: t.group.id })) as {
      id: string;
    };
    await t.oldApp().group.addOrEditExpense({
      ...single,
      groupId: t.group.id,
      expenseId: id,
      amount: 40,
      participants: [
        { userId: t.ana.id, amount: 30 },
        { userId: t.ben.id, amount: -10 },
        { userId: t.cy.id, amount: -10 },
        { userId: t.dee.id, amount: -10 },
      ],
    });
    const s = await t.snapshot(id);
    assert.equal(s.money.amount, 4_000);
    assert.ok(s.participants.every(([, , paid]) => null === paid));
    await t.db.$disconnect();
  });
});

void describe('what new apps can do with several payers', () => {
  void it('turn it back into a single-payer expense', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      payers: undefined,
      expenseId: id,
      groupId: t.group.id,
      participants: [
        { userId: t.ana.id, amount: 90 },
        { userId: t.ben.id, amount: -30 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
    });
    const s = await t.snapshot(id);
    assert.deepEqual(
      s.participants,
      byUser([
        [t.ana.id, 9_000, null],
        [t.ben.id, -3_000, null],
        [t.cy.id, -3_000, null],
        [t.dee.id, -3_000, null],
      ]),
    );
    const balance = (u: number, f: number) =>
      s.balances.find(([userId, friendId]) => userId === u && friendId === f)?.[3];
    assert.equal(balance(t.ana.id, t.ben.id), 3_000);
    await t.db.$disconnect();
  });

  void it('change only who paid what: the balances move, the shares stay', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      expenseId: id,
      groupId: t.group.id,
      paidBy: t.ben.id,
      participants: [
        { userId: t.ana.id, amount: 10 },
        { userId: t.ben.id, amount: 50 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
      payers: [
        { userId: t.ana.id, amount: 40 },
        { userId: t.ben.id, amount: 80 },
      ],
    });
    const s = await t.snapshot(id);
    assert.equal(s.money.paidBy, t.ben.id);
    const balance = (u: number, f: number) =>
      s.balances.find(([userId, friendId]) => userId === u && friendId === f)?.[3];
    assert.equal(balance(t.ben.id, t.ana.id), -1_000);
    assert.equal(balance(t.ben.id, t.cy.id), 3_000);
    assert.equal(balance(t.ana.id, t.cy.id), 0);
    await t.db.$disconnect();
  });

  void it('change who paid and the shares while every net stays the same', async () => {
    // Ana paid 80 owing 30, Ben 40 owing 30 (nets +50 and +10). Now Ana paid 60 owing 10 and
    // Ben 60 owing 50: the same nets, the same paidBy (a tie goes to Ana, the lower id), so
    // the balances don't move, but who paid what does and must be saved.
    const t = await setup();
    const { id } = await t.addDinner();
    const before = await t.snapshot(id);
    await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      splitType: 'EXACT',
      expenseId: id,
      groupId: t.group.id,
      payers: [
        { userId: t.ana.id, amount: 60 },
        { userId: t.ben.id, amount: 60 },
      ],
    });
    const after = await t.snapshot(id);
    assert.deepEqual(
      after.participants,
      byUser([
        [t.ana.id, 5_000, 6_000],
        [t.ben.id, 1_000, 6_000],
        [t.cy.id, -3_000, 0],
        [t.dee.id, -3_000, 0],
      ]),
    );
    assert.equal(after.money.splitType, 'EXACT');
    assert.deepEqual(after.balances, before.balances);
    await t.db.$disconnect();
  });

  void it('turn it into a single-payer expense with the same nets', async () => {
    // Ana paid 90 owing 30 (+60), Ben paid 30 owing 30 (0), Cy and Dee owe 30. Then: Ana paid
    // all 120 owing 60 (+60), Ben owes nothing (0). Same nets, so only `paid` changes.
    const t = await setup();
    const multi = {
      ...t.dinner,
      splitType: 'EXACT' as const,
      groupId: t.group.id,
      participants: [
        { userId: t.ana.id, amount: 60 },
        { userId: t.ben.id, amount: 0 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
      payers: [
        { userId: t.ana.id, amount: 90 },
        { userId: t.ben.id, amount: 30 },
      ],
    };
    const { id } = (await t.newApp().group.addOrEditExpense(multi)) as { id: string };
    await t.newApp().group.addOrEditExpense({ ...multi, payers: undefined, expenseId: id });
    const s = await t.snapshot(id);
    assert.ok(s.participants.every(([, , paid]) => null === paid));
    await t.db.$disconnect();
  });

  void it('refuse invalid payers even when nothing else changes', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    const before = await t.snapshot(id);
    await rejectsWith(
      t.newApp().group.addOrEditExpense({
        ...t.dinner,
        expenseId: id,
        groupId: t.group.id,
        name: 'Renamed',
        payers: [
          { userId: t.ana.id, amount: 80 },
          { userId: t.ben.id, amount: 39.99 },
        ],
      }),
      'Paid amounts must add up to the expense amount',
    );
    assert.deepEqual(await t.snapshot(id), before);
    await t.db.$disconnect();
  });

  void it('refuse payers that do not add up, a wrong paidBy, payments and repeats', async () => {
    const t = await setup();
    const save = (body: Record<string, unknown>) =>
      t.newApp().group.addOrEditExpense({ ...t.dinner, groupId: t.group.id, ...body } as never);

    await rejectsWith(
      save({
        payers: [
          { userId: t.ana.id, amount: 80 },
          { userId: t.ben.id, amount: 39.99 },
        ],
      }),
      'Paid amounts must add up to the expense amount',
    );
    await rejectsWith(save({ paidBy: t.ben.id }), 'The payer must be whoever paid the most');
    await rejectsWith(
      save({ payers: [...t.dinner.payers, { userId: 999_999_999, amount: 0 }] }),
      'Every payer must be part of the expense',
    );
    await rejectsWith(
      save({
        participants: [...t.dinner.participants.slice(0, 3), { userId: t.dee.id, amount: -30.01 }],
      }),
      'Participant amounts must add up to the expense amount',
    );
    // Someone owing more than the whole amount on an equal split.
    await rejectsWith(
      save({
        participants: [
          { userId: t.ana.id, amount: 80 },
          { userId: t.ben.id, amount: 160 },
          { userId: t.cy.id, amount: -200 },
          { userId: t.dee.id, amount: -40 },
        ],
      }),
      'Participant amounts do not match the expense amount',
    );
    await rejectsWith(
      save({ recurrence: { frequency: 'MONTHLY', timezone: 'UTC' } }),
      'Repeating expenses can only have one payer for now',
    );
    await rejectsWith(
      t.newApp().user.addOrEditExpense({
        ...t.dinner,
        splitType: 'SETTLEMENT',
        participants: [
          { userId: t.ana.id, amount: 120 },
          { userId: t.ben.id, amount: -120 },
        ],
        payers: [
          { userId: t.ana.id, amount: 80 },
          { userId: t.ben.id, amount: 40 },
        ],
      }),
      'A payment has only one payer',
    );
    assert.equal(await t.db.expense.count({ where: { groupId: t.group.id } }), 0);
    await t.db.$disconnect();
  });

  void it('do not make a repeating expense multi-payer, or a multi-payer one repeat', async () => {
    const t = await setup();
    const single = {
      ...t.dinner,
      payers: undefined,
      groupId: t.group.id,
      participants: [
        { userId: t.ana.id, amount: 90 },
        { userId: t.ben.id, amount: -30 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
    };
    const repeating = (await t.newApp().group.addOrEditExpense({
      ...single,
      recurrence: { frequency: 'MONTHLY', timezone: 'UTC' },
    })) as { id: string };
    const before = await t.snapshot(repeating.id);
    await rejectsWith(
      t
        .newApp()
        .group.addOrEditExpense({ ...t.dinner, groupId: t.group.id, expenseId: repeating.id }),
      'Repeating expenses can only have one payer for now',
    );
    assert.deepEqual(await t.snapshot(repeating.id), before);

    const { id } = await t.addDinner();
    const beforeDinner = await t.snapshot(id);
    await rejectsWith(
      t.newApp().group.addOrEditExpense({
        ...t.dinner,
        groupId: t.group.id,
        expenseId: id,
        recurrence: { frequency: 'WEEKLY', timezone: 'UTC' },
      }),
      'Repeating expenses can only have one payer for now',
    );
    assert.deepEqual(await t.snapshot(id), beforeDinner);
    await t.db.$disconnect();
  });

  void it('a repeating rule whose template somehow has several payers pauses instead of copying', async () => {
    const t = await setup();
    const repeating = (await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      payers: undefined,
      groupId: t.group.id,
      participants: [
        { userId: t.ana.id, amount: 90 },
        { userId: t.ben.id, amount: -30 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
      recurrence: { frequency: 'MONTHLY', timezone: 'UTC' },
    })) as { id: string; recurringId: number };
    // One row with a paid amount is enough.
    await t.db.expenseParticipant.update({
      where: { expenseId_userId: { expenseId: repeating.id, userId: t.dee.id } },
      data: { paid: 0 },
    });
    const rule = await t.db.recurringExpense.findUniqueOrThrow({
      where: { id: repeating.recurringId },
    });
    const check = await t.db.$transaction((tx) => t.recurringService.checkRule(tx, rule));
    assert.equal(check.problem?.status, 'PAUSED');
    assert.equal(check.problem?.reason, "Expenses paid by several people can't repeat yet");
    // Put the rows back, so the database reconciles again.
    await t.db.expenseParticipant.updateMany({
      where: { expenseId: repeating.id },
      data: { paid: null },
    });
    await t.db.$disconnect();
  });

  void it('deleting it reverts every balance exactly', async () => {
    const t = await setup();
    const { id } = await t.addDinner();
    await t.newApp(t.cy).user.deleteExpense({ expenseId: id });
    const s = await t.snapshot(id);
    assert.ok(s.balances.every(([, , , amount]) => 0 === amount));
    assert.ok(s.groupBalances.every(([, , , amount]) => 0 === amount));
    await t.db.$disconnect();
  });
});

void describe('notifications for several payers', () => {
  void it('name the payers, largest first: "Ana and Ben paid …"', async () => {
    const t = await setup();
    const { expo } = await import('~/server/expoPush');
    const sent: { to: string | string[]; body?: string }[] = [];
    expo.sendPushNotificationsAsync = async (messages) => {
      sent.push(...messages);
      return messages.map((_, index) => ({ status: 'ok' as const, id: `receipt-${index}` }));
    };
    const token = `ExponentPushToken[cy-${Date.now()}-${Math.random()}]`;
    await t.newApp(t.cy).user.registerPushToken({ token, platform: 'ios' });
    const until = async (check: () => boolean) => {
      const deadline = Date.now() + 5_000;
      while (!check()) {
        assert.ok(Date.now() < deadline, 'Timed out waiting for the notification');
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    const bodiesForCy = () => sent.filter((m) => m.to === token).map((m) => m.body);

    // Ben paid more than Ana here, so he is named first although Ana's id is lower; Ana added it.
    await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      groupId: t.group.id,
      paidBy: t.ben.id,
      participants: [
        { userId: t.ana.id, amount: 10 },
        { userId: t.ben.id, amount: 50 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
      payers: [
        { userId: t.ana.id, amount: 40 },
        { userId: t.ben.id, amount: 80 },
      ],
    });
    await until(() => 1 === bodiesForCy().length);
    assert.deepEqual(bodiesForCy(), ['Ben and Ana paid  USD 120 for Dinner']);

    // Three payers, all tied: the tie goes to the lowest user id, named first.
    const [first, second] = [t.ana, t.ben, t.cy].sort((a, b) => a.id - b.id);
    await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      groupId: t.group.id,
      paidBy: first!.id,
      participants: [
        { userId: t.ana.id, amount: 10 },
        { userId: t.ben.id, amount: 10 },
        { userId: t.cy.id, amount: 10 },
        { userId: t.dee.id, amount: -30 },
      ],
      payers: [
        { userId: t.ana.id, amount: 40 },
        { userId: t.ben.id, amount: 40 },
        { userId: t.cy.id, amount: 40 },
      ],
    });
    await until(() => 2 === bodiesForCy().length);
    assert.equal(
      bodiesForCy()[1],
      `${first!.name}, ${second!.name} and 1 other paid  USD 120 for Dinner`,
    );

    // A deleted account that paid has no name or email left.
    await t.db.user.update({ where: { id: t.ben.id }, data: { name: null, email: null } });
    await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      groupId: t.group.id,
    });
    await until(() => 3 === bodiesForCy().length);
    assert.equal(bodiesForCy()[2], 'Ana and Someone paid  USD 120 for Dinner');

    // A single payer reads exactly as before.
    await t.newApp().group.addOrEditExpense({
      ...t.dinner,
      payers: undefined,
      groupId: t.group.id,
      participants: [
        { userId: t.ana.id, amount: 90 },
        { userId: t.ben.id, amount: -30 },
        { userId: t.cy.id, amount: -30 },
        { userId: t.dee.id, amount: -30 },
      ],
    });
    await until(() => 4 === bodiesForCy().length);
    assert.equal(bodiesForCy()[3], 'Ana paid  USD 120 for Dinner');
    await t.db.$disconnect();
  });
});
