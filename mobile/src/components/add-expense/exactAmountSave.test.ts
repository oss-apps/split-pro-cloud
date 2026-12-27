/**
 * An exact amount that wasn't entered must not be saved as 0, although what was entered adds up.
 * Pressing Save checks `getSaveProblem` first (useSaveExpense).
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
  test(`an exact amount for only person ${index} is refused until the other has a 0`, () => {
    enterSplitText(state().participants[index]!, '100');
    assert.deepEqual(getSaveProblem(state()), SPLIT_MISMATCH);
    // Done is off, but the editor can still be left
    assert.deepEqual(getSplitEditorClosing(state()), { canConfirm: false, canDismiss: true });

    enterSplitText(state().participants[1 - index]!, '0');
    assert.equal(getSaveProblem(state()), undefined);
    assert.deepEqual(
      getExpenseToSave(state()).participants.map((p) => p.amount),
      0 === index ? [0, 0] : [100, -100],
    );
  }),
);
