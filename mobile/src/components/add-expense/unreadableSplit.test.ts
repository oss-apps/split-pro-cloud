/**
 * A split value that can't be read counts as 0, which can still add up. Save must refuse it however
 * the split editor was closed, and the editor must show it again. Pressing Save checks
 * `getSaveProblem` first (useSaveExpense).
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { type Group, SplitType } from '@prisma/client';

import { createUser } from '~/tests/helpers/multiPayerArbitraries';

import { getExpenseToSave, getUnreadableSplit, useAddExpenseStore } from '@/store/addExpenseStore';

import { getSaveProblem } from './saveValidation';
import { enterSplitText } from './splitStatus';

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
