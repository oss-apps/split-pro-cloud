/**
 * Removing a group from the add form. Both apps call `setGroup(undefined)` and then
 * `setParticipants([currentUser])`, so these run exactly what the web and the app run.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type Group, SplitType } from '@prisma/client';

import { getExpenseToSave, useAddExpenseStore } from '~/store/addStore';
import { createUser } from './helpers/multiPayerArbitraries';

const [me, friend, member] = [createUser(1), createUser(2), createUser(3)];

const createGroup = (
  defaultSplitType: SplitType | null,
  defaultSplitShares: Record<number, number> | null,
): Group => ({
  id: 1,
  publicId: 'group',
  name: 'Trip',
  artKey: null,
  artSource: null,
  image: null,
  userId: me.id,
  defaultCurrency: 'USD',
  createdAt: new Date(0),
  updatedAt: new Date(0),
  splitwiseGroupId: null,
  defaultSplitType,
  defaultSplitShares,
  defaultSplitById: null,
  defaultSplitAt: null,
  archivedAt: null,
  archivedById: null,
});

const store = useAddExpenseStore;
const { actions } = store.getState();

const openFormWithGroup = (group: Group) => {
  actions.setCurrentUser(me);
  actions.resetState();
  actions.selectGroup(group, [me, member]);
};

const removeGroup = () => {
  actions.setGroup(undefined);
  actions.setParticipants([me]);
};

const assertSplitEqually = () => {
  const state = store.getState();
  assert.equal(state.splitType, SplitType.EQUAL);
  assert.equal(state.canSplitScreenClosed, true);
  assert.deepEqual(getExpenseToSave(state), {
    paidBy: me.id,
    participants: [
      { userId: me.id, amount: 50 },
      { userId: friend.id, amount: -50 },
    ],
  });
};

void describe('removing a group, then adding a friend', () => {
  const defaults: [SplitType, Record<number, number>][] = [
    [SplitType.PERCENTAGE, { 1: 70, 3: 30 }],
    [SplitType.SHARE, { 1: 2, 3: 1 }],
    [SplitType.EQUAL, { 1: 0, 3: 1 }],
  ];

  defaults.forEach(
    ([splitType, shares]) =>
      void it(`splits equally after a group with a default ${splitType} split`, () => {
        openFormWithGroup(createGroup(splitType, shares));
        assert.equal(store.getState().splitType, splitType);
        removeGroup();
        actions.addOrUpdateParticipant(friend);
        actions.setAmount(100);
        assertSplitEqually();
      }),
  );

  void it('splits equally after a split changed by hand, with the amount already typed', () => {
    openFormWithGroup(createGroup(null, null));
    actions.setAmount(100);
    actions.setSplitType(SplitType.EXACT);
    removeGroup();
    actions.addOrUpdateParticipant(friend);
    assertSplitEqually();
  });
});
