/**
 * Model-based test against a real Postgres. fast-check generates random sequences of operations
 * on a few people, two groups and two currencies, and runs them through the real tRPC API:
 * create, edit (one payer <-> several, amounts, split type, people, currency), rename, delete,
 * payments (personal ones that also clear group balances, and group ones), and old-app requests.
 *
 * A reference ledger keeps only the expenses as they should be stored (single-payer rows computed
 * with a frozen copy of main's code) and the group balances that personal payments set aside.
 * After every step the balances are recomputed from scratch from that ledger and must equal the
 * `Balance` and `GroupBalance` tables exactly, with every row mirrored; participant rows and
 * settlement allocations must match too. Single-payer expenses move balances like main always
 * has; multi-payer ones by the flows of the proved algorithm (proofs/multiPayerFlows/reference.ts).
 * At the end of each sequence the reconciler must find nothing wrong with these people.
 *
 * A second test runs data migration 1.1.0 on balances written the old way next to expenses the
 * new code saved before it ran.
 *
 * Seeded (FC_SEED) and shrunk on failure. MODEL_RUNS sets the number of sequences.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type SplitType } from '@prisma/client';
import fc from 'fast-check';

import { allocate } from '../../proofs/multiPayerFlows/reference';
import { NO_OTHER_PERSON_MESSAGE, isMissingOtherPerson } from '~/utils/splits';
import { legacyBalanceRows, legacyToBalancedParticipants } from './fixtures/legacySplit';
import { FC_SEED } from './helpers/multiPayerArbitraries';

const databaseUrl = process.env.TEST_DATABASE_URL;
const RUNS = Number(process.env.MODEL_RUNS ?? 200);
const MAX_STEPS = Number(process.env.MODEL_STEPS ?? 25);

const CURRENCIES = ['USD', 'EUR'] as const;
const SPLITS = ['EQUAL', 'PERCENTAGE', 'SHARE', 'EXACT', 'ADJUSTMENT'] as const;

/** An expense to save, in terms of positions in the people of its scope, resolved per run. */
const specArb = fc.record({
  peopleMask: fc.integer({ min: 1, max: 63 }),
  payerMask: fc.integer({ min: 0, max: 63 }),
  splitType: fc.constantFrom(...SPLITS),
  cents: fc.oneof(
    fc.integer({ min: 1, max: 500 }),
    fc.integer({ min: 1, max: 2_000_000 }),
    fc.constantFrom(1, 2, 3, 100, 12_000),
  ),
  refund: fc.integer({ min: 0, max: 5 }).map((n) => 0 === n),
  seeds: fc.array(fc.integer({ min: 0, max: 1_000 }), { minLength: 8, maxLength: 8 }),
  cuts: fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 5, maxLength: 5 }),
  explicitSinglePayer: fc.boolean(),
  currency: fc.constantFrom(...CURRENCIES),
});

const opArb = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({ kind: fc.constant('create' as const), scope: fc.nat(2), spec: specArb }),
  },
  {
    weight: 4,
    arbitrary: fc.record({ kind: fc.constant('edit' as const), target: fc.nat(), spec: specArb }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('rename' as const),
      target: fc.nat(),
      oldApp: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('oldAppEdit' as const),
      target: fc.nat(),
      spec: specArb,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('oldAppCreateMulti' as const),
      scope: fc.nat(2),
      spec: specArb,
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('delete' as const), target: fc.nat() }) },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('settle' as const),
      scope: fc.nat(2),
      a: fc.nat(),
      b: fc.nat(),
      currency: fc.constantFrom(...CURRENCIES),
      partial: fc.boolean(),
    }),
  },
  {
    // Pay a friend everything, for a pair with open group balances: clears those too.
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant('settleFriend' as const), pick: fc.nat() }),
  },
);

type Spec = typeof specArb extends fc.Arbitrary<infer T> ? T : never;

type Row = { userId: number; amount: number; paid: number | null };
type ModelExpense = {
  id: string;
  groupId: number | null;
  currency: string;
  paidBy: number;
  splitType: SplitType;
  amount: number;
  rows: Row[];
  deleted: boolean;
  name: string;
};
type Allocation = {
  groupId: number;
  currency: string;
  userId: number;
  friendId: number;
  amount: number;
};

/**
 * The balance rows an expense moves. One payer: main's rows. Several: debtors pay creditors
 * directly, as the proved reference allocates it.
 */
