/**
 * Requests from clients that don't send `x-splitpro-features: multi-payer` (every app version
 * and web build so far) must never create a multi-payer expense or change the money of one, but
 * can still rename it, recategorise it, change its date or receipt.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import {
  CLIENT_FEATURES_HEADER,
  MULTI_PAYER_FEATURE,
  MULTI_PAYER_UPDATE_MESSAGE,
} from '~/utils/multiPayer';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to clean a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [{ db }, { appRouter }] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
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
  };
};

const rejectsWith = (promise: Promise<unknown>, message: string) =>
  assert.rejects(promise, (error: Error & { code?: string }) => {
    assert.equal(error.message, message);
    assert.equal(error.code, 'BAD_REQUEST');
    return true;
  });

void it('the API takes the client features from the request header only', async () => {
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  const { createTRPCContext } = await import('~/server/api/trpc');
  const contextFor = (headers: Record<string, string>) =>
    createTRPCContext({
      // The app's bearer path, so no cookie session is involved; the token matches nothing.
      req: { headers: { authorization: 'Bearer unknown', ...headers }, socket: {} },
      res: {},
    } as never);

  assert.deepEqual((await contextFor({ [CLIENT_FEATURES_HEADER]: 'multi-payer' })).clientFeatures, [
    MULTI_PAYER_FEATURE,
  ]);
  assert.deepEqual((await contextFor({})).clientFeatures, []);
  assert.deepEqual((await contextFor({ 'x-other': 'multi-payer' })).clientFeatures, []);
});

void it('an old app can neither create a multi-payer expense nor change its money, only rename it', async () => {
  const t = await setup();
  // Create: not in a group, not personally, and an unknown feature is not enough.
  await rejectsWith(
    t.oldApp().group.addOrEditExpense({ ...t.dinner, groupId: t.group.id }),
    MULTI_PAYER_UPDATE_MESSAGE,
  );
  await rejectsWith(t.oldApp().user.addOrEditExpense(t.dinner), MULTI_PAYER_UPDATE_MESSAGE);
  await rejectsWith(
    t.caller(t.ana, ['something-else']).user.addOrEditExpense(t.dinner),
    MULTI_PAYER_UPDATE_MESSAGE,
  );
  assert.equal(await t.db.expense.count({ where: { groupId: t.group.id } }), 0);
  assert.equal(
    await t.db.balance.count({ where: { userId: { in: t.people.map((p) => p.id) } } }),
    0,
  );

  // Change: what an old app sends is the stored rows, without payers, with one thing changed.
  const { id } = await t.addDinner();
  const before = await t.snapshot(id);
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
    // Who paid what, with nothing else changed.
    {
      payers: [
        { userId: t.ana.id, amount: 70 },
        { userId: t.ben.id, amount: 50 },
      ],
    },
  ];
  for (const change of changes) {
    // Ana, and Ben, a co-payer.
    for (const user of [t.ana, t.ben]) {
      await rejectsWith(
        t.oldApp(user).group.addOrEditExpense({ ...stored, ...change } as never),
        MULTI_PAYER_UPDATE_MESSAGE,
      );
    }
  }
  assert.deepEqual(await t.snapshot(id), before);

  // Rename, recategorise and redate: allowed, and no money moves.
  const expenseDate = new Date('2026-11-01T12:00:00Z');
  await t.oldApp(t.cy).group.addOrEditExpense({
    ...stored,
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
  assert.deepEqual({ ...after, meta: null }, { ...before, meta: null });
  await t.db.$disconnect();
});

void it('activity names everyone who paid, also to someone who paid nothing', async () => {
  const t = await setup();
  const { id } = await t.addDinner();
  await t.newApp().user.addOrEditExpense({
    ...t.dinner,
    name: 'Taxi',
    amount: 20,
    payers: undefined,
    participants: [
      { userId: t.ana.id, amount: 10 },
      { userId: t.cy.id, amount: -10 },
    ],
  });

  // Cy paid nothing towards either.
  const activity = await t.newApp(t.cy).user.getAllExpenses();
  const payersOf = (name: string) =>
    activity.find(({ expense }) => name === expense.name)!.expense.payers;
  assert.equal(activity.find(({ expense }) => 'Dinner' === expense.name)!.expenseId, id);
  assert.deepEqual(
    payersOf('Dinner')
      ?.map(({ userId, paid }) => [userId, paid])
      .sort(([a], [b]) => a! - b!),
    [
      [t.ana.id, 8000],
      [t.ben.id, 4000],
      [t.cy.id, 0],
      [t.dee.id, 0],
    ],
  );
  assert.equal(payersOf('Taxi'), null);
  await t.db.$disconnect();
});
