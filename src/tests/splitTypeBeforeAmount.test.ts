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

  void it('keeps typed values as they are, in the smallest whole shares for percentages', () => {
    const cases: [from: SplitType, typed: number[], to: SplitType, shown: number[]][] = [
      [SplitType.SHARE, [30, 70], SplitType.PERCENTAGE, [30, 70]],
      [SplitType.SHARE, [1, 3], SplitType.ADJUSTMENT, [1, 3]],
      [SplitType.EXACT, [30, 70], SplitType.SHARE, [30, 70]],
      [SplitType.ADJUSTMENT, [2, 5], SplitType.EXACT, [2, 5]],
      [SplitType.PERCENTAGE, [50, 50], SplitType.SHARE, [1, 1]],
      [SplitType.PERCENTAGE, [25, 75], SplitType.SHARE, [1, 3]],
      [SplitType.PERCENTAGE, [0, 100], SplitType.SHARE, [0, 1]],
      // No whole shares: 1 and 2.33 would only be nearly the same
      [SplitType.PERCENTAGE, [30, 70], SplitType.SHARE, [30, 70]],
      [SplitType.PERCENTAGE, [-100, 200], SplitType.SHARE, [-100, 200]],
      [SplitType.PERCENTAGE, [0, 0], SplitType.SHARE, [0, 0]],
    ];
    cases.forEach(([from, typed, to, shown]) => {
      start(friend);
      actions.setSplitType(from);
      setShares(...typed);
      actions.setSplitType(to);
      assert.deepEqual(shares(), shown, `${from} ${typed.join()} as ${to}`);
    });
  });

  void it('adds someone to the equal split on the screen, whatever was typed before', () => {
    [SplitType.SHARE, SplitType.PERCENTAGE, SplitType.EXACT].forEach((splitType) => {
      start(friend);
      actions.setSplitType(splitType);
      setShares(1, 3);
      actions.setSplitType(SplitType.EQUAL);
      actions.addOrUpdateParticipant(third);
      actions.setAmount(100);
      assert.deepEqual(saved(), [66.66, -33.33, -33.33], splitType);
    });
  });

  void it('starts even while someone in the split has no value yet', () => {
    [SplitType.EQUAL, SplitType.SHARE, SplitType.PERCENTAGE].forEach((splitType) => {
      start(friend);
      actions.setSplitType(SplitType.EXACT);
      actions.addOrUpdateParticipant({ ...state().participants[1]!, splitShare: 30 });
      actions.setSplitType(splitType);
      actions.setAmount(100);
      assert.deepEqual(saved(), [50, -50], splitType);
    });
    // But a 0 typed by hand leaves them out
    start(friend);
    actions.setSplitType(SplitType.EXACT);
    setShares(5, 30);
    setShares(0);
    actions.setSplitType(SplitType.EQUAL);
    actions.setAmount(100);
    assert.deepEqual(saved(), [100, -100]);
  });

  void it('still leaves out who was unticked before an adjustment', () => {
    [SplitType.EQUAL, SplitType.SHARE, SplitType.PERCENTAGE, SplitType.EXACT].forEach((type) => {
      start(friend, third);
      actions.addOrUpdateParticipant({ ...state().participants[2]!, splitShare: 0 });
      actions.setSplitType(SplitType.ADJUSTMENT);
      actions.addOrUpdateParticipant({ ...state().participants[1]!, splitShare: 5 });
      actions.setSplitType(type);
      actions.setAmount(100);
      assert.deepEqual(saved(), [50, -50, 0], type);
    });
  });

  void it('still leaves out a deleted member of a group after an adjustment', () => {
    const deleted = { ...third, deletedAt: new Date() };
    actions.selectGroup({ id: 1, defaultCurrency: 'USD' } as Group, [me, friend, deleted]);
    actions.setSplitType(SplitType.ADJUSTMENT);
    actions.addOrUpdateParticipant({ ...state().participants[1]!, splitShare: 5 });
    actions.setSplitType(SplitType.EQUAL);
    actions.setAmount(100);
    assert.deepEqual(shares(), [1, 1, 0]);
    assert.deepEqual(saved(), [50, -50]);
  });

  void it('shows even percentages with two decimals that add up', () => {
    actions.addOrUpdateParticipant(third);
    actions.setSplitType(SplitType.PERCENTAGE);
    assert.deepEqual(shares(), [33.34, 33.33, 33.33]);
    actions.addOrUpdateParticipant(fourth);
    assert.deepEqual(shares(), [25, 25, 25, 25]);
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

  void it('stays even for people added, removed or replaced and another payer afterwards', () => {
    SPLIT_TYPES.forEach((splitType) => {
      start(friend);
      actions.setSplitType(splitType);
      actions.addOrUpdateParticipant(third);
      actions.removeParticipant(friend.id);
      actions.replaceParticipant(third.id, fourth);
      actions.addOrUpdateParticipant(friend);
      actions.addOrUpdateParticipant(third);
      actions.removeLastParticipant();
      actions.setPaidBy(friend);
      actions.setAmount(100);
      assert.deepEqual(
        state().participants.map((p) => p.id),
        [me.id, fourth.id, friend.id],
      );
      assert.deepEqual(saved(), [-33.34, -33.33, 66.67], splitType);
    });
  });

  void it('leaves out whoever replaces someone who was left out', () => {
    actions.addOrUpdateParticipant(third);
    actions.addOrUpdateParticipant({ ...state().participants[2]!, splitShare: 0 });
    actions.setSplitType(SplitType.ADJUSTMENT);
    actions.replaceParticipant(third.id, fourth);
    actions.setSplitType(SplitType.EQUAL);
    actions.setAmount(100);
    assert.deepEqual(saved(), [50, -50, 0]);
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
