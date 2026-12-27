/** The key a new expense is saved with: the same for every try of one draft, new for the next. */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { getSaveKey, useAddExpenseStore } from '@/store/addExpenseStore';

let made = 0;
const newKey = () => `key-${(made += 1)}`;
const keyFor = (input: unknown) => getSaveKey(input, newKey);
const coffee = { name: 'Coffee', amount: 4.5, expenseDate: new Date('2026-12-01T12:00:00Z') };

describe('getSaveKey', () => {
  beforeEach(() => useAddExpenseStore.getState().actions.resetState());

  it('reuses the key when the same expense is sent again', () => {
    assert.equal(keyFor(coffee), keyFor({ ...coffee }));
  });

  it('gives an edited expense a new key', () => {
    const key = keyFor(coffee);
    assert.notEqual(keyFor({ ...coffee, amount: 5 }), key);
    assert.notEqual(keyFor({ ...coffee, expenseDate: new Date('2026-12-02T12:00:00Z') }), key);
  });

  it('gives an identical expense in the next form a new key', () => {
    const key = keyFor(coffee);
    useAddExpenseStore.getState().actions.resetState();
    assert.notEqual(keyFor(coffee), key);
  });
});
