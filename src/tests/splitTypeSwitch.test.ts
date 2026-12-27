/**
 * Amounts too large to be stored are held as 0 in the add form (web and app share the store).
 * Changing the split type must never turn those into a split where the payer owes everything.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { type Group, SplitType } from '@prisma/client';

import { canSwitchSplitType, getExpenseToSave, useAddExpenseStore } from '~/store/addStore';
import { createUser } from './helpers/multiPayerArbitraries';

const [me, friend, member] = [createUser(1), createUser(2), createUser(3)];
const group = { id: 1, defaultCurrency: 'IDR' } as Group;
const SPLIT_TYPES = [
  SplitType.EQUAL,
  SplitType.PERCENTAGE,
  SplitType.EXACT,
  SplitType.SHARE,
  SplitType.ADJUSTMENT,
];
const state = () => useAddExpenseStore.getState();
const { actions } = state();

const saved = () => {
  assert.equal(state().canSplitScreenClosed, true);
  return getExpenseToSave(state()).participants.map((p) => p.amount);
};

beforeEach(() => {
  actions.setCurrentUser(me);
  actions.resetState();
  actions.setCurrency('IDR');
  actions.addOrUpdateParticipant(friend);
});

void describe('changing the split type with an amount over the limit', () => {
  void it('keeps the friend in the split once the amount is lowered', () => {
    actions.setAmount(50_000_000);
    actions.setSplitType(SplitType.PERCENTAGE);
    actions.setSplitType(SplitType.EQUAL);
    actions.setAmount(5_000_000);
    assert.deepEqual(saved(), [2_500_000, -2_500_000]);
  });

  void it('keeps everyone in the split, for every type and people', () => {
    actions.addOrUpdateParticipant(member);
    for (const sign of [1, -1]) {
      for (const amount of [22_000_000, 40_000_000, 50_000_000]) {
        for (const splitType of SPLIT_TYPES) {
          actions.setAmount(sign * amount);
          assert.equal(canSwitchSplitType(state()), false);
          actions.setSplitType(splitType);
          assert.equal(state().splitType, SplitType.EQUAL);
          actions.setAmount(sign * 3_000_000);
          assert.deepEqual(
            saved(),
            [2_000_000, -1_000_000, -1_000_000].map((n) => n * sign),
          );
          // And within the limit it can be changed, keeping what everyone owes
          actions.setSplitType(splitType);
          assert.equal(state().splitType, splitType);
          assert.deepEqual(
            saved(),
            [2_000_000, -1_000_000, -1_000_000].map((n) => n * sign),
          );
          actions.setSplitType(SplitType.EQUAL);
        }
      }
    }
  });

  void it('is also refused when only what the payer gets back is too large', () => {
    actions.addOrUpdateParticipant(member);
    actions.setAmount(20_000_000);
    actions.setSplitType(SplitType.ADJUSTMENT);
    const adjust = (splitShare: number) =>
      actions.addOrUpdateParticipant({ ...state().participants[0]!, splitShare });
    adjust(-15_000_000);
    assert.equal(state().canSplitScreenClosed, false);
    actions.setSplitType(SplitType.EQUAL);
    assert.equal(state().splitType, SplitType.ADJUSTMENT);
    // Fixed there, it can be changed again
    adjust(-1_000_000);
    actions.setSplitType(SplitType.EXACT);
    assert.equal(state().splitType, SplitType.EXACT);
    assert.deepEqual(saved(), [14_000_000, -7_000_000, -7_000_000]);
  });
});

void describe('a share over the limit, or no share at all', () => {
  const setShares = (...shares: number[]) =>
    shares.forEach((splitShare, index) =>
      actions.addOrUpdateParticipant({ ...state().participants[index]!, splitShare }),
    );

  void it('is not turned into an equal split without anyone, once the amount is lowered', () => {
    actions.setAmount(20_000_000);
    actions.setSplitType(SplitType.EXACT);
    setShares(25_000_000, 25_000_000);
    actions.setAmount(50_000_000);
    actions.setAmount(5_000_000);
    actions.setSplitType(SplitType.EQUAL);
    assert.equal(state().splitType, SplitType.EXACT);
    // Someone new must not be the only one to pay
    actions.addOrUpdateParticipant(member);
    assert.equal(state().canSplitScreenClosed, false);
    // Fixed there, it can be changed
    setShares(1_000_000, 4_000_000, 0);
    assert.equal(canSwitchSplitType(state()), true);
    actions.setSplitType(SplitType.PERCENTAGE);
    assert.deepEqual(saved(), [4_000_000, -4_000_000, 0]);
  });

  void it('is not turned into equal adjustments', () => {
    actions.setAmount(20_000_000);
    actions.setSplitType(SplitType.EXACT);
    setShares(0, 25_000_000);
    actions.setSplitType(SplitType.ADJUSTMENT);
    assert.equal(state().splitType, SplitType.EXACT);
    assert.equal(state().canSplitScreenClosed, false);
  });

  void it('is refused for a value too large to work out', () => {
    actions.setAmount(100);
    actions.setSplitType(SplitType.EXACT);
    for (const share of [99_999_999_999, 1e30, Infinity]) {
      setShares(0, share);
      assert.equal(canSwitchSplitType(state()), false, String(share));
    }
  });

  void it('allows a change after unticking the friend in a new form', () => {
    actions.setAmount(100);
    actions.addOrUpdateParticipant({ ...state().participants[1]!, splitShare: 0 });
    SPLIT_TYPES.forEach((splitType) => {
      assert.equal(canSwitchSplitType(state()), true);
      actions.setSplitType(splitType);
      assert.equal(state().splitType, splitType);
    });
  });

  void it('allows a change from small percentages that do not add up yet', () => {
    actions.setAmount(0.05);
    actions.setSplitType(SplitType.PERCENTAGE);
    setShares(1, 1);
    assert.equal(state().canSplitScreenClosed, false);
    actions.setSplitType(SplitType.SHARE);
    assert.equal(state().splitType, SplitType.SHARE);
  });

  void it('allows a change without an amount, which keeps uneven values', () => {
    actions.setAmount(100);
    actions.setSplitType(SplitType.EXACT);
    setShares(1, 25_000_000);
    actions.setAmount(0);
    actions.setSplitType(SplitType.SHARE);
    assert.equal(state().splitType, SplitType.SHARE);
    assert.deepEqual(
      state().participants.map((p) => p.splitShare),
      [1, 25_000_000],
    );
  });
});

void describe('lowering an amount over the limit', () => {
  const shares: [SplitType, number, number, number[]][] = [
    [SplitType.EQUAL, 1, 1, [2_500_000, -2_500_000]],
    [SplitType.PERCENTAGE, 40, 60, [3_000_000, -3_000_000]],
    [SplitType.SHARE, 1, 4, [4_000_000, -4_000_000]],
    [SplitType.EXACT, 1_000_000, 4_000_000, [4_000_000, -4_000_000]],
    [SplitType.ADJUSTMENT, 0, 1_000_000, [3_000_000, -3_000_000]],
  ];
  shares.forEach(
    ([splitType, mine, theirs, expected]) =>
      void it(`works the ${splitType} split out again from its values`, () => {
        actions.setAmount(5_000_000);
        actions.setSplitType(splitType);
        [mine, theirs].forEach((splitShare, index) =>
          actions.addOrUpdateParticipant({ ...state().participants[index]!, splitShare }),
        );
        assert.deepEqual(saved(), expected);
        actions.setAmount(50_000_000);
        assert.equal(state().canSplitScreenClosed, false);
        actions.setAmount(5_000_000);
        assert.deepEqual(saved(), expected);
      }),
  );

  const changes: [string, () => void, number[]][] = [
    ['the payer', () => actions.setPaidBy(friend), [-2_500_000, 2_500_000]],
    [
      'the people',
      () => {
        actions.removeParticipant(friend.id);
        actions.addOrUpdateParticipant(friend);
      },
      [2_500_000, -2_500_000],
    ],
    ['the currency', () => actions.setCurrency('VND'), [2_500_000, -2_500_000]],
    ['the group', () => actions.selectGroup(group, [me, friend]), [2_500_000, -2_500_000]],
  ];
  changes.forEach(
    ([name, change, expected]) =>
      void it(`splits it right after ${name} changed meanwhile`, () => {
        actions.setAmount(50_000_000);
        change();
        actions.setAmount(5_000_000);
        assert.deepEqual(saved(), expected);
      }),
  );
});
