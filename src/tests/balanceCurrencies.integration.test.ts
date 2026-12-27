import assert from 'node:assert/strict';
import { test } from 'node:test';

const url = process.env.TEST_DATABASE_URL;

/** The app's Balances list is built from `getBalances` alone, without a request per friend. */
void test('getBalances returns every open currency per friend', { skip: !url }, async (t) => {
  assert.match(new URL(url!).pathname, /test/i);
  process.env.DATABASE_URL = url;
  process.env.SKIP_ENV_VALIDATION = '1';
  const { db } = await import('~/server/db');
  const { appRouter } = await import('~/server/api/root');
  const me = await db.user.create({ data: { name: 'Ana' } });
  const addFriend = async (name: string, amounts: Record<string, number>) => {
    const { id } = await db.user.create({ data: { name } });
    await db.balance.createMany({
      data: Object.entries(amounts).map(([currency, amount]) => ({
        userId: me.id,
        friendId: id,
        currency,
        amount,
      })),
    });
    return id;
  };
  const ids = {
    several: await addFriend('Ben', { USD: -500, JPY: 200, EUR: 900, GBP: 0 }),
    oneOpen: await addFriend('Cy', { USD: 0, EUR: -700 }),
    settled: await addFriend('Di', { USD: 0, EUR: 0 }),
    single: await addFriend('Ed', { USD: 500 }),
  };
  t.after(async () => {
    await db.user.deleteMany({ where: { id: { in: [me.id, ...Object.values(ids)] } } });
    await db.$disconnect();
  });
  const caller = appRouter.createCaller({
    db,
    session: { user: { ...me, currency: 'USD' }, expires: '' },
  } as never);

  const { balances } = await caller.user.getBalances();
  const row = (id: number) => balances.find((balance) => id === balance.friendId)!;

  assert.deepEqual(
    balances.map(({ friendId, currency, amount, hasMore }) => [
      friendId,
      currency,
      amount,
      hasMore,
    ]),
    [
      [ids.several, 'EUR', 900, true],
      [ids.oneOpen, 'EUR', -700, true],
      [ids.single, 'USD', 500, undefined],
      [ids.settled, row(ids.settled).currency, 0, true],
    ],
  );
  assert.deepEqual(row(ids.several).currencies, [
    { currency: 'EUR', amount: 900 },
    { currency: 'JPY', amount: 200 },
    { currency: 'USD', amount: -500 },
  ]);
  assert.deepEqual(row(ids.oneOpen).currencies, [{ currency: 'EUR', amount: -700 }]);
  assert.equal(row(ids.settled).currencies, undefined);
  assert.equal(row(ids.single).currencies, undefined);
});
