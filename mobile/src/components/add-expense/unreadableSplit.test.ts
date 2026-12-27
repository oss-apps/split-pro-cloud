/**
 * A split value that can't be read counts as 0, which can still add up. Save must refuse it however
 * the split editor was closed, and the editor must show it again. Pressing Save checks
 * `getSaveProblem` first (useSaveExpense).
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { type Group, SplitType } from '@prisma/client';

import { createUser } from '~/tests/helpers/multiPayerArbitraries';
import { MAX_AMOUNT_CENTS, toFixedNumber } from '~/utils/numbers';

import { getExpenseToSave, getUnreadableSplit, useAddExpenseStore } from '@/store/addExpenseStore';

import { getSaveProblem } from './saveValidation';
import { enterSplitText, getSplitEditorClosing } from './splitStatus';

const [me, friend, member] = [createUser(1), createUser(2), createUser(3)];
const state = () => useAddExpenseStore.getState();
const { actions } = state();

const type = (userId: number, text: string) =>
  enterSplitText(
    state().participants.find((p) => userId === p.id)!,
    text,
  );

const openEditor = (splitType: SplitType) => {
  actions.setSplitType(splitType);
  actions.setSplitScreenOpen(true);
};

/** Swiped down, tapped outside or Android's back: the sheet only reports that it closed. */
const dismiss = () => actions.setSplitScreenOpen(false);

const SPLIT_MISMATCH = { reason: 'split_mismatch', field: 'split' };

beforeEach(() => {
  actions.setPreferredCurrency('USD');
  actions.setCurrentUser(me);
  actions.resetState();
  actions.addOrUpdateParticipant(friend);
  actions.setAmountStr('3000');
  actions.setAmount(3000);
  actions.setDescription('Dinner');
});

const refused = [
  [SplitType.ADJUSTMENT, '1.2.3'],
  [SplitType.ADJUSTMENT, '1,2345,6'],
  [SplitType.SHARE, '1.2.3'],
  [SplitType.PERCENTAGE, '50%%'],
  [SplitType.EXACT, 'abc'],
] as const;

refused.forEach(([splitType, text]) =>
  test(`${splitType}: "${text}" can't be saved after the editor was dismissed`, () => {
    openEditor(splitType);
    type(friend.id, text);
    dismiss();
    assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);
    // Reopened to fix it, with what was typed
    assert.equal(state().splitScreenOpen, false);
    actions.setSplitScreenOpen(true);
    assert.deepEqual(getUnreadableSplit(state()), { [friend.id]: text });
  }),
);

test('the reviewed case: an ambiguous adjustment is refused, then saved once it is fixed', () => {
  // Refused in every locale: the other separator is the one that could be either
  const text = (1.5).toLocaleString().includes(',') ? '1,500' : '1.500';
  openEditor(SplitType.ADJUSTMENT);
  type(friend.id, text);
  dismiss();
  assert.equal(state().canSplitScreenClosed, true);
  assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);

  type(friend.id, '1500');
  assert.equal(getSaveProblem(state()), undefined);
  assert.deepEqual(getExpenseToSave(state()).participants, [
    { userId: me.id, amount: 2250 },
    { userId: friend.id, amount: -2250 },
  ]);
});

test('another split type is not built from an unreadable value', () => {
  openEditor(SplitType.SHARE);
  type(friend.id, '1.2.3');
  actions.setSplitType(SplitType.EXACT);
  assert.equal(state().splitType, SplitType.SHARE);
  type(friend.id, '1');
  actions.setSplitType(SplitType.EXACT);
  assert.equal(state().splitType, SplitType.EXACT);
  assert.equal(getSaveProblem(state()), undefined);
});

test('stays refused when the currency or the amount changes', () => {
  openEditor(SplitType.ADJUSTMENT);
  type(friend.id, '1.2.3');
  dismiss();
  actions.setCurrency('JPY');
  actions.setAmount(5000);
  assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);
});

test('stays with the person: gone when they leave, moved when their invite returns', () => {
  openEditor(SplitType.SHARE);
  type(friend.id, '1.2.3');
  actions.removeParticipant(friend.id);
  actions.addOrUpdateParticipant(friend);
  assert.deepEqual(getUnreadableSplit(state()), {});

  const invite = { ...createUser(9), id: -1 };
  actions.addOrUpdateParticipant(invite);
  type(invite.id, '1.2.3');
  actions.replaceParticipant(invite.id, member);
  assert.deepEqual(getUnreadableSplit(state()), { [member.id]: '1.2.3' });
  assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);
});

test('stays refused in a group that takes over the split, and is gone in a new form', () => {
  openEditor(SplitType.SHARE);
  type(friend.id, '1.2.3');
  dismiss();
  actions.selectGroup({ id: 1, defaultCurrency: 'USD' } as Group, [me, friend]);
  assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);
  // Starting over is an equal split, without the value
  actions.setGroup(undefined);
  actions.setParticipants([me, friend]);
  assert.equal(getSaveProblem(state()), undefined);

  actions.resetState();
  assert.equal(state().unreadableSplit, undefined);
});

