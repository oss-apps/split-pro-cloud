/**
 * Changing the split type before entering an amount (web and app share the store). An even split
 * stays the even split of the new type. Everything else is as on main: splitTypeFuzz.test.ts
 * compares it with main's store.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { type Group, SplitType } from '@prisma/client';

import { getEditFormState, getExpenseToSave, useAddExpenseStore } from '~/store/addStore';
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

const setShare = (id: number, splitShare: number) =>
  actions.addOrUpdateParticipant({ ...state().participants.find((p) => p.id === id)!, splitShare });

beforeEach(() => start(friend));

void describe('changing the split type before entering an amount', () => {
  void it('gives everyone the even split of the new type', () => {
    const cases: [SplitType, shown: (number | undefined)[]][] = [
      [SplitType.EQUAL, [undefined, 1, 1]],
      [SplitType.SHARE, [1, 1, 1]],
      [SplitType.PERCENTAGE, [33.34, 33.33, 33.33]],
      [SplitType.ADJUSTMENT, [undefined, undefined, undefined]],
    ];
    cases.forEach(([splitType, shown]) => {
      start(friend, third);
      actions.setSplitType(splitType);
      assert.deepEqual(shares(), shown, splitType);
      [1, 10, 100].forEach((amount) => actions.setAmount(amount));
      assert.deepEqual(saved(), [66.66, -33.33, -33.33], splitType);
    });
  });

  void it('fills in no exact amounts', () => {
    actions.setSplitType(SplitType.EXACT);
    assert.deepEqual(shares(), [undefined, undefined]);
    actions.setAmount(100);
    assert.equal(state().canSplitScreenClosed, false);
  });

  void it('stays even through any changes of type', () => {
    [[friend], [friend, third, fourth]].forEach((others) =>
      [100, 0.01, 99.99, -100, 21_474_836.47].forEach((amount) => {
        start(...others);
        actions.setAmount(amount);
        const even = saved();
        sequences(3).forEach((types) => {
          start(...others);
          types.forEach(actions.setSplitType);
          actions.setAmount(amount);
          if (SplitType.EXACT !== types.at(-1)) {
            assert.deepEqual(saved(), even, `${types.join()} then ${amount}`);
          }
        });
      }),
    );
  });

  void it('leaves out only who was unticked', () => {
    sequences(2).forEach((types) => {
      start(friend, third);
      setShare(friend.id, 0);
      types.forEach(actions.setSplitType);
      actions.setSplitType(SplitType.SHARE);
      assert.deepEqual(shares(), [1, 0, 1], types.join());
      actions.setAmount(100);
      assert.deepEqual(saved(), [50, 0, -50], types.join());
    });
  });

  void it('leaves everyone out who was unticked', () => {
    sequences(2).forEach((types) => {
      start(friend);
      setShares(0, 0);
      types.forEach(actions.setSplitType);
      actions.setSplitType(SplitType.EQUAL);
      assert.deepEqual(shares(), [0, 0], types.join());
      actions.setAmount(100);
      assert.equal(state().canSplitScreenClosed, false, types.join());
    });
  });

  void it('keeps the numbers of an uneven split, also through an equal one', () => {
    const cases: [from: SplitType, typed: number[], to: SplitType][] = [
      [SplitType.SHARE, [2, 1], SplitType.SHARE],
      [SplitType.PERCENTAGE, [25, 75], SplitType.PERCENTAGE],
      [SplitType.PERCENTAGE, [55, 45], SplitType.PERCENTAGE],
      [SplitType.PERCENTAGE, [25, 75], SplitType.SHARE],
      [SplitType.ADJUSTMENT, [2, 5], SplitType.EXACT],
    ];
    cases.forEach(([from, typed, to]) => {
      start(friend);
      actions.setSplitType(from);
      setShares(...typed);
      actions.setSplitType(SplitType.EQUAL);
      actions.setSplitType(to);
      assert.deepEqual(shares(), typed, `${from} ${typed.join()} as ${to}`);
    });
  });

  void it("keeps a group's uneven default split through an equal one", () => {
    const group = {
      id: 1,
      defaultCurrency: 'USD',
      defaultSplitType: SplitType.PERCENTAGE,
      defaultSplitShares: { 1: 25, 2: 75 },
    } as unknown as Group;
    start();
    actions.selectGroup(group, [me, friend]);
    assert.deepEqual(shares(), [25, 75]);
    actions.setSplitType(SplitType.EQUAL);
    actions.setSplitType(SplitType.PERCENTAGE);
    actions.setAmount(100);
    assert.deepEqual(saved(), [75, -75]);
  });

  void it('reads the same number for everyone as an even split', () => {
    actions.setSplitType(SplitType.SHARE);
    setShares(3, 3);
    actions.setSplitType(SplitType.PERCENTAGE);
    assert.deepEqual(shares(), [50, 50]);
    // The percentages of three are still even for two of them
    start(friend, third);
    actions.setSplitType(SplitType.PERCENTAGE);
    actions.removeParticipant(third.id);
    assert.deepEqual(shares(), [33.34, 33.33]);
    actions.setSplitType(SplitType.SHARE);
    assert.deepEqual(shares(), [1, 1]);
  });

  void it('is even while only one of them has a number', () => {
    [SplitType.EQUAL, SplitType.SHARE, SplitType.PERCENTAGE].forEach((splitType) => {
      start(friend);
      actions.setSplitType(SplitType.EXACT);
      setShare(friend.id, 30);
      actions.setSplitType(splitType);
      actions.setAmount(100);
      assert.deepEqual(saved(), [50, -50], splitType);
    });
  });

  void it('still leaves out who was unticked before an adjustment', () => {
    [SplitType.EQUAL, SplitType.SHARE, SplitType.PERCENTAGE].forEach((splitType) => {
      start(friend, third);
      setShare(third.id, 0);
      actions.setSplitType(SplitType.ADJUSTMENT);
      setShare(friend.id, 5);
      actions.setSplitType(splitType);
      actions.setAmount(100);
      assert.deepEqual(saved(), [50, -50, 0], splitType);
    });
  });

  void it('still leaves out who was unticked after clearing the amount of an adjustment', () => {
    [[0], [9, 0]].forEach((cleared) => {
      start(friend, third);
      actions.setAmount(90);
      setShare(third.id, 0);
      actions.setSplitType(SplitType.ADJUSTMENT);
      cleared.forEach(actions.setAmount);
      actions.setSplitType(SplitType.EQUAL);
      actions.setAmount(90);
      assert.deepEqual(saved(), [45, -45, 0]);
    });
  });

  void it('has everyone who is invited again in the split', () => {
    const invite = { ...third, id: -third.id };
    start(friend, third);
    setShares(0);
    setShares(1, 1, 0);
    actions.removeParticipant(third.id);
    actions.addOrUpdateParticipant(invite);
    actions.replaceParticipant(invite.id, third);
    actions.setSplitType(SplitType.SHARE);
    actions.setAmount(90);
    assert.deepEqual(saved(), [60, -30, -30]);
  });

  void it('adds and removes people as after entering the amount first', () => {
    const steps: [string, () => void][] = [
      ['someone added', () => actions.addOrUpdateParticipant(third)],
      [
        'someone added, the first removed',
        () => {
          setShare(friend.id, 5);
          actions.addOrUpdateParticipant(third);
          actions.removeParticipant(friend.id);
        },
      ],
      [
        'someone added, the first at 0',
        () => {
          setShare(friend.id, 5);
          actions.addOrUpdateParticipant(third);
          setShare(friend.id, 0);
        },
      ],
      ['the first removed', () => actions.removeParticipant(friend.id)],
    ];
    [SplitType.SHARE, SplitType.PERCENTAGE].forEach((splitType) =>
      steps.forEach(([name, change]) => {
        const [before, after] = [true, false].map((isAmountFirst) => {
          start(friend);
          if (isAmountFirst) {
            actions.setAmount(100);
          }
          actions.setSplitType(splitType);
          change();
          actions.setAmount(100);
          return [shares(), state().canSplitScreenClosed && saved()];
        });
        assert.deepEqual(before, after, `${splitType}: ${name}`);
      }),
    );
  });

  void it("refuses a stored adjustment's numbers as percentages, also with someone added", () => {
    // 30, 35 and 25 of 90: adjustments of 5 and 10, and 0 for the lowest
    useAddExpenseStore.setState(
      getEditFormState({
        amount: 9000,
        splitType: SplitType.ADJUSTMENT,
        category: 'general',
        currency: 'USD',
        name: 'Dinner',
        expenseDate: new Date(0),
        fileKey: null,
        group: null,
        paidByUser: me,
        expenseParticipants: [
          { user: me, amount: 6000 },
          { user: friend, amount: -3500 },
          { user: third, amount: -2500 },
        ],
      }),
    );
    actions.setAmount(0);
    actions.addOrUpdateParticipant(fourth);
    actions.setSplitType(SplitType.PERCENTAGE);
    actions.setAmount(100);
    assert.deepEqual(shares(), [5, 10, 0, 0]);
    assert.equal(state().canSplitScreenClosed, false);
  });
});