const referenceRows = (expense: ModelExpense) => {
  if (expense.rows.every((row) => null === row.paid)) {
    return legacyBalanceRows(expense.paidBy, expense.rows, 1);
  }
  const debtors = expense.rows.filter((row) => 0 > row.amount);
  const creditors = expense.rows.filter((row) => 0 < row.amount);
  const matrix = allocate(
    debtors.map((row) => BigInt(-row.amount)),
    creditors.map((row) => BigInt(row.amount)),
  );
  return debtors.flatMap((debtor, i) =>
    creditors.flatMap((creditor, j) => {
      const amount = Number(matrix[i]![j]!);
      return 0 === amount
        ? []
        : [
            { userId: creditor.userId, friendId: debtor.userId, amount },
            { userId: debtor.userId, friendId: creditor.userId, amount: -amount },
          ];
    }),
  );
};

/** Cents, with -0 as 0 like Postgres stores it. */
const toCents = (value: number) => Math.round(value * 100) || 0;
const fromCents = (cents: number) => cents / 100;

/** Split inputs (`splitShare`) for `count` people from seeds, valid for the split type. */
const buildShares = (splitType: string, count: number, abs: number, seeds: number[]) => {
  const weights = Array.from({ length: count }, (_, i) => seeds[i % seeds.length]! % 7);
  if (!weights.some(Boolean)) {
    weights[0] = 1;
  }
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const partition = (total: number) => {
    const parts = weights.map((w) => Math.floor((w * total) / totalWeight));
    parts[weights.findIndex(Boolean)] += total - parts.reduce((a, b) => a + b, 0);
    return parts;
  };
  switch (splitType) {
    case 'EQUAL':
      return weights.map((w) => (w ? 1 : 0));
    case 'PERCENTAGE':
      return partition(10_000).map((h) => h / 100);
    case 'SHARE':
      return weights;
    case 'EXACT':
      return partition(abs).map(fromCents);
    default:
      return partition(Math.floor(abs / 2)).map(fromCents);
  }
};

