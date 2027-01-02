import assert from 'node:assert/strict';
import { test } from 'node:test';

const url = process.env.TEST_DATABASE_URL;

void test(
  'stats count each currency apart, use the balances share, and skip settlements and deletions',
  { skip: !url },
  async (t) => {
    assert.match(new URL(url!).pathname, /test/i);
    process.env.DATABASE_URL = url;
    process.env.SKIP_ENV_VALIDATION = '1';
    const { db } = await import('~/server/db');
    const { getGroupStats, getPersonalStats, getStatsExpenses, statsExpensesInput } = await import(
      '~/server/api/services/stats'
    );
    const [me, maya, rohan] = await Promise.all(
      ['Ana', 'Maya', 'Rohan'].map((name) => db.user.create({ data: { name } })),
    );
    assert(me && maya && rohan);
    const group = await db.group.create({
      data: {
        userId: me.id,
        name: 'Flat',
        publicId: `flat-${me.id}`,
        groupUsers: { create: [me, maya, rohan].map(({ id }) => ({ userId: id })) },
      },
    });
    t.after(async () => {
      await db.group.delete({ where: { id: group.id } });
      await db.user.deleteMany({ where: { id: { in: [me.id, maya.id, rohan.id] } } });
      await db.$disconnect();
    });

    // Equal thirds of 30.00, paid by `paidBy`.
    const thirds = (paidBy: number) =>
      [me, maya, rohan].map(({ id }) => ({ userId: id, amount: id === paidBy ? 2000 : -1000 }));
    const expense = (over: Record<string, unknown>) =>
      db.expense.create({
        data: {
          name: 'Groceries',
          category: 'groceries',
          currency: 'INR',
          amount: 3000,
          groupId: group.id,
          paidBy: maya.id,
          addedBy: me.id,
          expenseDate: new Date('2026-11-14T12:00Z'),
          expenseParticipants: { create: thirds(maya.id) },
          ...over,
        },
      });
    const scope = { groupId: group.id, userId: me.id };
    const all = { period: 'all', timeZone: 'America/New_York', currency: 'USD' } as const;
    const empty = await getGroupStats(scope, all);
    assert.equal(empty.spent, null);
    assert.equal(empty.currency, null);
    assert.deepEqual(empty.members, []);

    await expense({});
    // Paid by two people: Ana 10.00 and Rohan 50.00 of 60.00; Ana's share is 30.00.
    await expense({
      name: 'Drinks',
      category: 'liquor',
      amount: 6000,
      paidBy: rohan.id,
      expenseParticipants: {
        create: [
          { userId: me.id, paid: 1000, amount: -2000 },
          { userId: maya.id, paid: 0, amount: -1000 },
          { userId: rohan.id, paid: 5000, amount: 3000 },
        ],
      },
    });
    // 01:30 on 1 December in UTC is still 30 November in New York.
    await expense({ name: 'Late', expenseDate: new Date('2026-12-01T01:30Z') });
    await expense({
      name: 'Cab',
      category: 'taxi',
      currency: 'EUR',
      amount: 900_000,
      expenseParticipants: {
        create: [
          { userId: me.id, amount: -300_000 },
          { userId: maya.id, amount: 600_000 },
          { userId: rohan.id, amount: -300_000 },
        ],
      },
    });
    await expense({ name: 'Old', expenseDate: new Date('2026-10-01T12:00Z') });
    await expense({ name: 'Gone', deletedAt: new Date(), deletedBy: me.id });
    await expense({
      name: 'Paid back',
      splitType: 'SETTLEMENT',
      paidBy: me.id,
      expenseParticipants: {
        create: [
          { userId: me.id, amount: 3000 },
          { userId: maya.id, amount: -3000 },
        ],
      },
    });
    // Outside the group, with Maya only: Ana's share is 5.00.
    await expense({
      name: 'Lunch',
      category: 'diningOut',
      amount: 1000,
      groupId: null,
      expenseParticipants: {
        create: [
          { userId: me.id, amount: -500 },
          { userId: maya.id, amount: 500 },
        ],
      },
    });

    const input = {
      timeZone: 'America/New_York',
      period: 'month' as const,
      date: '2026-11-01',
    };
    const stats = await getGroupStats({ groupId: group.id, userId: me.id }, input);
    // INR is used most, so it's shown first; EUR is never added to it.
    assert.equal(stats.currency, 'INR');
    assert.deepEqual(
      stats.currencies.map(({ currency }) => currency),
      ['INR', 'EUR'],
    );
    assert.equal(stats.spent?.total, 12_000n);
    assert.equal(stats.share?.total, 1000n + 3000n + 1000n);
    assert.deepEqual(stats.spent?.otherCurrencies, [{ currency: 'EUR', amount: 900_000n }]);
    assert.equal(stats.spent?.buckets[29]?.total, 3000n);
    // 120.00 over 30 days.
    assert.equal(stats.spent?.average, 400n);
    // October had 30.00.
    assert.equal(stats.spent?.change?.delta, 9000n);
    assert.equal(stats.spent?.change?.section, 'food');
    assert.equal(stats.spent?.driver?.name, 'Drinks');
    assert.deepEqual(
      stats.members.map(({ user, paid, share }) => [user.name, paid, share]),
      [
        ['Maya', 6000n, 3000n],
        ['Rohan', 5000n, 4000n],
        ['Ana', 1000n, 5000n],
      ],
    );

    const euro = await getGroupStats(
      { groupId: group.id, userId: me.id },
      { ...input, currency: 'EUR' },
    );
    assert.equal(euro.spent?.total, 900_000n);
    assert.equal(euro.share?.total, 300_000n);

    const personal = await getPersonalStats(me.id, input);
    assert.equal(personal.share?.total, 5000n + 500n);
    assert.deepEqual(
      personal.circles.map(({ key, amount, count }) => [key, amount, count]),
      [
        [`group:${group.id}`, 5000n, 3],
        [`friend:${maya.id}`, 500n, 1],
      ],
    );

    // Chrome names India's zone Asia/Calcutta, which PostgreSQL may not know: same days either way.
    const kolkata = await getPersonalStats(me.id, { ...input, timeZone: 'Asia/Kolkata' });
    const calcutta = await getPersonalStats(me.id, { ...input, timeZone: 'Asia/Calcutta' });
    assert.deepEqual(calcutta.share?.buckets, kolkata.share?.buckets);

    const day = await getStatsExpenses(
      { groupId: group.id, userId: me.id },
      {
        timeZone: input.timeZone,
        currency: 'INR',
        from: '2026-11-14',
        to: '2026-11-15',
        section: 'food',
        mode: 'spent',
      },
    );
    assert.deepEqual(
      day.expenses.map(({ name, share, payer }) => [name, share, payer?.name ?? null]),
      [
        ['Drinks', 3000n, null],
        ['Groceries', 1000n, 'Maya'],
      ],
    );

    await expense({
      currency: 'USD',
      expenseDate: new Date('2026-12-29T01:00Z'),
      fileKey: 'ticket',
    });
    await expense({ currency: 'USD', expenseDate: new Date('2027-01-04T01:00Z') });
    await expense({ currency: 'USD', expenseDate: new Date('2029-01-01'), scheduled: true });
    await expense({ currency: 'USD', expenseDate: new Date('2020-01-01'), deletedAt: new Date() });
    const trip = await getGroupStats(scope, all);
    assert.deepEqual([trip.start, trip.end], ['2026-12-28', '2027-01-04']);
    assert.equal(trip.spent?.buckets.length, 7);
    assert.equal(trip.spent?.total, 6000n);
    assert.equal(trip.spent?.average, 857n);
    assert.equal(trip.spent?.highlights?.withReceipts, 1);
    assert.equal(trip.spent?.highlights?.biggest?.amount, 3000n);
    assert.equal(trip.share?.highlights?.biggest?.share, 1000n);
    assert.equal(trip.share?.total, 2000n);
    assert.equal(trip.members[0]?.paid, 6000n);
    assert.equal(trip.spent?.change, null);
    assert.equal(trip.spent?.driver, null);
    assert.equal(trip.spent?.otherCurrencies.find((c) => 'INR' === c.currency)?.amount, 15000n);
    const single = await getGroupStats(scope, { ...all, currency: 'EUR' });
    assert.equal(single.spent?.average, null);
    const months = await getGroupStats(scope, { ...all, currency: 'INR' });
    assert.deepEqual(
      months.spent?.buckets.map(({ key }) => key),
      ['2026-10', '2026-11'],
    );
    assert.equal(months.spent?.average, 7500n);

    await expense({ currency: 'USD', expenseDate: new Date('2024-01-01T12:00Z') });
    const history = await getPersonalStats(me.id, all);
    assert.deepEqual(
      history.share?.buckets.map(({ key }) => key),
      ['2024', '2025', '2026', '2027'],
    );
    assert.equal(history.share?.average, 750n);
    assert.equal(history.circles[0]?.amount, 3000n);
    const list = {
      timeZone: all.timeZone,
      currency: 'USD',
      from: history.start,
      to: history.end,
      section: 'food',
      mode: 'share',
    } as const;
    await assert.rejects(getStatsExpenses(scope, list), { code: 'BAD_REQUEST' });
    assert.equal((await getStatsExpenses(scope, { ...list, all: true })).expenses.length, 3);

    // A distant date must remain accessible, even when the exclusive end has five digits.
    await expense({ currency: 'USD', expenseDate: new Date('0202-01-01T12:00Z') });
    await expense({ currency: 'USD', expenseDate: new Date('9999-12-31T12:00Z') });
    const distant = await getGroupStats(scope, all);
    assert.deepEqual(
      distant.spent?.buckets.map(({ key }) => key),
      ['0202', '2024', '2026', '2027', '9999'],
    );
    assert.equal(distant.spent?.total, 15000n);
    const bar = statsExpensesInput.parse({
      currency: 'USD',
      timeZone: all.timeZone,
      all: true,
      from: '9999-01-01',
      to: distant.end,
    });
    assert.deepEqual(
      (await getStatsExpenses(scope, bar)).expenses.map(({ day }) => day),
      ['9999-12-31'],
    );
    const years = await getStatsExpenses(scope, { ...bar, from: '0202-01-01', to: '2025-01-01' });
    assert.deepEqual(
      years.expenses.map(({ day }) => day),
      ['2024-01-01', '0202-01-01'],
    );
    await expense({
      currency: 'USD',
      amount: 5000,
      expenseDate: new Date('2031-01-01T12:00Z'),
      expenseParticipants: { create: [{ userId: maya.id, amount: 0 }] },
    });
    const mixed = await getGroupStats(scope, all);
    assert.equal(mixed.spent?.highlights?.biggest?.amount, 5000n);
    assert.equal(mixed.share?.highlights?.biggest?.share, 1000n);
    assert.equal(mixed.share?.buckets.find(({ key }) => '2031' === key)?.total, 0n);
  },
);