const SPLIT_TYPES = [
  SplitType.EQUAL,
  SplitType.PERCENTAGE,
  SplitType.EXACT,
  SplitType.SHARE,
  SplitType.ADJUSTMENT,
];
const closing = () => getSplitEditorClosing(state());
const setAmount = (amount: number) => {
  actions.setAmountStr(String(amount));
  actions.setAmount(amount);
};

SPLIT_TYPES.forEach((splitType) =>
  test(`${splitType}: the editor closes with an amount over the limit, and Save refuses it`, () => {
    openEditor(splitType);
    assert.equal(state().splitType, splitType);
    for (const amount of [25_000_000, -25_000_000]) {
      setAmount(amount);
      actions.setCurrency('IDR');
      assert.equal(state().canSplitScreenClosed, false);
      assert.deepEqual(closing(), { canConfirm: true, canDismiss: true });
      assert.deepEqual(getSaveProblem(state()), { reason: 'amount_too_large', field: 'amount' });
    }
  }),
);

test('a refused value keeps the editor open until it is fixed, also over the limit', () => {
  openEditor(SplitType.SHARE);
  for (const amount of [3000, 25_000_000]) {
    setAmount(amount);
    type(friend.id, '1.2.3');
    assert.deepEqual(closing(), { canConfirm: false, canDismiss: false });
    type(friend.id, '');
    assert.equal(closing().canDismiss, true);
    type(friend.id, '1');
    assert.deepEqual(closing(), { canConfirm: true, canDismiss: true });
  }
});

test('changing the split type over the limit, then lowering the amount, saves the right shares', () => {
  setAmount(50_000_000);
  openEditor(SplitType.PERCENTAGE);
  openEditor(SplitType.EQUAL);
  dismiss();
  assert.deepEqual(getSaveProblem(state()), { reason: 'amount_too_large', field: 'amount' });
  setAmount(5_000_000);
  assert.equal(getSaveProblem(state()), undefined);
  assert.deepEqual(getExpenseToSave(state()).participants, [
    { userId: me.id, amount: 2_500_000 },
    { userId: friend.id, amount: -2_500_000 },
  ]);
});

test('while an invite is pending the editor can be dismissed, whatever is in it', () => {
  openEditor(SplitType.SHARE);
  type(friend.id, '1.2.3');
  useAddExpenseStore.setState({ pendingInviteSplit: { [-1]: 1 } });
  assert.equal(closing().canDismiss, true);
  assert.deepEqual(getSaveProblem(state()), { reason: 'invite_pending' });
});

test('in every state the editor can be closed, unless it shows a refused value to fix', () => {
  const limit = toFixedNumber(MAX_AMOUNT_CENTS);
  const amounts = [0, 0.01, 10, -10, limit, -limit, limit + 0.01, -limit - 0.01, 1e12, 1e300];
  const texts = ['', '0', '1', '50', '100', '1000000', '99999999999', '33,333', 'abc', '1.2.3'];
  const seen = { keptOpen: 0, incomplete: 0, overLimit: 0, checked: 0 };

  for (const splitType of [...SPLIT_TYPES, SplitType.SETTLEMENT]) {
    for (const people of [[me], [me, friend], [me, friend, member]]) {
      for (const amount of amounts) {
        for (const mine of texts) {
          for (const theirs of texts) {
            for (const pendingInviteSplit of [{}, { [-1]: 1 }] as Record<number, number>[]) {
              actions.resetState();
              actions.setDescription('Dinner');
              people.slice(1).forEach((person) => actions.addOrUpdateParticipant(person));
              if (SplitType.SETTLEMENT === splitType) {
                useAddExpenseStore.setState({ splitType });
              } else {
                actions.setSplitType(splitType);
              }
              setAmount(amount);
              if (SplitType.EQUAL === splitType) {
                state().participants.forEach((p, index) =>
                  actions.addOrUpdateParticipant({
                    ...p,
                    splitShare: '0' === (0 === index ? mine : theirs) ? 0 : 1,
                  }),
                );
              } else if (SplitType.SETTLEMENT !== splitType) {
                type(me.id, mine);
                people.slice(1).forEach((person) => type(person.id, theirs));
              }
              useAddExpenseStore.setState({ pendingInviteSplit });

              const { canConfirm, canDismiss } = closing();
              const refused = Object.keys(getUnreadableSplit(state()));
              const message = JSON.stringify([splitType, people.length, amount, mine, theirs]);
              const canBeFixed = 0 < refused.length && 0 === Object.keys(pendingInviteSplit).length;
              assert.equal(canConfirm || canDismiss, !canBeFixed, message);
              // Closing is no way around the checks
              if (!state().canSplitScreenClosed || refused.length) {
                assert.ok(getSaveProblem(state()), message);
              }
              seen.checked += 1;
              seen.keptOpen += Number(canBeFixed);
              seen.incomplete += Number(!state().canSplitScreenClosed && Math.abs(amount) <= limit);
              seen.overLimit += Number(Math.abs(amount) > limit);
            }
          }
        }
      }
    }
  }
  assert.ok(
    Object.values(seen).every((count) => 100 < count),
    JSON.stringify(seen),
  );
});
