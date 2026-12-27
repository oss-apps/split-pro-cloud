/** Cancel asks before dropping changes: only when the form differs from how it was opened. */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { SplitType, type User } from '@prisma/client';

import { useAddExpenseStore } from '@/store/addExpenseStore';

import { getFormSnapshot } from './formChanges';

const person = (id: number) => ({ id, name: `P${id}` }) as User;

it('notices who paid what, even when the main payer stays the same', () => {
  const { actions } = useAddExpenseStore.getState();
  actions.setCurrentUser(person(1));
  actions.resetState();
  actions.setParticipants([person(1), person(2)]);
  actions.setAmount(100);
  const snapshot = () => getFormSnapshot(useAddExpenseStore.getState());
  const opened = snapshot();

  actions.setPayers([
    { userId: 1, paid: 6000 },
    { userId: 2, paid: 4000 },
  ]);
  assert.equal(useAddExpenseStore.getState().paidBy?.id, 1);
  const several = snapshot();
  assert.notEqual(several, opened);

  actions.setPayers([
    { userId: 1, paid: 7000 },
    { userId: 2, paid: 3000 },
  ]);
  assert.notEqual(snapshot(), several);

  // Back to how it was, in another order: nothing to discard
  actions.setPayers([
    { userId: 2, paid: 4000 },
    { userId: 1, paid: 6000 },
  ]);
  assert.equal(snapshot(), several);
  actions.setPaidBy(person(1));
  assert.equal(snapshot(), opened);
});

it('has nothing to discard after adding and removing someone, or looking at another split', () => {
  const { actions } = useAddExpenseStore.getState();
  const snapshot = () => getFormSnapshot(useAddExpenseStore.getState());
  actions.setCurrentUser(person(1));
  actions.resetState();
  const opened = snapshot();
  actions.addOrUpdateParticipant(person(2));
  assert.notEqual(snapshot(), opened);
  actions.setSplitType(SplitType.SHARE);
  actions.setSplitType(SplitType.EQUAL);
  actions.removeParticipant(2);
  assert.equal(snapshot(), opened);
});
