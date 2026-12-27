/**
 * Random use of the add form, compared after every step with the same store without the int4 limit
 * (./helpers/limitlessStore). The limit may only refuse: whatever can be saved must be what everyone
 * owes without it. FC_RUNS and FC_SEED run it longer or replay it (./helpers/multiPayerArbitraries).
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { type Group } from '@prisma/client';
import * as fc from 'fast-check';

import * as real from '~/store/addStore';
import { MAX_AMOUNT_CENTS, isAmountWithinLimit, toInteger } from '~/utils/numbers';
import { loadLimitlessStore } from './helpers/limitlessStore';
import { SPLIT_TYPES, createUser, fcOptions, fcRuns } from './helpers/multiPayerArbitraries';

const RUNS = 3_000;
type Store = typeof real;
const limitless = loadLimitlessStore();
const users = [1, 2, 3, 4].map(createUser);
const group = { id: 1, defaultCurrency: 'IDR' } as Group;

const AMOUNTS = [
  0, 0.01, 0.05, 1, 100, 99.99, 5_000_000, 20_000_000, 21_474_836.47, 21_474_836.48, 22_000_000,
  40_000_000, 50_000_000, 1_000_000_000,
];
// Far beyond int4, but even as a percentage still exact without the limit
const SHARES = [
  0, 0, 1, 1, 2, 3, 0.05, 25, 33.33, 50, 60, 100, 2_500_000, 5_000_000, 10_000_000, 25_000_000, -1,
  -15_000_000, 99_999_999,
];

const personArb = fc.integer({ min: 0, max: 3 });
const actionArb = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('amount' as const),
      amount: fc.constantFrom(...AMOUNTS),
      isRefund: fc.integer({ min: 0, max: 5 }).map((n) => 0 === n),
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('type' as const),
      type: fc.constantFrom(...SPLIT_TYPES),
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('share' as const),
      person: personArb,
      share: fc.constantFrom(...SHARES),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('add' as const), person: personArb }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('remove' as const), person: personArb }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('payer' as const), person: personArb }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('group' as const) }) },
);
type Action = typeof actionArb extends fc.Arbitrary<infer T> ? T : never;

const start = ({ useAddExpenseStore }: Store) => {
  const { actions } = useAddExpenseStore.getState();
  actions.setCurrentUser(users[0]!);
  actions.resetState();
  actions.addOrUpdateParticipant(users[1]!);
};

const run = ({ useAddExpenseStore }: Store, action: Action) => {
  const { actions, participants } = useAddExpenseStore.getState();
  switch (action.do) {
    case 'amount':
      return actions.setAmount(action.isRefund ? -action.amount : action.amount);
    case 'type':
      return actions.setSplitType(action.type);
    case 'share': {
      const participant = participants[action.person % participants.length]!;
      return actions.addOrUpdateParticipant({ ...participant, splitShare: action.share });
    }
    case 'add': {
      const user = users[action.person]!;
      return participants.some((p) => p.id === user.id)
        ? undefined
        : actions.addOrUpdateParticipant(user);
    }
    case 'remove':
      return 0 === action.person ? undefined : actions.removeParticipant(users[action.person]!.id);
    case 'payer':
      return actions.setPaidBy(participants[action.person % participants.length]!);
    case 'group':
      return actions.selectGroup(group, users.slice(0, 3));
  }
};

const canSave = ({ useAddExpenseStore }: Store) => {
  const { amount, canSplitScreenClosed } = useAddExpenseStore.getState();
  return 0 !== amount && isAmountWithinLimit(amount) && canSplitScreenClosed;
};
const savedBy = ({ getExpenseToSave, useAddExpenseStore }: Store) =>
  getExpenseToSave(useAddExpenseStore.getState());

/**
 * Whether everything the split type is changed from could be stored: what each owes and is owed.
 * Not when even the limitless store can't work it out: it stops at the largest exact integer.
 */
const isStorable = () => {
  const state = limitless.useAddExpenseStore.getState();
  const { amount, participants, paidBy } = state;
  return (
    limitless.canSwitchSplitType(state) &&
    isAmountWithinLimit(amount) &&
    participants.every((p) => {
      const net = toInteger(p.amount ?? 0);
      const owed = (p.id === paidBy?.id ? toInteger(amount) : 0) - net;
      return MAX_AMOUNT_CENTS >= Math.max(Math.abs(net), Math.abs(owed));
    })
  );
};

void it('never saves a split the limit changed, and only refuses a type change because of it', () => {
  const seen = { saves: 0, switches: 0, refused: 0 };
  fc.assert(
    fc.property(fc.array(actionArb, { minLength: 4, maxLength: 16 }), (actions) => {
      start(real);
      start(limitless);
      actions.forEach((action) => {
        if ('type' === action.do && !real.canSwitchSplitType(real.useAddExpenseStore.getState())) {
          // The tabs are off, and the store ignores it too
          const before = real.useAddExpenseStore.getState();
          run(real, action);
          assert.equal(real.useAddExpenseStore.getState().splitType, before.splitType);
          assert.equal(isStorable(), false, 'refused, though everything could be stored');
          seen.refused += 1;
          return;
        }
        run(real, action);
        run(limitless, action);
        assert.equal(
          real.useAddExpenseStore.getState().splitType,
          limitless.useAddExpenseStore.getState().splitType,
        );
        seen.switches += Number('type' === action.do);
        if (canSave(real)) {
          assert.ok(canSave(limitless), 'savable, though the split does not add up');
          assert.deepEqual(savedBy(real), savedBy(limitless));
          seen.saves += 1;
        }
      });
    }),
    fcOptions(RUNS),
  );
  // It must reach what it checks, which a shorter run can't promise
  assert.ok(
    RUNS > fcRuns(RUNS) || Object.values(seen).every((count) => 100 < count),
    JSON.stringify(seen),
  );
  if (process.env.FC_RUNS) {
    console.info(JSON.stringify(seen));
  }
});
