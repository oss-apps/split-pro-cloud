/**
 * Against Postgres: expenses saved as main computed them, then opened and saved again the way
 * the edit screen does (renamed, nothing else changed), keep every participant row and every
 * balance exactly. Random cases, seeded (FC_SEED); LEGACY_EDIT_RUNS sets how many.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';

import { storedByMain } from './helpers/legacyExpense';
import { FC_SEED } from './helpers/multiPayerArbitraries';
import { unitCaseArb } from './helpers/splitOracle';

const databaseUrl = process.env.TEST_DATABASE_URL;
const RUNS = Number(process.env.LEGACY_EDIT_RUNS ?? 150);

void test('expenses stored by main keep every cent and balance when saved again unchanged', async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [{ db }, { appRouter }, store, { MULTI_PAYER_FEATURE }] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
    import('~/store/addStore'),
    import('~/utils/multiPayer'),
  ]);
  const log = console.log;
  console.log = () => undefined;

  const suffix = `${Date.now()}-${Math.random()}`;
  const people: Awaited<ReturnType<typeof db.user.create>>[] = [];
  for (let i = 0; i < 8; i += 1) {
    people.push(
      await db.user.create({ data: { email: `legacy-${i}-${suffix}@example.com`, name: `P${i}` } }),
    );
  }
  const userIds = people.map((p) => p.id);
  const group = await db.group.create({
    data: { name: 'Legacy', publicId: `legacy-${suffix}`, userId: userIds[0]! },
  });
  await db.groupUser.createMany({ data: userIds.map((userId) => ({ groupId: group.id, userId })) });

  const caller = (userId: number, features: string[]) => {
    const user = people.find((p) => p.id === userId)!;
    return appRouter.createCaller({
      db,
      ip: 'test',
      clientFeatures: features,
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
      },
    } as never);
  };

  const snapshot = async (expenseId: string) => {
    const [rows, balances, groupBalances] = await Promise.all([
      db.expenseParticipant.findMany({ where: { expenseId }, orderBy: { userId: 'asc' } }),
      db.balance.findMany({
        where: { userId: { in: userIds } },
        orderBy: [{ userId: 'asc' }, { friendId: 'asc' }, { currency: 'asc' }],
      }),
      db.groupBalance.findMany({
        where: { groupId: group.id },
        orderBy: [{ userId: 'asc' }, { firendId: 'asc' }, { currency: 'asc' }],
      }),
    ]);
    return {
      rows: rows.map((r) => [r.userId, r.amount, r.paid]),
      balances: balances.map((b) => [b.userId, b.friendId, b.currency, b.amount]),
      groupBalances: groupBalances.map((b) => [b.userId, b.firendId, b.currency, b.amount]),
    };
  };

  let saved = 0;
  try {
    await fc.assert(
      fc.asyncProperty(
        unitCaseArb({ maxPeople: 8, maxAmount: 1_000_000 }),
        fc.nat(),
        fc.boolean(),
        async (generated, payerIndex, oldApp) => {
          const c = { ...generated, ids: userIds.slice(0, generated.ids.length) };
          const stored = storedByMain(c, payerIndex);
          if (!stored) {
            return;
          }
          // Saved by an app on main: the rows main computed, as main's server stored them.
          const { id } = (await caller(stored.payer.id, []).group.addOrEditExpense({
            groupId: group.id,
            name: 'Old',
            category: 'general',
            amount: c.amount / 100,
            currency: 'USD',
            splitType: c.type,
            paidBy: stored.payer.id,
            participants: stored.rows.map((r) => ({ userId: r.userId, amount: r.amount / 100 })),
          })) as { id: string };
          const before = await snapshot(id);
          assert.deepEqual(
            before.rows,
            [...stored.rows]
              .sort((a, b) => a.userId - b.userId)
              .map((r) => [r.userId, r.amount || 0, null]),
          );

          // Opened and saved again, renamed only, by a new or an old app.
          const details = await caller(stored.payer.id, []).user.getExpenseDetails({
            expenseId: id,
          });
          store.useAddExpenseStore.getState().actions.resetState();
          store.useAddExpenseStore.setState({
            ...store.getEditFormState(details as never),
            currentUser: stored.payer,
          });
          const state = store.useAddExpenseStore.getState();
          await caller(stored.payer.id, oldApp ? [] : [MULTI_PAYER_FEATURE]).group.addOrEditExpense(
            {
              groupId: group.id,
              expenseId: id,
              name: 'Renamed',
              category: state.category,
              amount: state.amount,
              currency: state.currency,
              splitType: state.splitType,
              paidBy: state.paidBy!.id,
              participants: store
                .getParticipantsToSave(state)
                .map((p) => ({ userId: p.id, amount: p.amount ?? 0 })),
            },
          );
          assert.deepEqual(await snapshot(id), before);
          assert.equal((await db.expense.findUniqueOrThrow({ where: { id } })).name, 'Renamed');
          saved += 1;
        },
      ),
      { seed: FC_SEED, numRuns: RUNS, includeErrorInReport: true },
    );
  } finally {
    console.log = log;
    await db.$disconnect();
  }
  console.info(`legacy edits: ${saved} expenses stored by main saved again, every cent kept`);
  assert.ok(saved > RUNS * 0.8);
});
