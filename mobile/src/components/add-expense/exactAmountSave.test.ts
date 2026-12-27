/**
 * Exact amounts chosen before the amount: nothing is filled in that wasn't typed, a blank is 0, and
 * they are saved only when they add up. Pressing Save checks `getSaveProblem` first (useSaveExpense).
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { SplitType } from '@prisma/client';

import { createUser } from '~/tests/helpers/multiPayerArbitraries';

import { getExpenseToSave, useAddExpenseStore } from '@/store/addExpenseStore';

import { getSaveProblem } from './saveValidation';
import { enterSplitText, getSplitEditorClosing } from './splitStatus';

const state = () => useAddExpenseStore.getState();
const { actions } = state();
const SPLIT_MISMATCH = { reason: 'split_mismatch', field: 'split' };

beforeEach(() => {
  actions.setCurrentUser(createUser(1));
  actions.resetState();
  actions.addOrUpdateParticipant(createUser(2));
  actions.setDescription('Dinner');
  actions.setSplitType(SplitType.EXACT);
  actions.setAmount(100);
});

test('exact amounts are refused while none was entered', () => {
  assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);
});

[0, 1].forEach((index) =>
  test(`the amount typed for person ${index} is saved once it adds up, with the other blank`, () => {
    enterSplitText(state().participants[index]!, '60');
    assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);
    // Done is off, but the editor can still be left
    assert.deepEqual(getSplitEditorClosing(state()), { canConfirm: false, canDismiss: true });

    enterSplitText(state().participants[index]!, '100');
    assert.equal(state().participants[1 - index]!.splitShare, undefined);
    assert.equal(getSaveProblem(state()), undefined);
    assert.equal(getSplitEditorClosing(state()).canConfirm, true);
    assert.deepEqual(
      getExpenseToSave(state()).participants.map((p) => p.amount),
      0 === index ? [0, 0] : [100, -100],
    );
  }),
);
