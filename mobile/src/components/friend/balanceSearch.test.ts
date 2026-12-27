import assert from 'node:assert/strict';
import { it } from 'node:test';

import { expandCurrencies } from './balanceSearch';

type Balance = Parameters<typeof expandCurrencies>[0][number];

const row = (friendId: number, currency: string, amount: number, extra?: Partial<Balance>) =>
  ({ friendId, currency, amount, ...extra }) as Balance;
const shown = (balances: Balance[]) =>
  expandCurrencies(balances).map((b) => [b.friendId, b.currency, b.amount, !!b.hasMore]);

it('lists every open currency in the friend order, without the *', () => {
  const currencies = [
    { currency: 'EUR', amount: 900 },
    { currency: 'USD', amount: -500 },
  ];
  assert.deepEqual(
    shown([
      row(1, 'EUR', 900, { hasMore: true, currencies }),
      row(2, 'USD', 500),
      row(3, 'USD', 0, { hasMore: true }),
    ]),
    [
      [1, 'EUR', 900, false],
      [1, 'USD', -500, false],
      [2, 'USD', 500, false],
      [3, 'USD', 0, true],
    ],
  );
});

it('keeps the largest balance and its * when the server sends no currencies', () => {
  assert.deepEqual(shown([row(1, 'EUR', 900, { hasMore: true })]), [[1, 'EUR', 900, true]]);
});
