/**
 * Changing the currency in the add form (web and app share the store) keeps the amount shown and
 * the amount saved the same, also after the field is focused and left, which rewrites its text.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Group, type User } from '@prisma/client';

import { useAddExpenseStore } from '~/store/addStore';
import { enterAmount, leaveAmountText, parseAmountText } from '~/utils/amountInput';
import { toInteger } from '~/utils/numbers';

const [me, friend] = [1, 2].map((id) => ({ id, name: `User ${id}`, currency: 'USD' }) as User) as [
  User,
  User,
];
const yenGroup = { id: 1, defaultCurrency: 'JPY' } as Group;
const state = () => useAddExpenseStore.getState();
const { actions } = state();

const type = (text: string) => {
  const { amountStr, amount } = enterAmount(text, { currency: state().currency });
  actions.setAmountStr(amountStr);
  actions.setAmount(amount);
};

const start = (text: string, currency = 'USD') => {
  actions.setPreferredCurrency(currency);
  actions.setCurrentUser(me);
  actions.resetState();
  type(text);
};

/** Leaves the field, then checks its text is the amount saved. */
const assertShownIsSaved = (text: string, cents: number) => {
  const { amountStr, currency } = state();
  const left = leaveAmountText(amountStr, { currency });
  assert.equal(left, text);
  assert.equal(toInteger(parseAmountText(left, { currency }) ?? 0), cents);
  assert.equal(toInteger(state().amount), cents);
};

void describe('changing the currency after typing an amount', () => {
  const changes: [name: string, change: () => void][] = [
    ['picking one', () => actions.setCurrency('JPY')],
    ['setting a group', () => actions.setGroup(yenGroup)],
    [
      'choosing a group with its members',
      () => actions.selectGroup(yenGroup as never, [me, friend]),
    ],
  ];
  changes.forEach(
    ([name, change]) =>
      void it(`${name} keeps the amount shown and saved the same`, () => {
        for (const [typed, from, text, cents] of [
          ['1.500', 'KWD', '1.5', 150],
          // Saved in cents, so a third decimal can't come back as thousands
          ['1.234', 'KWD', '1.23', 123],
          ['-1.500', 'KWD', '-1.5', -150],
          ['1,500', 'USD', '1500', 150000],
          ['12,50', 'USD', '12.5', 1250],
          ['', 'USD', '', 0],
          ['-', 'USD', '-', 0],
          // Refused, so nothing is saved: it must not turn into an amount only shown
          ['1.500', 'USD', '', 0],
        ] as const) {
          start(typed, from);
          change();
          assert.equal(state().currency, 'JPY');
          assertShownIsSaved(text, cents);
        }
      }),
  );

  void it('removing the group goes back to the own currency the same way', () => {
    start('');
    actions.setGroup(yenGroup);
    type('1.500');
    actions.setGroup(undefined);
    assert.equal(state().currency, 'USD');
    assertShownIsSaved('1500', 150000);
  });

  void it('keeps the text as typed when the currency stays the same', () => {
    start('1.50');
    actions.setCurrency('USD');
    actions.setGroup({ ...yenGroup, defaultCurrency: 'USD' });
    assert.equal(state().amountStr, '1.50');
  });
});