void test('model-based: random sequences keep Balance and GroupBalance exactly right', async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [
    { db },
    { appRouter },
    { computePositions, toExpenseInput },
    addStore,
    multiPayer,
    { reconcileBalances },
  ] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
    import('~/utils/multiPayerSplit'),
    import('~/store/addStore'),
    import('~/utils/multiPayer'),
    import('~/scripts/balanceReconcile'),
  ]);
  const { MULTI_PAYER_FEATURE, MULTI_PAYER_UPDATE_MESSAGE } = multiPayer;

  // The delete endpoint logs every call; keep the test output readable.
  const log = console.log;
  console.log = () => undefined;

  let runIndex = 0;
  const stats: Record<string, number> = {};
  const count = (key: string) => (stats[key] = (stats[key] ?? 0) + 1);

  await fc.assert(
    fc.asyncProperty(
      fc.array(opArb, { minLength: 3, maxLength: MAX_STEPS, size: 'max' }),
      async (ops) => {
        runIndex += 1;
        const suffix = `${Date.now()}-${runIndex}-${Math.random()}`;
        // One at a time, so ids (which the split's cent rounding depends on) keep this order.
        const people: Awaited<ReturnType<typeof db.user.create>>[] = [];
        for (const name of ['Ana', 'Ben', 'Cy', 'Dee', 'Eli']) {
          people.push(
            await db.user.create({
              data: { email: `${name.toLowerCase()}-${suffix}@example.com`, name },
            }),
          );
        }
        const userIds = people.map((p) => p.id);
        const createGroup = async (name: string, members: number[]) => {
          const group = await db.group.create({
            data: { name, publicId: `${name}-${suffix}`, userId: members[0]! },
          });
          await db.groupUser.createMany({
            data: members.map((userId) => ({ groupId: group.id, userId })),
          });
          return { id: group.id, members };
        };
        // Group 1 has everyone (so everyone knows everyone); group 2 only three people.
        const groups = [
          await createGroup('everyone', userIds),
          await createGroup('three', userIds.slice(1, 4)),
        ];

        const callerFor = (userId: number, oldApp = false) => {
          const user = people.find((p) => p.id === userId)!;
          return appRouter.createCaller({
            db,
            ip: 'test',
            clientFeatures: oldApp ? [] : [MULTI_PAYER_FEATURE],
            session: {
              expires: new Date(Date.now() + 60_000).toISOString(),
              user: { id: user.id, name: user.name, email: user.email, currency: 'USD' },
            },
          } as never);
        };

        // ---- The reference ledger ----
        const expenses: ModelExpense[] = [];
        const allocations = new Map<string, Allocation[]>();

        const addRows = (
          totals: Map<string, number>,
          key: (row: { userId: number; friendId: number }) => string,
          expense: ModelExpense,
        ) =>
          referenceRows(expense).forEach((row) =>
            totals.set(key(row), (totals.get(key(row)) ?? 0) + row.amount),
          );

        /** Every friend balance, from scratch: the sum of all live expenses. */
        const expectedBalances = () => {
          const totals = new Map<string, number>();
          expenses
            .filter((e) => !e.deleted)
            .forEach((e) => addRows(totals, (r) => `${e.currency}:${r.userId}:${r.friendId}`, e));
          return totals;
        };

        /** Every group balance, from scratch: live group expenses minus what payments set aside. */
        const expectedGroupBalances = () => {
          const totals = new Map<string, number>();
          expenses
            .filter((e) => !e.deleted && null !== e.groupId)
            .forEach((e) =>
              addRows(totals, (r) => `${e.groupId}:${e.currency}:${r.userId}:${r.friendId}`, e),
            );
          [...allocations.values()].flat().forEach((a) => {
            const key = `${a.groupId}:${a.currency}:${a.userId}:${a.friendId}`;
            totals.set(key, (totals.get(key) ?? 0) - a.amount);
          });
          return totals;
        };

        const nonZero = (totals: Map<string, number>) =>
          new Map([...totals].filter(([, amount]) => 0 !== amount));

        /** What a personal payment that settles a pair sets aside, like captureSettlementAllocations. */
        const capture = (expense: ModelExpense) => {
          const balances = expectedBalances();
          const groupBalances = expectedGroupBalances();
          const captured: Allocation[] = [];
          expense.rows
            .filter((row) => row.userId !== expense.paidBy)
            .forEach(({ userId: friendId }) => {
              const there = (u: number, f: number) =>
                balances.get(`${expense.currency}:${u}:${f}`) ?? 0;
              if (0 !== there(expense.paidBy, friendId) || 0 !== there(friendId, expense.paidBy)) {
                return;
              }
              groups.forEach((group) =>
                [
                  [expense.paidBy, friendId],
                  [friendId, expense.paidBy],
                ].forEach(([u, f]) => {
                  const amount =
                    groupBalances.get(`${group.id}:${expense.currency}:${u}:${f}`) ?? 0;
                  if (0 !== amount) {
                    captured.push({
                      groupId: group.id,
                      currency: expense.currency,
                      userId: u!,
                      friendId: f!,
                      amount,
                    });
                  }
                }),
              );
            });
          if (captured.length) {
            allocations.set(expense.id, captured);
            count('payment cleared group balances');
          }
        };

        // ---- Checks against the database ----
        const check = async (step: string) => {
          const [balances, groupBalances, participants, storedAllocations, storedExpenses] =
            await Promise.all([
              db.balance.findMany({ where: { userId: { in: userIds } } }),
              db.groupBalance.findMany({ where: { groupId: { in: groups.map((g) => g.id) } } }),
              db.expenseParticipant.findMany({
                where: { expenseId: { in: expenses.map((e) => e.id) } },
                orderBy: [{ expenseId: 'asc' }, { userId: 'asc' }],
              }),
              db.settlementAllocation.findMany({
                where: { settlementExpenseId: { in: expenses.map((e) => e.id) } },
              }),
              db.expense.findMany({ where: { id: { in: expenses.map((e) => e.id) } } }),
            ]);

          // Every expense row as the ledger has it: name, money fields, and whether it is deleted.
          const expenseRow = (e: {
            id: string;
            name: string;
            groupId: number | null;
            currency: string;
            paidBy: number;
            splitType: string;
            amount: number;
            deleted: boolean;
          }) => [e.id, e.name, e.groupId, e.currency, e.paidBy, e.splitType, e.amount, e.deleted];
          assert.deepStrictEqual(
            storedExpenses
              .map((e) =>
                expenseRow({ ...e, deleted: null !== e.deletedAt && null !== e.deletedBy }),
              )
              .sort(),
            expenses.map(expenseRow).sort(),
            `Expense rows after ${step}`,
          );

          const stored = new Map(
            balances.map((b) => [`${b.currency}:${b.userId}:${b.friendId}`, b.amount]),
          );
          assert.deepStrictEqual(
            nonZero(stored),
            nonZero(expectedBalances()),
            `Balance after ${step}`,
          );
          balances.forEach((b) =>
            assert.equal(
              stored.get(`${b.currency}:${b.friendId}:${b.userId}`) ?? 0,
              0 - b.amount,
              `Balance ${b.userId}->${b.friendId} ${b.currency} not mirrored after ${step}`,
            ),
          );

          const storedGroup = new Map(
            groupBalances.map((b) => [
              `${b.groupId}:${b.currency}:${b.userId}:${b.firendId}`,
              b.amount,
            ]),
          );
          assert.deepStrictEqual(
            nonZero(storedGroup),
            nonZero(expectedGroupBalances()),
            `GroupBalance after ${step}`,
          );
          groupBalances.forEach((b) =>
            assert.equal(
              storedGroup.get(`${b.groupId}:${b.currency}:${b.firendId}:${b.userId}`) ?? 0,
              0 - b.amount,
              `GroupBalance not mirrored after ${step}`,
            ),
          );

          const expectedRows = expenses
            .flatMap((e) => e.rows.map((r) => ({ expenseId: e.id, ...r })))
            .sort((a, b) =>
              a.expenseId < b.expenseId ? -1 : a.expenseId > b.expenseId ? 1 : a.userId - b.userId,
            );
          assert.deepStrictEqual(
            participants.map((p) => ({
              expenseId: p.expenseId,
              userId: p.userId,
              amount: p.amount,
              paid: p.paid,
            })),
            expectedRows,
            `ExpenseParticipant rows after ${step}`,
          );

          const allocationKey = (a: Allocation & { settlementExpenseId?: string }, id: string) =>
            `${id}:${a.groupId}:${a.currency}:${a.userId}:${a.friendId}:${a.amount}`;
          assert.deepStrictEqual(
            storedAllocations.map((a) => allocationKey(a, a.settlementExpenseId)).sort(),
            [...allocations].flatMap(([id, list]) => list.map((a) => allocationKey(a, id))).sort(),
            `SettlementAllocation after ${step}`,
          );
        };

        // ---- Turning a spec into an API request and the rows it must store ----
        const membersOf = (scope: number) => (0 === scope ? userIds : groups[scope - 1]!.members);

        const resolve = (spec: Spec, members: number[]) => {
          const chosen = members.filter((_, i) => spec.peopleMask & (1 << i));
          const ids = chosen.length ? chosen : [members[0]!];
          const abs = spec.cents;
          const amountCents = spec.refund ? -abs : abs;
          const participants = ids.map((id, i) => ({
            ...people.find((p) => p.id === id)!,
            splitShare: buildShares(spec.splitType, ids.length, abs, spec.seeds)[i],
          }));
          const payerIds = ids.filter((_, i) => spec.payerMask & (1 << i));
          const payingIds = (payerIds.length ? payerIds : [ids[0]!]).slice(
            0,
            Math.max(1, Math.min(5, abs)),
          );
          const cuts = [...new Set(spec.cuts.map((c) => 1 + (c % Math.max(1, abs - 1))))]
            .filter((c) => c < abs)
            .sort((a, b) => a - b)
            .slice(0, payingIds.length - 1);
          const used = payingIds.slice(0, cuts.length + 1);
          const sign = spec.refund ? -1 : 1;
          const payers = used.map((userId, i) => ({
            userId,
            paid: sign * ([...cuts, abs][i]! - (0 === i ? 0 : cuts[i - 1]!)),
          }));

          if (1 === payers.length) {
            // Today's single-payer path, exactly as the split screen sends it.
            const payer = participants.find((p) => p.id === payers[0]!.userId)!;
            const split = addStore.calculateParticipantSplit(
              fromCents(amountCents),
              participants,
              spec.splitType,
              payer,
            );
            if (!split.canSplitScreenClosed) {
              return undefined;
            }
            const sent = split.participants.map((p) => ({ userId: p.id, amount: p.amount ?? 0 }));
            let rows: Row[];
            try {
              rows = legacyToBalancedParticipants(
                fromCents(amountCents),
                payer.id,
                sent,
                spec.splitType,
              ).map((p) => ({ userId: p.userId, amount: toCents(p.amount), paid: null }));
            } catch {
              return undefined;
            }
            return {
              request: {
                paidBy: payer.id,
                amount: fromCents(amountCents),
                splitType: spec.splitType,
                participants: sent,
                payers: spec.explicitSinglePayer
                  ? [{ userId: payer.id, amount: fromCents(amountCents) }]
                  : undefined,
              },
              rows,
              multi: false,
            };
          }

          let positions;
          try {
            positions = computePositions(amountCents, participants, spec.splitType, payers);
          } catch {
            return undefined;
          }
          // The exact calculator never gives a share the server would refuse.
          const sign2 = Math.sign(amountCents);
          if (['EQUAL', 'PERCENTAGE', 'SHARE'].includes(spec.splitType)) {
            assert.ok(
              positions.every(
                (p) => 0 <= p.owed * sign2 && p.owed * sign2 <= Math.abs(amountCents),
              ),
              'a computed share out of bounds',
            );
          }
          const input = toExpenseInput(positions);
          return {
            request: {
              paidBy: input.paidBy,
              amount: fromCents(amountCents),
              splitType: spec.splitType,
              participants: input.participants,
              payers: input.payers,
            },
            rows: positions.map((p) => ({
              userId: p.userId,
              amount: p.net || 0,
              paid: p.paid || 0,
            })),
            multi: true,
          };
        };

        const save = async (
          scope: number | null,
          actor: number,
          body: Record<string, unknown>,
          oldApp = false,
        ) => {
          const caller = callerFor(actor, oldApp);
          const payload = {
            name: 'Thing',
            category: 'general',
            fileKey: undefined,
            ...body,
          } as never;
          const result =
            null === scope
              ? await caller.user.addOrEditExpense(payload)
              : await caller.group.addOrEditExpense({
                  ...(payload as object),
                  groupId: scope,
                } as never);
          return (result as { id: string }).id;
        };

        /** Outside a group, an expense with only one person is refused and changes nothing. */
        const isRefusedAlone = async (
          groupId: number | null,
          actor: number,
          body: Record<string, unknown>,
          rows: Row[],
          oldApp = false,
        ) => {
          if (!isMissingOtherPerson(groupId, rows)) {
            return false;
          }
          await assert.rejects(save(groupId, actor, body, oldApp), {
            message: NO_OTHER_PERSON_MESSAGE,
          });
          count('refused: only one person');
          return true;
        };

        const sortRows = (rows: Row[]) => [...rows].sort((a, b) => a.userId - b.userId);
        const pick = <T>(list: T[], n: number) => (list.length ? list[n % list.length] : undefined);
        const live = () => expenses.filter((e) => !e.deleted);

        await check('setup');

        for (const [index, op] of ops.entries()) {
          const step = `step ${index} (${op.kind})`;
          switch (op.kind) {
            case 'create': {
              const groupId = 0 === op.scope ? null : groups[op.scope - 1]!.id;
              const resolved = resolve(op.spec, membersOf(op.scope));
              if (!resolved) {
                count('skipped: split not saveable');
                break;
              }
              const actor = resolved.rows[0]!.userId;
              const body = { ...resolved.request, currency: op.spec.currency };
              if (await isRefusedAlone(groupId, actor, body, resolved.rows)) {
                break;
              }
              const id = await save(groupId, actor, body);
              expenses.push({
                id,
                groupId,
                currency: op.spec.currency,
                paidBy: resolved.request.paidBy,
                splitType: op.spec.splitType,
                amount: toCents(resolved.request.amount),
                rows: sortRows(resolved.rows),
                deleted: false,
                name: 'Thing',
              });
              count(resolved.multi ? 'create multi' : 'create single');
              break;
            }
            case 'edit': {
              const target = pick(live(), op.target);
              if (!target) {
                break;
              }
              const scope =
                null === target.groupId ? 0 : 1 + groups.findIndex((g) => g.id === target.groupId);
              const resolved = resolve(op.spec, membersOf(scope));
              if (!resolved) {
                break;
              }
              // Only people already in the expense can edit it; keep one of them in it.
              const actor = target.rows.find((r) =>
                resolved.rows.some((n) => n.userId === r.userId),
              )?.userId;
              if (undefined === actor) {
                count('skipped: no common editor');
                break;
              }
              const body = {
                ...resolved.request,
                currency: op.spec.currency,
                expenseId: target.id,
              };
              if (await isRefusedAlone(target.groupId, actor, body, resolved.rows)) {
                break;
              }
              await save(target.groupId, actor, body);
              const wasMulti = target.rows.some((r) => null !== r.paid);
              allocations.delete(target.id);
              Object.assign(target, {
                name: 'Thing',
                currency: op.spec.currency,
                paidBy: resolved.request.paidBy,
                splitType: op.spec.splitType,
                amount: toCents(resolved.request.amount),
                rows: sortRows(resolved.rows),
              });
              count(
                `edit ${wasMulti ? 'multi' : 'single'} -> ${resolved.multi ? 'multi' : 'single'}`,
              );
              break;
            }
            case 'rename': {
              const target = pick(live(), op.target);
              if (!target) {
                break;
              }
              // Exactly what the app sends back for an expense it only renames.
              await save(
                target.groupId,
                target.rows[0]!.userId,
                {
                  expenseId: target.id,
                  name: `Renamed ${index}`,
                  category: 'food',
                  paidBy: target.paidBy,
                  amount: fromCents(target.amount),
                  splitType: target.splitType,
                  currency: target.currency,
                  participants: target.rows.map((r) => ({
                    userId: r.userId,
                    amount: fromCents(r.amount),
                  })),
                  payers: op.oldApp
                    ? undefined
                    : target.rows.some((r) => null !== r.paid)
                      ? target.rows
                          .filter((r) => r.paid)
                          .map((r) => ({ userId: r.userId, amount: fromCents(r.paid!) }))
                      : undefined,
                },
                op.oldApp,
              );
              target.name = `Renamed ${index}`;
              count(op.oldApp ? 'rename by old app' : 'rename');
              break;
            }
            case 'oldAppEdit': {
              const target = pick(live(), op.target);
              if (!target) {
                break;
              }
              const scope =
                null === target.groupId ? 0 : 1 + groups.findIndex((g) => g.id === target.groupId);
              const resolved = resolve({ ...op.spec, payerMask: 0 }, membersOf(scope));
              const actor =
                resolved &&
                target.rows.find((r) => resolved.rows.some((n) => n.userId === r.userId))?.userId;
              if (!resolved || undefined === actor) {
                break;
              }
              const body = {
                ...resolved.request,
                payers: undefined,
                currency: op.spec.currency,
                expenseId: target.id,
              };
              const sameMoney =
                target.amount === toCents(resolved.request.amount) &&
                target.currency === op.spec.currency &&
                target.paidBy === resolved.request.paidBy &&
                target.splitType === op.spec.splitType &&
                JSON.stringify(sortRows(target.rows).map((r) => [r.userId, r.amount])) ===
                  JSON.stringify(sortRows(resolved.rows).map((r) => [r.userId, r.amount]));
              if (target.rows.some((r) => null !== r.paid) && !sameMoney) {
                await assert.rejects(save(target.groupId, actor, body, true), (error: Error) => {
                  assert.equal(error.message, MULTI_PAYER_UPDATE_MESSAGE);
                  return true;
                });
                count('old app blocked from changing a multi-payer expense');
                break;
              }
              if (await isRefusedAlone(target.groupId, actor, body, resolved.rows, true)) {
                break;
              }
              await save(target.groupId, actor, body, true);
              target.name = 'Thing';
              if (!sameMoney) {
                allocations.delete(target.id);
                Object.assign(target, {
                  name: 'Thing',
                  currency: op.spec.currency,
                  paidBy: resolved.request.paidBy,
                  splitType: op.spec.splitType,
                  amount: toCents(resolved.request.amount),
                  rows: sortRows(resolved.rows),
                });
              }
              count('old app edits a single-payer expense');
              break;
            }
            case 'oldAppCreateMulti': {
              const groupId = 0 === op.scope ? null : groups[op.scope - 1]!.id;
              const resolved = resolve(op.spec, membersOf(op.scope));
              if (!resolved?.multi) {
                break;
              }
              await assert.rejects(
                save(
                  groupId,
                  resolved.rows[0]!.userId,
                  { ...resolved.request, currency: op.spec.currency },
                  true,
                ),
                (error: Error) => MULTI_PAYER_UPDATE_MESSAGE === error.message,
              );
              count('old app blocked from creating a multi-payer expense');
              break;
            }
            case 'delete': {
              const target = pick(live(), op.target);
              if (!target) {
                break;
              }
              await callerFor(target.rows[0]!.userId).user.deleteExpense({ expenseId: target.id });
              target.deleted = true;
              allocations.delete(target.id);
              count('delete');
              break;
            }
            case 'settleFriend':
            case 'settle': {
              let a: number, b: number, groupId: number | null, currency: string, partial: boolean;
              if ('settleFriend' === op.kind) {
                const balances = expectedBalances();
                const open = [...nonZero(expectedGroupBalances()).keys()]
                  .map((key) => key.split(':'))
                  .filter(([, c, u, f]) => 0 !== (balances.get(`${c}:${u}:${f}`) ?? 0));
                const chosen = pick(open, op.pick);
                if (!chosen) {
                  break;
                }
                [a, b, groupId, currency, partial] = [
                  Number(chosen[2]),
                  Number(chosen[3]),
                  null,
                  chosen[1]!,
                  false,
                ];
              } else {
                const members = membersOf(op.scope);
                a = members[op.a % members.length]!;
                b = members[op.b % members.length]!;
                groupId = 0 === op.scope ? null : groups[op.scope - 1]!.id;
                [currency, partial] = [op.currency, op.partial];
              }
              if (a === b) {
                break;
              }
              const owed =
                null === groupId
                  ? expectedBalances().get(`${currency}:${a}:${b}`) ?? 0
                  : expectedGroupBalances().get(`${groupId}:${currency}:${a}:${b}`) ?? 0;
              // Whoever owes pays; with nothing owed, a pays b something.
              const [payer, receiver] = 0 < owed ? [b, a] : [a, b];
              const full = Math.abs(owed) || 1_000;
              const cents = partial ? Math.max(1, Math.floor(full / 2)) : full;
              const request = {
                paidBy: payer,
                amount: fromCents(cents),
                splitType: 'SETTLEMENT' as SplitType,
                currency: currency,
                participants: [
                  { userId: payer, amount: fromCents(cents) },
                  { userId: receiver, amount: fromCents(-cents) },
                ],
              };
              const id = await save(groupId, payer, request);
              const expense: ModelExpense = {
                id,
                groupId,
                currency: currency,
                paidBy: payer,
                splitType: 'SETTLEMENT',
                amount: cents,
                rows: sortRows([
                  { userId: payer, amount: cents, paid: null },
                  { userId: receiver, amount: -cents, paid: null },
                ]),
                deleted: false,
                name: 'Thing',
              };
              expenses.push(expense);
              if (null === groupId) {
                capture(expense);
              }
              count(null === groupId ? 'personal payment' : 'group payment');
              break;
            }
          }
          await check(step);
        }

        const report = await reconcileBalances(db, { limit: null });
        assert.deepStrictEqual(
          report.mismatches.filter(
            (m) => userIds.includes(m.userId) || userIds.includes(m.friendId),
          ),
          [],
        );
        assert.deepStrictEqual(
          report.invalidMultiPayerExpenses.filter(({ expenseId }) =>
            expenses.some((e) => e.id === expenseId),
          ),
          [],
        );
      },
    ),
    {
      seed: FC_SEED,
      numRuns: RUNS,
      includeErrorInReport: true,
      endOnFailure: '1' === process.env.FC_END_ON_FAILURE,
    },
  );

  console.log = log;
  console.info('model-based test:', RUNS, 'sequences, seed', FC_SEED, JSON.stringify(stats));
  await db.$disconnect();
});

