/**
 * Money through the public API. For random amounts, people, split types, payers and currencies
 * (0- and 3-decimal ones included), an expense created through the API is exactly the one the web
 * form saves for the same input: same rows, same balance changes. And settling the exact balance
 * the API reports brings it to zero.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SplitType, type User } from '@prisma/client';
import fc from 'fast-check';

import { type ApiExpense } from '~/server/api/public/serialize';
import { NO_OTHER_PERSON_MESSAGE } from '~/utils/splits';
import { setupPublicApi } from './helpers/publicApi';

const SPLIT_TYPE = {
  equal: SplitType.EQUAL,
  exact: SplitType.EXACT,
  percent: SplitType.PERCENTAGE,
  shares: SplitType.SHARE,
} as const;
type Money = { currency: string; amount: string; minor: number };

void test(
  'API expenses equal web expenses, and their balances settle to zero',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.MULTI_PAYER_UI_ENABLED = 'true';
    const api = await setupPublicApi();
    const { db, callRest } = api;
    const [{ appRouter }, store, multiPayer, { CLIENT_FEATURE_HEADERS }, { formatMinor }] =
      await Promise.all([
        import('~/server/api/root'),
        import('~/store/addStore'),
        import('~/utils/multiPayer'),
        import('~/utils/api'),
        import('~/server/api/public/money'),
      ]);

    const people: User[] = [];
    for (const name of ['Ana', 'Ben', 'Cy', 'Dee']) {
      people.push(await api.makeUser(name));
    }
    const [ana] = people as [User];
    for (const other of people.slice(1)) {
      await api.befriend(ana.id, other.id);
    }
    const group = await db.group.create({
      data: {
        name: 'Money',
        publicId: `money-${api.suffix}`,
        userId: ana.id,
        groupUsers: { create: people.map((p) => ({ userId: p.id })) },
      },
    });
    const { key } = await api.makeKey(ana.id);
    const web = appRouter.createCaller({
      db,
      ip: 'test',
      clientFeatures: multiPayer.parseClientFeatures(
        CLIENT_FEATURE_HEADERS[multiPayer.CLIENT_FEATURES_HEADER],
      ),
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: ana.id, name: ana.name, email: ana.email, currency: 'USD' },
      },
    } as never);

    const balances = async () =>
      new Map([
        ...(await db.balance.findMany({ where: { userId: { in: people.map((p) => p.id) } } })).map(
          (b) => [`b:${b.userId}:${b.friendId}:${b.currency}`, b.amount] as const,
        ),
        ...(await db.groupBalance.findMany({ where: { groupId: group.id } })).map(
          (b) => [`g:${b.userId}:${b.firendId}:${b.currency}`, b.amount] as const,
        ),
      ]);
    const delta = (before: Map<string, number>, after: Map<string, number>) =>
      [...new Set([...before.keys(), ...after.keys()])]
        .map((k) => [k, (after.get(k) ?? 0) - (before.get(k) ?? 0)] as const)
        .filter(([, d]) => 0 !== d)
        .sort(([a], [b]) => a.localeCompare(b));
    const rowsOf = async (expenseId: string) =>
      (
        await db.expenseParticipant.findMany({ where: { expenseId }, orderBy: { userId: 'asc' } })
      ).map((r) => [r.userId, r.amount, r.paid]);

    const cases = fc
      .record({
        count: fc.integer({ min: 1, max: 4 }),
        amountMinor: fc.integer({ min: 1, max: 5_000_000 }),
        type: fc.constantFrom<keyof typeof SPLIT_TYPE>('equal', 'exact', 'percent', 'shares'),
        currency: fc.constantFrom('USD', 'EUR', 'JPY', 'KRW', 'BHD', 'KWD'),
        inGroup: fc.boolean(),
        payerCount: fc.integer({ min: 1, max: 3 }),
        weights: fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 4, maxLength: 4 }),
      })
      .map((c) => {
        const members = people.slice(0, c.count).map((p) => p.id);
        if (!members.includes(ana.id)) {
          members.push(ana.id);
        }
        const weights = members.map((_, i) => c.weights[i]!);
        const spread = (total: number) => {
          const sum = weights.reduce((a, b) => a + b, 0);
          const parts = weights.map((w) => Math.floor((total * w) / sum));
          parts[0] = parts[0]! + total - parts.reduce((a, b) => a + b, 0);
          return parts;
        };
        const values = {
          exact: spread(c.amountMinor),
          percent: spread(10_000),
          shares: weights.map((w) => w * 100),
          equal: members.map(() => 100),
        }[c.type];
        const payerIds = members.slice(0, Math.min(c.payerCount, members.length, c.amountMinor));
        const paid = payerIds.map(() => Math.floor(c.amountMinor / payerIds.length));
        paid[0] = paid[0]! + c.amountMinor - paid.reduce((a, b) => a + b, 0);
        return { ...c, members, values, payerIds, paid };
      });

    let run = 0;
    await fc.assert(
      fc.asyncProperty(cases, async (c) => {
        run += 1;
        await db.rateLimit.deleteMany({ where: { key: { startsWith: 'api:' } } });
        const single = 1 === c.payerIds.length;
        const field = { exact: 'amount', percent: 'percent', shares: 'shares', equal: null }[
          c.type
        ];

        // Through the API
        const before = await balances();
        const res = await callRest(key, 'POST', '/expenses', {
          name: `money-${run}`,
          amount: formatMinor(c.amountMinor),
          currency: c.currency,
          ...(c.inGroup ? { group_id: group.id } : {}),
          ...(single
            ? { paid_by: c.payerIds[0] }
            : {
                payers: c.payerIds.map((id, i) => ({
                  user_id: id,
                  amount: formatMinor(c.paid[i]!),
                })),
              }),
          split: {
            type: c.type,
            participants: c.members.map((id, i) =>
              field ? { user_id: id, [field]: formatMinor(c.values[i]!) } : { user_id: id },
            ),
          },
        });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        const apiId = (res.body as { expense: ApiExpense }).expense.id;
        const afterApi = await balances();

        // Through the web form: its store computes the request, the app's routers save it
        const splitType = SPLIT_TYPE[c.type];
        const participants = [
          ...c.members.map((id, i) => ({
            ...people.find((p) => p.id === id)!,
            splitShare: c.values[i]! / 100,
          })),
          ...c.payerIds
            .filter((id) => !c.members.includes(id))
            .map((id) => ({ ...people.find((p) => p.id === id)!, splitShare: 0 })),
        ];
        const payers = single
          ? null
          : c.payerIds
              .map((id, i) => ({ userId: id, paid: c.paid[i]! }))
              .sort((a, b) => a.userId - b.userId);
        const paidBy = people.find(
          (p) => p.id === (single ? c.payerIds[0] : multiPayer.getPrimaryPayer(payers!)),
        )!;
        const calculated = store.calculateParticipantSplit(
          c.amountMinor / 100,
          participants,
          splitType,
          paidBy,
        );
        const toSave = store.getExpenseToSave({
          editSnapshot: undefined,
          loadedRecurrence: undefined,
          amount: c.amountMinor / 100,
          currency: c.currency,
          paidBy,
          payers,
          splitType,
          participants: calculated.participants,
          canSplitScreenClosed: calculated.canSplitScreenClosed,
        });
        const common = {
          name: `money-${run}-web`,
          currency: c.currency,
          amount: c.amountMinor / 100,
          splitType,
          category: 'general',
          ...toSave,
        };
        // Just one person outside a group: only the API takes it, and it moves no money
        if (!c.inGroup && 1 === c.members.length) {
          await assert.rejects(web.user.addOrEditExpense(common), {
            message: NO_OTHER_PERSON_MESSAGE,
          });
          assert.deepEqual(delta(before, afterApi), []);
          return;
        }
        const saved = (
          c.inGroup
            ? await web.group.addOrEditExpense({ ...common, groupId: group.id })
            : await web.user.addOrEditExpense(common)
        ) as { id: string };
        const afterWeb = await balances();

        const [apiRow, webRow] = await Promise.all(
          [apiId, saved.id].map((id) => db.expense.findUniqueOrThrow({ where: { id } })),
        );
        const fields = (e: NonNullable<typeof apiRow>) => [
          e.amount,
          e.currency,
          e.splitType,
          e.paidBy,
          e.groupId,
        ];
        assert.deepEqual(fields(apiRow!), fields(webRow!));
        assert.deepEqual(await rowsOf(apiId), await rowsOf(saved.id));
        assert.deepEqual(delta(before, afterApi), delta(afterApi, afterWeb));

        // Settle the exact balance the API reports with someone in it: it becomes zero
        const other = c.members.find((id) => id !== ana.id);
        if (!other) {
          return;
        }
        const shown = await callRest(key, 'GET', `/balances?friend_id=${other}`);
        const owed = (shown.body as { people: { balances: Money[] }[] }).people[0]?.balances.find(
          (b) => b.currency === c.currency,
        );
        if (!owed) {
          return;
        }
        const theyOwe = 0 < owed.minor;
        const settle = await callRest(key, 'POST', '/settlements', {
          from_user_id: theyOwe ? other : ana.id,
          to_user_id: theyOwe ? ana.id : other,
          amount: owed.amount.replace('-', ''),
          currency: c.currency,
        });
        assert.equal(settle.status, 201, JSON.stringify(settle.body));
        const after = await db.balance.findUnique({
          where: {
            userId_currency_friendId: { userId: ana.id, currency: c.currency, friendId: other },
          },
        });
        assert.equal(after?.amount ?? 0, 0);
      }),
      { numRuns: 60 },
    );
    await api.assertReconciled(people.map((p) => p.id));
  },
);
