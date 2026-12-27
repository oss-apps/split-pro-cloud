/**
 * Random use of the add form without an amount, compared after every step with what main did
 * (./fixtures/mainSplitWithoutAmount): entering an amount must save the same, or be refused alike.
 *
 * Only main's bug may differ: it took over numbers from another split type, so it split unevenly
 * - with nothing typed, or
 * - while leaving out (or in) someone the user didn't: whoever has no value yet.
 * In both the split must be even, between exactly those the user has in it.
 *
 * FC_RUNS and FC_SEED run it longer or replay it (./helpers/multiPayerArbitraries).
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { SplitType } from '@prisma/client';
import * as fc from 'fast-check';

import { getExpenseToSave, useAddExpenseStore } from '~/store/addStore';
import { type MainForm, mainForm } from './fixtures/mainSplitWithoutAmount';
import { SPLIT_TYPES, createUser, fcOptions, fcRuns } from './helpers/multiPayerArbitraries';

const RUNS = 5_000;
const users = [1, 2, 3, 4].map(createUser);
const me = users[0]!;
const state = () => useAddExpenseStore.getState();
const { actions } = state();

const actionArb = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('type' as const),
      type: fc.constantFrom(...SPLIT_TYPES),
    }),
  },
  {
    weight: 6,
    // In an equal split it ticks or unticks them
    arbitrary: fc.record({
      do: fc.constant('change' as const),
      person: fc.nat(3),
      value: fc.constantFrom(0, 0, 1, 2, 3, 5, 10, 20, 25, 30, 50, 50, 60, 70, 75, 100, 33.33),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('add' as const), person: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('remove' as const), person: fc.nat(3) }) },
);

const saveWith = (amount: number) => {
  const before = state();
  actions.setAmount(amount);
  const saved = state().canSplitScreenClosed
    ? getExpenseToSave(state()).participants.map((p) => p.amount)
    : null;
  useAddExpenseStore.setState(before);
  return saved;
};

void it('saves what main saved, except an uneven split nobody asked for', () => {
  const seen = { same: 0, saved: 0, nothingTyped: 0, wronglyLeftOut: 0 };
  fc.assert(
    fc.property(
      fc.array(actionArb, { minLength: 2, maxLength: 12 }),
      fc.integer({ min: 1, max: 3 }),
      (steps, friends) => {
        actions.setCurrentUser(me);
        actions.resetState();
        let main: MainForm = { splitType: SplitType.EQUAL, participants: [me] };
        const add = (user: (typeof users)[number]) => {
          actions.addOrUpdateParticipant(user);
          main = mainForm.add(main, user);
        };
        // What the user did: who is in the split, and the type of the values they typed, if any
        const isIn = new Map<number, boolean>([[me.id, true]]);
        let typedIn: SplitType | undefined;
        users.slice(1, 1 + friends).forEach((user) => {
          add(user);
          isIn.set(user.id, true);
        });

        /** Returns whether the split on the screen is an even one. */
        const check = () => {
          const { splitType } = main;
          const isLeftOut = main.participants.some(
            (p) =>
              isIn.get(p.id) !==
                (SplitType.EQUAL === splitType ? 0 !== p.splitShare : !!p.splitShare) &&
              // Values in their own type, and 0 as an adjustment, are what the user sees
              splitType !== typedIn &&
              (SplitType.ADJUSTMENT !== splitType || !typedIn),
          );
          // Adjustments can't show a split without anyone: it is between everyone, as on main
          const isWithoutAnyone =
            SplitType.ADJUSTMENT === splitType && ![...isIn.values()].includes(true);
          const isEven = !typedIn || isLeftOut;
          const mayDiffer = isEven && !isWithoutAnyone;
          const even = {
            splitType: SplitType.EQUAL,
            participants: main.participants.map((p) => ({
              ...p,
              splitShare: isIn.get(p.id) ? 1 : 0,
            })),
          };
          const total = main.participants.reduce((sum, p) => sum + (p.splitShare ?? 0), 0);
          [100, 0.05, -70.01, 1234.56, Math.round(total * 100) / 100].forEach((amount) => {
            if (0 === amount) {
              return;
            }
            const saved = saveWith(amount);
            assert.deepEqual(saved, mainForm.save(mayDiffer ? even : main, amount, me));
            seen.saved += saved ? 1 : 0;
          });
          seen.same += mayDiffer ? 0 : 1;
          seen.nothingTyped += typedIn ? 0 : 1;
          seen.wronglyLeftOut += typedIn && isLeftOut ? 1 : 0;
          return isEven;
        };
        /** Once the user changes what they see, main goes on from the same screen. */
        const showSameToMain = () => {
          main = { ...main, participants: state().participants };
        };

        check();
        steps.forEach((step) => {
          const user = users['type' === step.do ? 0 : step.person]!;
          const { splitType } = main;
          if ('type' === step.do) {
            actions.setSplitType(step.type);
            main = mainForm.setSplitType(main, step.type);
          } else if ('add' === step.do) {
            if (isIn.has(user.id)) {
              return;
            }
            // Nothing typed is still nothing typed, and an equal split shows no values
            const isEven = check() || SplitType.EQUAL === splitType;
            typedIn = isEven ? undefined : splitType;
            showSameToMain();
            isIn.set(user.id, true);
            add(user);
          } else if ('remove' === step.do) {
            if (me.id === user.id || !isIn.has(user.id)) {
              return;
            }
            if (SplitType.EQUAL !== splitType) {
              typedIn = check() ? undefined : splitType;
              showSameToMain();
            }
            isIn.delete(user.id);
            actions.removeParticipant(user.id);
            main = mainForm.remove(main, user.id);
          } else {
            const participant = state().participants.find((p) => p.id === user.id);
            if (!participant) {
              return;
            }
            const isEqual = SplitType.EQUAL === splitType;
            const value = isEqual ? Math.min(1, step.value) : step.value;
            showSameToMain();
            typedIn = isEqual ? undefined : splitType;
            if (0 !== value || SplitType.ADJUSTMENT !== splitType) {
              isIn.set(user.id, 0 !== value);
            }
            actions.addOrUpdateParticipant({ ...participant, splitShare: value });
            main = mainForm.setShare(main, user.id, value);
          }
          check();
        });
      },
    ),
    fcOptions(RUNS),
  );
  // It must reach what it checks, which a shorter run can't promise
  assert.ok(
    RUNS > fcRuns(RUNS) || Object.values(seen).every((count) => 1_000 < count),
    JSON.stringify(seen),
  );
  if (process.env.FC_RUNS) {
    console.info(JSON.stringify(seen));
  }
});
