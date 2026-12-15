import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSpending } from '~/utils/spending';

const url = process.env.TEST_DATABASE_URL;

void test('spending preserves fractional cents digits on large totals and small refunds', () => {
  assert.equal(formatSpending(9_007_199_254_740_993n, 'en-US'), '90,071,992,547,409.93');
  assert.equal(formatSpending(-5n, 'de-DE'), '-0,05');
});

void test(
  'monthly spending counts expenses once, and only my share across groups and friends',
  { skip: !url },
  async (t) => {
    assert.match(new URL(url!).pathname, /test/i);
    process.env.DATABASE_URL = url;
    process.env.SKIP_ENV_VALIDATION = '1';
    const { db } = await import('~/server/db');
    const { getSpending } = await import('~/server/api/services/spending');
    const me = await db.user.create({ data: { name: 'Ana' } });
    const friend = await db.user.create({ data: { name: 'Ben' } });
    const group = await db.group.create({
      data: { userId: me.id, name: 'Trip', publicId: `trip-${me.id}` },
    });
    t.after(async () => {
      await db.group.delete({ where: { id: group.id } });
      await db.user.deleteMany({ where: { id: { in: [me.id, friend.id] } } });
      await db.$disconnect();
    });
    const base = {
      name: 'Dinner',
      currency: 'USD',
      category: 'food',
      amount: 1001,
      groupId: group.id,
      paidBy: me.id,
      addedBy: me.id,
      expenseDate: new Date('2026-12-10T00:00Z'),
      expenseParticipants: {
        create: [
          { userId: me.id, amount: 501 },
          { userId: friend.id, amount: -501 },
        ],
      },
    };
    for (const data of [
      base,
      {
        ...base,
        paidBy: friend.id,
        expenseParticipants: {
          create: [
            { userId: me.id, paid: 200, amount: -50 },
            { userId: friend.id, paid: 801, amount: 50 },
          ],
        },
      },
      { ...base, currency: 'EUR', category: 'taxi', amount: 2000000000 },
      { ...base, currency: 'EUR', category: 'taxi', amount: 2000000000 },
      { ...base, expenseDate: new Date('2026-12-01T02:00Z') },
      {
        ...base,
        category: 'train',
        groupId: null,
        paidBy: friend.id,
        expenseParticipants: {
          create: [
            { userId: me.id, amount: -301 },
            { userId: friend.id, amount: 301 },
          ],
        },
      },
      { ...base, deletedAt: new Date(), deletedBy: me.id },
      { ...base, splitType: 'SETTLEMENT' as const },
    ])
      await db.expense.create({ data });

    const zone = 'America/New_York';
    const shared = await getSpending(zone, { groupId: group.id });
    assert.deepEqual(shared.totals, [
      { currency: 'EUR', amount: 4000000000n },
      { currency: 'USD', amount: 3003n },
    ]);
    assert.deepEqual(
      shared.months.map((m) => m.month),
      ['2026-12', '2026-11'],
    );
    assert.equal(shared.months[0]?.currencies[1]?.total, 2002n);
    const personal = await getSpending(zone, { userId: me.id });
    assert.deepEqual(personal.months[0]?.currencies, [
      {
        currency: 'EUR',
        total: 3999998998n,
        categories: [{ category: 'taxi', amount: 3999998998n }],
      },
      {
        currency: 'USD',
        total: 1051n,
        categories: [
          { category: 'food', amount: 750n },
          { category: 'train', amount: 301n },
        ],
      },
    ]);
    assert.equal(personal.months[1]?.currencies[0]?.total, 500n);
  },
);