void test('migration 1.1.0 moves only expenses written the old way, once, and lifts the barrier', async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  const [{ db }, { appRouter }, migrations, { moveMultiPayerBalances }, { reconcileBalances }] =
    await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
      import('~/migrations'),
      import('~/migrations/directDebts'),
      import('~/scripts/balanceReconcile'),
    ]);
  const log = console.log;
  console.log = () => undefined;
  const versionKey = { key: migrations.DATA_VERSION_KEY };
  const before = await db.appMetadata.findUnique({ where: versionKey });
  const brokenBy: number[] = [];
  try {
    const suffix = `${Date.now()}-${Math.random()}`;
    const [a, b, c, d, e, f] = await Promise.all(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((name) =>
        db.user.create({ data: { email: `${name}-${suffix}@example.com`, name } }),
      ),
    );
    const group = await db.group.create({
      data: { name: 'trip', publicId: `trip-${suffix}`, userId: a!.id },
    });
    await db.groupUser.createMany({
      data: [a!, b!, c!].map((u) => ({ groupId: group.id, userId: u.id })),
    });

    // What main wrote: the expense, and every participant's net against `paidBy`
    const oldExpense = async (
      groupId: number | null,
      paidBy: number,
      amount: number,
      rows: { userId: number; amount: number; paid: number | null }[],
    ) => {
      const expense = await db.expense.create({
        data: {
          groupId,
          paidBy,
          addedBy: paidBy,
          name: 'old',
          category: 'general',
          amount,
          currency: 'AUD',
          expenseParticipants: { create: rows },
        },
      });
      for (const row of legacyBalanceRows(paidBy, rows, 1)) {
        const where = { userId: row.userId, currency: 'AUD', friendId: row.friendId };
        await db.balance.upsert({
          where: { userId_currency_friendId: where },
          create: { ...where, amount: row.amount },
          update: { amount: { increment: row.amount } },
        });
        if (null !== groupId) {
          const key = { groupId, currency: 'AUD', userId: row.userId, firendId: row.friendId };
          await db.groupBalance.upsert({
            where: { groupId_currency_firendId_userId: key },
            create: { ...key, amount: row.amount },
            update: { amount: { increment: row.amount } },
          });
        }
      }
      return expense;
    };
    // Multi-payer in a group (paid 50/40/10, split 3 ways), and between friends
    await oldExpense(group.id, a!.id, 10_000, [
      { userId: a!.id, amount: 1667, paid: 5000 },
      { userId: b!.id, amount: 667, paid: 4000 },
      { userId: c!.id, amount: -2334, paid: 1000 },
    ]);
    await oldExpense(null, a!.id, 9000, [
      { userId: a!.id, amount: 3000, paid: 6000 },
      { userId: d!.id, amount: 0, paid: 3000 },
      { userId: b!.id, amount: -3000, paid: 0 },
    ]);
    // One payer in the group, then made multi-payer by an edit before the migration
    const single = await oldExpense(group.id, a!.id, 3000, [
      { userId: a!.id, amount: 2000, paid: null },
      { userId: b!.id, amount: -1000, paid: null },
      { userId: c!.id, amount: -1000, paid: null },
    ]);
    // Multi-payer, then partly settled up in the group
    await oldExpense(group.id, b!.id, 3000, [
      { userId: a!.id, amount: -1000, paid: 0 },
      { userId: b!.id, amount: 500, paid: 1500 },
      { userId: c!.id, amount: 500, paid: 1500 },
    ]);
    // Rows that don't add up: skipped, never stops the migration
    brokenBy.push(e!.id);
    await db.expense.create({
      data: {
        paidBy: e!.id,
        addedBy: e!.id,
        name: 'broken',
        category: 'general',
        amount: 300,
        currency: 'AUD',
        expenseParticipants: {
          create: [
            { userId: e!.id, amount: -100, paid: 200 },
            { userId: f!.id, amount: -100, paid: 100 },
          ],
        },
      },
    });

    // The new server is serving before the migration has run
    await db.appMetadata.upsert({
      where: versionKey,
      update: { value: '1.0.0' },
      create: { ...versionKey, value: '1.0.0' },
    });
    const caller = (user: typeof a) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        clientFeatures: ['multi-payer'],
        session: {
          expires: new Date(Date.now() + 60_000).toISOString(),
          user: { id: user!.id, name: user!.name, email: user!.email, currency: 'AUD' },
        },
      } as never);
    await caller(a).group.addOrEditExpense({
      groupId: group.id,
      paidBy: a!.id,
      name: 'settle',
      category: 'general',
      amount: 5,
      splitType: 'SETTLEMENT',
      currency: 'AUD',
      participants: [
        { userId: a!.id, amount: 5 },
        { userId: b!.id, amount: -5 },
      ],
    });
    const created = await caller(a).group.addOrEditExpense({
      groupId: group.id,
      paidBy: a!.id,
      name: 'new',
      category: 'general',
      amount: 30,
      splitType: 'EQUAL',
      currency: 'AUD',
      participants: [
        { userId: a!.id, amount: 6 },
        { userId: b!.id, amount: 4 },
        { userId: c!.id, amount: -10 },
      ],
      payers: [
        { userId: a!.id, amount: 16 },
        { userId: b!.id, amount: 14 },
      ],
    });
    await caller(a).group.addOrEditExpense({
      expenseId: single.id,
      groupId: group.id,
      paidBy: a!.id,
      name: 'old',
      category: 'general',
      amount: 30,
      splitType: 'EQUAL',
      currency: 'AUD',
      participants: [
        { userId: a!.id, amount: 10 },
        { userId: b!.id, amount: 0 },
        { userId: c!.id, amount: -10 },
      ],
      payers: [
        { userId: a!.id, amount: 20 },
        { userId: b!.id, amount: 10 },
      ],
    });
    const newRows = () =>
      db.balance.findMany({
        where: { userId: { in: [a!.id, b!.id, c!.id, d!.id] } },
        orderBy: [{ userId: 'asc' }, { friendId: 'asc' }],
      });

    const first = await moveMultiPayerBalances(db);
    assert.ok(1 <= first.unbalanced);
    const afterFirst = await newRows();
    const second = await moveMultiPayerBalances(db);
    assert.equal(second.moved + second.unchanged, 0);
    assert.deepStrictEqual(await newRows(), afterFirst);
    // Runs the rest and records 1.1.0: the barrier is lifted
    assert.equal(await migrations.runDataMigrations(db), true);
    const version = await db.appMetadata.findUnique({ where: versionKey });
    assert.ok(migrations.DIRECT_DEBTS_VERSION <= version!.value);

    const people = [a!, b!, c!, d!].map((u) => u.id);
    const report = await reconcileBalances(db, { limit: null });
    assert.deepStrictEqual(
      report.mismatches.filter((m) => people.includes(m.userId) || people.includes(m.friendId)),
      [],
    );
    // B and C: C owes B 6.67 (moved) + 4 (saved before the migration, kept as written)
    assert.ok(created.id);
    assert.equal(
      afterFirst.find((row) => row.userId === b!.id && row.friendId === c!.id)?.amount,
      1067,
    );
  } finally {
    // Other tests replay every expense: don't leave rows that don't add up behind
    await db.expense.deleteMany({ where: { name: 'broken', addedBy: { in: brokenBy } } });
    if (before) {
      await db.appMetadata.update({ where: versionKey, data: { value: before.value } });
    } else {
      await db.appMetadata.deleteMany({ where: versionKey });
    }
    console.log = log;
    await db.$disconnect();
  }
});
