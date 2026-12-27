/**
 * Pressing Save on the web's real form page, after choosing exact amounts before the amount. Nothing
 * is filled in that wasn't typed, a blank is 0, and it is saved only when the amounts add up. The
 * app's save is tested in mobile's exactAmountSave.test.ts.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { SplitType } from '@prisma/client';

import { useAddExpenseStore } from '~/store/addStore';
import { createUser } from './helpers/multiPayerArbitraries';
import { pressSave } from './helpers/pressSave';

const [me, friend] = [createUser(1), createUser(2)];
const state = () => useAddExpenseStore.getState();
const { actions } = state();

const enter = (index: number, splitShare: number) =>
  actions.addOrUpdateParticipant({ ...state().participants[index]!, splitShare });

void describe('saving exact amounts on the web', () => {
  beforeEach(() => {
    actions.setCurrentUser(me);
    actions.resetState();
    actions.addOrUpdateParticipant(friend);
    actions.setDescription('Dinner');
    actions.setSplitType(SplitType.EXACT);
    actions.setAmount(100);
  });

  void it('opens the split instead while nothing was entered', async () => {
    assert.equal(await pressSave(), undefined);
    assert.equal(state().splitScreenOpen, true);
  });

  [0, 1].forEach(
    (index) =>
      void it(`saves the amount typed for person ${index} once it adds up, with the other blank`, async () => {
        enter(index, 60);
        assert.equal(await pressSave(), undefined);
        assert.equal(state().splitScreenOpen, true);

        enter(index, 100);
        assert.equal(state().participants[1 - index]!.splitShare, undefined);
        assert.deepEqual(
          await pressSave(),
          0 === index
            ? [
                [1, 0],
                [2, 0],
              ]
            : [
                [1, 100],
                [2, -100],
              ],
        );
      }),
  );
});
