/**
 * Differential: an expense created through the public API is exactly the expense the web app saves
 * for the same input. For random amounts, people, split types and payers (one or several), the API
 * and the web form (its store computes the request, the real tRPC routers save it) must store the
 * same rows and move every balance by the same amounts, and the reconciler stays clean.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SplitType, type User } from '@prisma/client';
import fc from 'fast-check';

import { type ApiExpense } from '~/server/api/public/serialize';
import { setupPublicApi } from './helpers/publicApi';

const databaseUrl = process.env.TEST_DATABASE_URL;

const SPLIT_TYPE = {
  equal: SplitType.EQUAL,
  exact: SplitType.EXACT,
  percent: SplitType.PERCENTAGE,
  shares: SplitType.SHARE,
} as const;
type ApiType = keyof typeof SPLIT_TYPE;

void test('API-created expenses equal web-created ones', { skip: !databaseUrl }, async () => {
  process.env.MULTI_PAYER_UI_ENABLED = 'true';
  const api = await setupPublicApi();
  const { db, callRest, makeKey, makeUser, assertReconciled } = api;
  const [{ appRouter }, store, multiPayer, { CLIENT_FEATURE_HEADERS }, { formatMinor }] = await Promise.all([
    import('~/server/api/root'),
    import('~/store/addStore'),
    import('~/utils/multiPayer'),
    import('~/utils/api'),
    import('~/server/api/public/money'),
  ]);

  const people: User[] = [];
  for (const name of ['Ana', 'Ben', 'Cy', 'Dee', 'Eve']) {
    people.push(await makeUser(name));
  }
  const ids = people.map((p) => p.id);
  const [ana] = people as [User];
  for (const other of people.slice(1)) {
    await api.befriend(ana.id, other.id);
  }
  const group = await db.group.create({
    data: {
      name: `Diff ${api.suffix}`,
      publicId: `diff-${api.suffix}`,
      userId: ana.id,
      groupUsers: { create: people.map((p) => ({ userId: p.id })) },
    },
  });
  const key = await makeKey(ana.id);

  const web = appRouter.createCaller({
    db,
    ip: 'test',
    clientFeatures: multiPayer.parseClientFeatures(CLIENT_FEATURE_HEADERS[multiPayer.CLIENT_FEATURES_HEADER]),
    session: {
      expires: new Date(Date.now() + 60_000).toISOString(),
      user: { id: ana.id, name: ana.name, email: ana.email, currency: 'USD' },
    },
  } as never);

  const balancesOf = async () => {
    const [balances, groupBalances] = await Promise.all([
      db.balance.findMany({ where: { userId: { in: ids } } }),
      db.groupBalance.findMany({ where: { groupId: group.id } }),
    ]);
    return new Map([
      ...balances.map((b) => [`b:${b.userId}:${b.friendId}:${b.currency}`, b.amount] as const),
      ...groupBalances.map((b) => [`g:${b.userId}:${b.firendId}:${b.currency}`, b.amount] as const),
    ]);
  };
  const delta = (before: Map<string, number>, after: Map<string, number>) =>
    Object.fromEntries(
      [...new Set([...before.keys(), ...after.keys()])]
        .map((k) => [k, (after.get(k) ?? 0) - (before.get(k) ?? 0)] as const)
        .filter(([, d]) => 0 !== d)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  const rowsOf = async (expenseId: string) =>
    (await db.expenseParticipant.findMany({ where: { expenseId }, orderBy: { userId: 'asc' } })).map((r) => [
      r.userId,
      r.amount,
      r.paid,
    ]);

  const caseArb = fc
    .record({
      count: fc.integer({ min: 1, max: 5 }),
      amountMinor: fc.integer({ min: 1, max: 5_000_000 }),
      type: fc.constantFrom<ApiType>('equal', 'exact', 'percent', 'shares'),
      inGroup: fc.boolean(),
      payerCount: fc.integer({ min: 1, max: 3 }),
      seed: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 10, maxLength: 10 }),
    })
    .map((c) => {
      const members = people.slice(0, c.count).map((p) => p.id);
      // Personal expenses always include Ana (she adds them); group ones may not.
      if (!c.inGroup && !members.includes(ana.id)) {
        members.push(ana.id);
      }
      const n = members.length;
      const weights = members.map((_, i) => c.seed[i]! + 1);
      const spread = (total: number) => {
        const sum = weights.reduce((a, b) => a + b, 0);
        const parts = weights.map((w) => Math.floor((total * w) / sum));
        parts[0] = parts[0]! + total - parts.reduce((a, b) => a + b, 0);
        return parts;
      };
      const values =
        'exact' === c.type
          ? spread(c.amountMinor)
          : 'percent' === c.type
            ? spread(10_000)
            : 'shares' === c.type
              ? weights.map((w) => w * 100)
              : members.map(() => 100);
      const payerIds = members.slice(0, Math.min(c.payerCount, n, c.amountMinor));
      const paid = payerIds.length > 1 ? spread(c.amountMinor).slice(0, payerIds.length) : [c.amountMinor];
      if (payerIds.length > 1) {
        // Make them add up and each pay something
        const total = c.amountMinor;
        const base = payerIds.map(() => Math.floor(total / payerIds.length));
        base[0] = base[0]! + total - base.reduce((a, b) => a + b, 0);
        paid.splice(0, paid.length, ...base);
      }
      return { ...c, members, values, payerIds, paid };
    })
    .filter((c) => c.paid.every((p) => 0 < p));

  let runs = 0;
  await fc.assert(
    fc.asyncProperty(caseArb, async (c) => {
      runs += 1;
      const name = `diff-${runs}`;
      const single = 1 === c.payerIds.length;
      const body = {
        name,
        amount: formatMinor(c.amountMinor),
        currency: 'USD',
        ...(c.inGroup ? { group_id: group.id } : {}),
        ...(single
          ? { paid_by: c.payerIds[0] }
          : { payers: c.payerIds.map((id, i) => ({ user_id: id, amount: formatMinor(c.paid[i]!) })) }),
        split: {
          type: c.type,
          participants: c.members.map((id, i) =>
            'exact' === c.type
              ? { user_id: id, amount: formatMinor(c.values[i]!) }
              : 'percent' === c.type
                ? { user_id: id, percent: formatMinor(c.values[i]!) }
                : 'shares' === c.type
                  ? { user_id: id, shares: formatMinor(c.values[i]!) }
                  : { user_id: id },
          ),
        },
      };

      // Through the API (its per-minute write limit would stop a long run)
      await db.rateLimit.deleteMany({ where: { key: { startsWith: 'api:' } } });
      const before = await balancesOf();
      const res = await callRest(key, 'POST', '/expenses', body);
      assert.equal(res.status, 201, JSON.stringify({ body, res: res.body }));
      const apiExpense = (res.body as { expense: ApiExpense }).expense;
      const afterApi = await balancesOf();

      // Through the web form: its store computes what to send, the routers save it.
      const splitType = SPLIT_TYPE[c.type];
      const participants = [
        ...c.members.map((id, i) => ({ ...people.find((p) => p.id === id)!, splitShare: c.values[i]! / 100 })),
        ...c.payerIds
          .filter((id) => !c.members.includes(id))
          .map((id) => ({ ...people.find((p) => p.id === id)!, splitShare: 0 })),
      ];
      const payers = single ? null : c.payerIds.map((id, i) => ({ userId: id, paid: c.paid[i]! })).sort((a, b) => a.userId - b.userId);
      const paidById = single ? c.payerIds[0]! : multiPayer.getPrimaryPayer(payers!)!;
      const paidBy = people.find((p) => p.id === paidById)!;
      const calculated = store.calculateParticipantSplit(c.amountMinor / 100, participants, splitType, paidBy);
      const toSave = store.getExpenseToSave({
        editSnapshot: undefined,
        loadedRecurrence: undefined,
        amount: c.amountMinor / 100,
        currency: 'USD',
        paidBy,
        payers,
        splitType,
        participants: calculated.participants,
        canSplitScreenClosed: calculated.canSplitScreenClosed,
      });
      const common = { name: `${name}-web`, currency: 'USD', amount: c.amountMinor / 100, splitType, category: 'general', ...toSave };
      const saved = (c.inGroup
        ? await web.group.addOrEditExpense({ ...common, groupId: group.id })
        : await web.user.addOrEditExpense(common)) as { id: string };
      const afterWeb = await balancesOf();

      const [apiRow, webRow] = await Promise.all([
        db.expense.findUniqueOrThrow({ where: { id: apiExpense.id } }),
        db.expense.findUniqueOrThrow({ where: { id: saved.id } }),
      ]);
      const fields = (e: typeof apiRow) => [e.amount, e.currency, e.splitType, e.paidBy, e.groupId, e.addedBy];
      assert.deepEqual(fields(apiRow), fields(webRow), 'expense fields');
      assert.deepEqual(await rowsOf(apiRow.id), await rowsOf(webRow.id), 'participant rows');
      assert.deepEqual(delta(before, afterApi), delta(afterApi, afterWeb), 'balance changes');
      // What the API reported is what it saved
      assert.deepEqual(
        apiExpense.participants.map((p) => [p.person.id, p.net.minor]),
        (await rowsOf(apiRow.id)).map((r) => [r[0], r[1]]),
      );
    }),
    { numRuns: 60 },
  );
  assert.ok(runs >= 60);
  await assertReconciled(ids);
});
