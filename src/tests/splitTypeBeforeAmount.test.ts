/**
 * Changing the split type before entering an amount (web and app share the store). With nothing
 * typed the split stays even between whoever is in it, and typed values stay as they are.
 * ./splitTypeFuzz.test.ts compares it with main's store.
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
    const cases: [SplitType, shown: (number | undefined)[]][] = [
      [SplitType.PERCENTAGE, [50, 50]],
      [SplitType.SHARE, [1, 1]],
      [SplitType.ADJUSTMENT, [undefined, undefined]],
    ];
    cases.forEach(([splitType, shown]) => {
      start(friend);
      actions.setSplitType(splitType);
      assert.deepEqual(shares(), shown, splitType);
      [1, 10, 100].forEach((amount) => actions.setAmount(amount));
      assert.deepEqual(shares(), shown, splitType);
      assert.deepEqual(saved(), [50, -50], splitType);
    });
  });

  void it('waits for exact amounts to be typed, and is even in any other type', () => {
    SPLIT_TYPES.filter((type) => SplitType.EXACT !== type).forEach((splitType) => {
      start(friend);
      actions.setSplitType(SplitType.EXACT);
      assert.deepEqual(shares(), [undefined, undefined]);
      actions.setAmount(100);
      assert.equal(state().canSplitScreenClosed, false);
      actions.setSplitType(splitType);
      assert.deepEqual(saved(), [50, -50], splitType);
    });
  });

  void it('keeps an even split through any changes of type, before and after the amount', () => {
    [[friend], [friend, third, fourth]].forEach((others) => {
      [100, 0.01, 99.99, -100, 21_474_836.47].forEach((amount) => {
        start(...others);
        actions.setAmount(amount);
        const even = saved();
        const check = (types: SplitType[], message: string) => {
          // Exact amounts are still to be typed
          if (SplitType.EXACT !== types.at(-1) || state().canSplitScreenClosed) {
            assert.deepEqual(saved(), even, message);
          }
        };
        sequences(2).forEach((before) =>
          sequences(2).forEach((after) => {
            start(...others);
            before.forEach(actions.setSplitType);
            actions.setAmount(amount);
            check(before, `${before.join()} then ${amount}`);
            after.forEach(actions.setSplitType);
            check([...before, ...after], `${before.join()} then ${amount}, ${after.join()}`);
          }),
        );
      });
    });
  });

  void it('leaves out only who was unticked', () => {
    [SplitType.EQUAL, SplitType.SHARE, SplitType.PERCENTAGE].forEach((splitType) => {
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

  void it('keeps typed values as they are, unless they are an even split', () => {
    const cases: [from: SplitType, typed: number[], to: SplitType, shown: number[]][] = [
      [SplitType.SHARE, [30, 70], SplitType.PERCENTAGE, [30, 70]],
      [SplitType.SHARE, [1, 3], SplitType.ADJUSTMENT, [1, 3]],
      [SplitType.EXACT, [30, 70], SplitType.SHARE, [30, 70]],
      [SplitType.ADJUSTMENT, [2, 5], SplitType.EXACT, [2, 5]],
      [SplitType.PERCENTAGE, [50, 50], SplitType.SHARE, [1, 1]],
      [SplitType.PERCENTAGE, [25, 75], SplitType.SHARE, [25, 75]],
      [SplitType.PERCENTAGE, [0, 100], SplitType.SHARE, [0, 1]],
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
    [SplitType.EQUAL, SplitType.SHARE, SplitType.PERCENTAGE].forEach((type) => {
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

  void it('keeps typed values when someone is added or removed', () => {
    // Added to typed percentages, they have no value yet, but do have a tick
    actions.setSplitType(SplitType.PERCENTAGE);
    setShares(25, 75);
    actions.addOrUpdateParticipant(third);
    actions.setSplitType(SplitType.SHARE);
    assert.deepEqual(shares(), [25, 75, undefined]);
    actions.setAmount(100);
    assert.deepEqual(saved(), [75, -75, 0]);
    actions.setAmount(0);
    actions.setSplitType(SplitType.EQUAL);
    assert.deepEqual(shares(), [1, 1, 1]);

    start(friend, third);
    actions.setSplitType(SplitType.PERCENTAGE);
    setShares(25, 75, 0);
    actions.setSplitType(SplitType.SHARE);
    actions.removeParticipant(third.id);
    actions.setSplitType(SplitType.ADJUSTMENT);
    assert.deepEqual(shares(), [25, 75]);
    actions.setAmount(100);
    assert.deepEqual(saved(), [75, -75]);
  });

  void it('still leaves out who was unticked after clearing the amount of an adjustment', () => {
    [SplitType.EQUAL, SplitType.SHARE, SplitType.PERCENTAGE].forEach((type) => {
      [[0], [9, 0]].forEach((cleared) => {
        start(friend, third);
        actions.setAmount(90);
        actions.addOrUpdateParticipant({ ...state().participants[2]!, splitShare: 0 });
        actions.setSplitType(SplitType.ADJUSTMENT);
        cleared.forEach(actions.setAmount);
        actions.setSplitType(type);
        actions.setAmount(90);
        // Typed or not, 45 and 45 are the same in percentages: they don't add up to 100
        if (SplitType.PERCENTAGE !== type) {
          assert.deepEqual(saved(), [45, -45, 0], type);
        }
        assert.equal(shares()[2], 0);
      });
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

  void it('keeps even percentages at 100 when an invite is someone already there, or fails', () => {
    const invite = { ...friend, id: -9 };
    const leave: [string, () => void][] = [
      ['already there', () => actions.replaceParticipant(invite.id, friend)],
      ['failed', () => actions.removeParticipant(invite.id)],
      ['removed last', () => actions.removeLastParticipant()],
    ];
    leave.forEach(([how, invited]) => {
      start(friend);
      actions.setSplitType(SplitType.PERCENTAGE);
      actions.addOrUpdateParticipant(invite);
      assert.deepEqual(shares(), [33.34, 33.33, 33.33]);
      invited();
      actions.setAmount(100);
      assert.deepEqual(shares(), [50, 50], how);
      assert.deepEqual(saved(), [50, -50], how);
    });
  });

  void it('refuses even percentages that lose someone after the amount, also with someone new', () => {
    const invite = { ...third, id: -9 };
    const cases: [(typeof me)[], () => void][] = [
      [[], () => actions.addOrUpdateParticipant(friend)],
      [[friend], () => actions.addOrUpdateParticipant(invite)],
    ];
    cases.forEach(([others, addLast]) =>
      [true, false].forEach((isAmountFirst) => {
        start(...others);
        if (!isAmountFirst) {
          actions.setSplitType(SplitType.PERCENTAGE);
        }
        addLast();
        actions.setAmount(90);
        actions.setSplitType(SplitType.PERCENTAGE);
        assert.equal(state().canSplitScreenClosed, true);
        actions.removeLastParticipant();
        assert.equal(state().canSplitScreenClosed, false);
        // Someone added with an amount starts at 0, which must not be saved unseen
        actions.addOrUpdateParticipant(fourth);
        assert.equal(shares().at(-1), 0);
        assert.equal(state().canSplitScreenClosed, false);
      }),
    );
  });

  void it('leaves percentages changed while an invite was pending as they are', () => {
    const invite = { ...third, id: -9 };
    actions.setSplitType(SplitType.PERCENTAGE);
    actions.addOrUpdateParticipant(invite);
    actions.setAmount(100);
    setShares(50, 30, 20);
    actions.removeParticipant(invite.id);
    assert.deepEqual(shares(), [50, 30]);
    assert.equal(state().canSplitScreenClosed, false);

    start(friend);
    actions.setSplitType(SplitType.PERCENTAGE);
    actions.addOrUpdateParticipant(invite);
    actions.setAmount(100);
    setShares(60, 40, 0);
    actions.replaceParticipant(invite.id, friend);
    assert.deepEqual(saved(), [40, -40]);
  });

  void it('leaves everyone out who was unticked, also after an adjustment', () => {
    SPLIT_TYPES.forEach((splitType) => {
      start(friend);
      setShares(0, 0);
      actions.setSplitType(SplitType.ADJUSTMENT);
      actions.setSplitType(splitType);
      actions.setSplitType(SplitType.EQUAL);
      assert.deepEqual(shares(), [0, 0], splitType);
      actions.setAmount(100);
      assert.equal(state().canSplitScreenClosed, false, splitType);
    });
  });

  void it('does not have only the person added owe everything after adjustments of 0', () => {
    actions.setAmount(90);
    actions.setSplitType(SplitType.ADJUSTMENT);
    actions.setAmount(0);
    actions.addOrUpdateParticipant(third);
    actions.setAmount(90);
    assert.deepEqual(saved(), [60, -30, -30]);
    actions.setAmount(0);
    actions.setSplitType(SplitType.EQUAL);
    actions.setAmount(90);
    assert.equal(state().canSplitScreenClosed, false);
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
    SPLIT_TYPES.filter((type) => SplitType.EXACT !== type).forEach((splitType) => {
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
    SPLIT_TYPES.filter((type) => SplitType.EXACT !== type).forEach((splitType) => {
      start(friend);
      actions.setSplitType(splitType);
      actions.setAmount(50_000_000);
      assert.equal(state().canSplitScreenClosed, false, splitType);
      actions.setAmount(5_000_000);
      assert.deepEqual(saved(), [2_500_000, -2_500_000], splitType);
    });
  });
});
