/**
 * Changing the split type before entering an amount (web and app share the store). It must end up
 * as when the amount is entered first: a type change alone never changes who owes what.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { type Group, SplitType } from '@prisma/client';

import { getExpenseToSave, useAddExpenseStore } from '~/store/addStore';
import { SPLIT_TYPES, createUser } from './helpers/multiPayerArbitraries';

const [me, friend, third, fourth] = [1, 2, 3, 4].map(createUser) as [
  ReturnType<typeof createUser>,
  ReturnType<typeof createUser>,
  ReturnType<typeof createUser>,
  ReturnType<typeof createUser>,
];
const state = () => useAddExpenseStore.getState();
const { actions } = state();

const shares = () => state().participants.map((p) => p.splitShare);
const setShares = (...values: number[]) =>
  values.forEach((splitShare, index) =>
    actions.addOrUpdateParticipant({ ...state().participants[index]!, splitShare }),
  );
const saved = () => {
  assert.equal(state().canSplitScreenClosed, true, state().splitType);
  return getExpenseToSave(state()).participants.map((p) => p.amount);
};
const start = (...others: (typeof me)[]) => {
  actions.setCurrentUser(me);
  actions.resetState();
  others.forEach((user) => actions.addOrUpdateParticipant(user));
};
/** Every sequence of up to `length` split types. */
const sequences = (length: number): SplitType[][] =>
  0 === length
    ? [[]]
    : [[], ...sequences(length - 1).flatMap((rest) => SPLIT_TYPES.map((type) => [type, ...rest]))];

beforeEach(() => start(friend));

void describe('changing the split type before entering an amount', () => {
  void it('gives everyone a share, not only the friend who was added', () => {
    actions.setSplitType(SplitType.SHARE);
    assert.deepEqual(shares(), [1, 1]);
    actions.setAmount(100);
    assert.deepEqual(saved(), [50, -50]);
  });

  void it('starts every type as an even split', () => {
    const cases: [SplitType, without: number[], withAmount: number[]][] = [
      [SplitType.PERCENTAGE, [50, 50], [50, 50]],
      [SplitType.EXACT, [0, 0], [50, 50]],
      [SplitType.SHARE, [1, 1], [1, 1]],
      [SplitType.ADJUSTMENT, [0, 0], [0, 0]],
    ];
    cases.forEach(([splitType, without, withAmount]) => {
      start(friend);
      actions.setSplitType(splitType);
      assert.deepEqual(shares(), without, splitType);
      // Typed key by key: exact amounts follow until one is changed by hand
      [1, 10, 100].forEach((amount) => actions.setAmount(amount));
      assert.deepEqual(shares(), withAmount, splitType);
      assert.deepEqual(saved(), [50, -50], splitType);
    });
  });

  void it('keeps an even split through any changes of type, before and after the amount', () => {
    [[friend], [friend, third], [friend, third, fourth]].forEach((others) => {
      [100, 0.01, 99.99, -100, 21_474_836.47].forEach((amount) => {
        start(...others);
        actions.setAmount(amount);
        const even = saved();
        sequences(2).forEach((before) =>
          sequences(2).forEach((after) => {
            start(...others);
            before.forEach(actions.setSplitType);
            actions.setAmount(amount);
            assert.deepEqual(saved(), even, `${before.join()} then ${amount}`);
            after.forEach(actions.setSplitType);
            assert.deepEqual(saved(), even, `${before.join()} then ${amount}, ${after.join()}`);
          }),
        );
      });
    });
  });

  void it('leaves out only who was unticked', () => {
    SPLIT_TYPES.forEach((splitType) => {
      start(friend, third);
      actions.addOrUpdateParticipant({ ...state().participants[1]!, splitShare: 0 });
      actions.setSplitType(splitType);
      actions.setAmount(100);
      assert.deepEqual(saved(), [50, 0, -50], splitType);
      actions.setSplitType(SplitType.EQUAL);
      assert.deepEqual(
        shares().map((share) => 0 !== share),
        [true, false, true],
      );
    });
  });

  void it('keeps the proportions of values typed without an amount', () => {
    SPLIT_TYPES.filter((type) => SplitType.EQUAL !== type).forEach((splitType) => {
      start(friend);
      actions.setSplitType(SplitType.SHARE);
      setShares(1, 3);
      actions.setSplitType(splitType);
      actions.setAmount(100);
      assert.deepEqual(saved(), [75, -75], splitType);
    });
  });

  void it('gives typed values back after looking at another type', () => {
    actions.setSplitType(SplitType.ADJUSTMENT);
    setShares(0, 5);
    // An adjustment leaves nobody out, and 5.00 is not 5 shares
    actions.setSplitType(SplitType.EQUAL);
    assert.deepEqual(shares(), [1, 1]);
    actions.setSplitType(SplitType.SHARE);
    assert.deepEqual(shares(), [1, 1]);
    actions.setSplitType(SplitType.ADJUSTMENT);
    assert.deepEqual(shares(), [0, 5]);
    actions.setAmount(100);
    assert.deepEqual(saved(), [52.5, -52.5]);
  });

  void it('keeps a value changed by hand when the amount changes', () => {
    actions.setSplitType(SplitType.EXACT);
    actions.setAmount(100);
    setShares(30, 70);
    actions.setAmount(200);
    assert.deepEqual(shares(), [30, 70]);
    assert.equal(state().canSplitScreenClosed, false);
  });

  void it('is the same for people added, removed or replaced, and another payer, afterwards', () => {
    SPLIT_TYPES.forEach((splitType) => {
      start(friend);
      actions.setSplitType(splitType);
      actions.addOrUpdateParticipant(third);
      actions.addOrUpdateParticipant(fourth);
      actions.removeParticipant(third.id);
      actions.setPaidBy(friend);
      actions.setAmount(100);
      assert.deepEqual(saved(), [-33.34, 66.67, -33.33], splitType);
      actions.replaceParticipant(fourth.id, third);
      actions.removeLastParticipant();
      assert.deepEqual(
        state().participants.map((p) => p.id),
        [me.id, friend.id],
      );
      assert.deepEqual(saved(), [-50, 50], splitType);
    });
  });

  void it('takes the split along to a group', () => {
    actions.setSplitType(SplitType.SHARE);
    actions.selectGroup({ id: 1, defaultCurrency: 'USD' } as Group, [me, friend]);
    assert.equal(state().splitType, SplitType.SHARE);
    actions.setAmount(100);
    assert.deepEqual(saved(), [50, -50]);
  });

  void it('is over the limit until the amount is lowered', () => {
    SPLIT_TYPES.forEach((splitType) => {
      start(friend);
      actions.setSplitType(splitType);
      actions.setAmount(50_000_000);
      assert.equal(state().canSplitScreenClosed, false, splitType);
      actions.setAmount(5_000_000);
      assert.deepEqual(saved(), [2_500_000, -2_500_000], splitType);
    });
  });
});
