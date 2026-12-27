/**
 * Random use of the add form, compared after every step with a frozen copy of main's store
 * (./fixtures/mainAddStore), which must have the same form and save the same.
 *
 * Only one thing may differ: changing the type of an even split without an amount, when everyone in
 * it has the same value or none. That must give the even split of the new type, worked out here.
 * Main's store then goes on from that form, and is never adjusted to this one at any other point.
 * FC_RUNS and FC_SEED run it longer or replay it (./helpers/multiPayerArbitraries).
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { type Group, SplitType, type User } from '@prisma/client';
import * as fc from 'fast-check';

import * as current from '~/store/addStore';
import * as frozen from './fixtures/mainAddStore';
import { SPLIT_TYPES, createUser, fcOptions, fcRuns } from './helpers/multiPayerArbitraries';

const { EQUAL, PERCENTAGE, SHARE, EXACT, ADJUSTMENT } = SplitType;
const RUNS = 3_000;
const users = [1, 2, 3, 4].map(createUser);
const me = users[0]!;
/** Someone invited by email, until their account comes back. */
const toInvite = (user: User): User => ({ ...user, id: -user.id });
const GROUPS = [
  { id: 1, defaultCurrency: 'USD' },
  {
    id: 2,
    defaultCurrency: 'USD',
    defaultSplitType: PERCENTAGE,
    defaultSplitShares: { 1: 25, 2: 75, 3: 0 },
  },
] as unknown as Group[];

type Store = Pick<typeof current, 'useAddExpenseStore' | 'getExpenseToSave' | 'getEditFormState'>;
const pr: Store = current;
const main: Store = frozen as unknown as Store;
const both = [pr, main];
const stateOf = (store: Store) => store.useAddExpenseStore.getState();

/** Stored expenses to edit: what everyone owes of it, in cents. */
const STORED: [SplitType, number[]][] = [
  [EQUAL, [4500, 4500, 0]],
  [ADJUSTMENT, [4500, 4500, 0]],
  [ADJUSTMENT, [3000, 3500, 2500]],
  [EXACT, [3000, 6000, 0]],
  [SHARE, [3000, 6000]],
  [PERCENTAGE, [2250, 6750]],
  [PERCENTAGE, [4500, 4500]],
];
const loadStored = (store: Store, [splitType, owed]: (typeof STORED)[number]) => {
  const amount = owed.reduce((sum, cents) => sum + cents, 0);
  store.useAddExpenseStore.setState(
    store.getEditFormState({
      amount,
      splitType,
      category: 'general',
      currency: 'USD',
      name: 'Dinner',
      expenseDate: new Date(0),
      fileKey: null,
      group: null,
      paidByUser: me,
      expenseParticipants: owed.map((cents, index) => ({
        user: users[index]!,
        amount: (0 === index ? amount : 0) - cents,
      })),
    }),
  );
};

const step = <T extends string, V extends object>(name: T, values: fc.Arbitrary<V>) =>
  values.map((value) => ({ do: name, ...value }));
const person = fc.record({ person: fc.nat(3) });
const stepArb = fc.oneof(
  {
    weight: 8,
    arbitrary: step('type', fc.record({ to: fc.constantFrom<SplitType[]>(...SPLIT_TYPES) })),
  },
  {
    weight: 8,
    // In an equal split it ticks or unticks them
    arbitrary: step(
      'change',
      fc.record({
        person: fc.nat(3),
        value: fc.constantFrom<number[]>(0, 0, 1, 2, 3, 5, 10, 25, 30, 45, 50, 70, 75, 90, 33.33),
      }),
    ),
  },
  {
    weight: 4,
    arbitrary: step(
      'amount',
      // Deleting an amount digit by digit goes through smaller ones
      fc.record({
        amounts: fc.constantFrom<number[][]>(
          [90],
          [100],
          [1, 10, 100],
          [-70.01],
          [0],
          [0],
          [9, 0],
          [10, 1, 0],
        ),
      }),
    ),
  },
  { weight: 2, arbitrary: step('add', person) },
  { weight: 2, arbitrary: step('remove', person) },
  { weight: 3, arbitrary: step('invite', person) },
  { weight: 3, arbitrary: step('return', person) },
  { weight: 2, arbitrary: step('fail', person) },
  { weight: 1, arbitrary: step('payer', person) },
  { weight: 1, arbitrary: step('removeLast', fc.constant({})) },
  { weight: 1, arbitrary: step('group', fc.record({ group: fc.constantFrom(...GROUPS) })) },
  { weight: 1, arbitrary: step('edit', fc.record({ stored: fc.constantFrom(...STORED) })) },
);

type Values = [id: number, value: number | undefined][];
const valuesOf = (store: Store): Values =>
  stateOf(store).participants.map((p) => [p.id, p.splitShare]);

type Step = typeof stepArb extends fc.Arbitrary<infer T> ? T : never;
const type = (to: SplitType): Step => ({ do: 'type', to });
const change = (index: number, value: number): Step => ({ do: 'change', person: index, value });
const amounts = (...entered: number[]): Step => ({ do: 'amount', amounts: entered });
/** What reviews found, always run first: the steps, and how many friends there are at the start. */
const FOUND: [Step[], number][] = [
  // Unticked, then an adjustment with an amount that is cleared
  [[amounts(90), change(2, 0), type(ADJUSTMENT), amounts(0), type(EQUAL)], 2],
  [[amounts(90), change(2, 0), type(ADJUSTMENT), amounts(9, 0), type(SHARE)], 2],
  [[{ do: 'edit', stored: [ADJUSTMENT, [4500, 4500, 0]] }, amounts(9, 0), type(EQUAL)], 0],
  // Unticked and removed, then invited by email
  [
    [
      change(0, 0),
      change(0, 1),
      change(2, 0),
      { do: 'remove', person: 2 },
      { do: 'invite', person: 2 },
      { do: 'return', person: 2 },
      type(SHARE),
    ],
    2,
  ],
  // Typed values, and someone removed
  [
    [
      type(PERCENTAGE),
      change(0, 25),
      change(1, 75),
      change(2, 0),
      type(SHARE),
      { do: 'remove', person: 2 },
      type(ADJUSTMENT),
    ],
    2,
  ],
  // Added and removed again
  [
    [
      { do: 'add', person: 1 },
      { do: 'remove', person: 1 },
    ],
    0,
  ],
  // Typed values, an equal split again, and someone added
  [[type(SHARE), change(0, 3), type(EQUAL), { do: 'add', person: 2 }], 1],
  [[type(EXACT), change(1, 30), type(EQUAL)], 1],
  [[change(2, 0), type(ADJUSTMENT), change(1, 5), type(EQUAL)], 2],
  // An exact amount for one of two, with the other blank or a 0
  [[type(EXACT), change(0, 100), amounts(100)], 1],
  [[type(EXACT), amounts(90), change(1, 90), change(0, 0)], 1],
  // An invite in even percentages that is someone already there, or fails
  [[type(PERCENTAGE), { do: 'invite', person: 1 }, { do: 'return', person: 1 }], 1],
  [[type(PERCENTAGE), { do: 'invite', person: 2 }, amounts(90), { do: 'fail', person: 2 }], 1],
  [
    [
      type(PERCENTAGE),
      { do: 'invite', person: 2 },
      amounts(90),
      change(0, 50),
      change(1, 30),
      { do: 'fail', person: 2 },
    ],
    1,
  ],
  // Even percentages that lose someone after the amount, and someone new
  [
    [
      { do: 'add', person: 1 },
      amounts(100),
      type(PERCENTAGE),
      { do: 'remove', person: 1 },
      { do: 'add', person: 2 },
    ],
    0,
  ],
  [[amounts(90), type(PERCENTAGE), { do: 'remove', person: 2 }, { do: 'add', person: 3 }], 2],
  [
    [
      { do: 'edit', stored: [PERCENTAGE, [4500, 4500]] },
      { do: 'remove', person: 1 },
      { do: 'add', person: 2 },
    ],
    0,
  ],
  [
    [
      type(PERCENTAGE),
      { do: 'invite', person: 2 },
      amounts(90),
      { do: 'fail', person: 2 },
      { do: 'add', person: 3 },
    ],
    1,
  ],
  // Someone added at 0 while the others leave, before the amount
  [
    [
      type(SHARE),
      change(1, 5),
      { do: 'add', person: 2 },
      { do: 'remove', person: 1 },
      amounts(100),
    ],
    1,
  ],
  [
    [
      type(SHARE),
      change(1, 5),
      { do: 'invite', person: 2 },
      { do: 'return', person: 2 },
      { do: 'remove', person: 1 },
      amounts(100),
    ],
    1,
  ],
  [
    [
      type(SHARE),
      change(1, 5),
      { do: 'add', person: 2 },
      { do: 'add', person: 3 },
      { do: 'remove', person: 1 },
      amounts(100),
    ],
    1,
  ],
  [[type(SHARE), change(1, 5), { do: 'add', person: 2 }, change(1, 0), amounts(100)], 1],
  [
    [
      type(PERCENTAGE),
      change(1, 5),
      { do: 'remove', person: 1 },
      type(SHARE),
      { do: 'add', person: 2 },
      amounts(100),
    ],
    1,
  ],
  [
    [
      { do: 'edit', stored: [ADJUSTMENT, [3000, 3500, 2500]] },
      amounts(0),
      { do: 'add', person: 3 },
      type(PERCENTAGE),
      amounts(100),
    ],
    0,
  ],
  // An uneven split, an equal split and back
  [[type(SHARE), change(0, 2), change(1, 1), type(EQUAL), type(SHARE)], 1],
  [[type(PERCENTAGE), change(0, 25), change(1, 75), type(EQUAL), type(PERCENTAGE)], 1],
  [[{ do: 'group', group: GROUPS[1]! }, type(EQUAL), type(PERCENTAGE)], 0],
  // Even percentages that lost someone are still even
  [[type(PERCENTAGE), { do: 'remove', person: 2 }, type(SHARE)], 2],
  // Exact thirds stay as they are when someone without a part leaves
  [[amounts(1234.56), type(PERCENTAGE), { do: 'add', person: 3 }, { do: 'remove', person: 3 }], 2],
  // Everyone unticked, and someone added to adjustments of 0
  [[change(0, 0), change(1, 0), type(ADJUSTMENT), type(EQUAL)], 1],
  [[amounts(90), type(ADJUSTMENT), amounts(0), { do: 'add', person: 2 }, type(EQUAL)], 1],
];

/** Two decimals that add up to 100, with what is left on the first: 33.34, 33.33 and 33.33. */
const evenPercentages = (count: number) => {
  const other = Number((Math.floor((100 / count) * 100 + 1e-6) / 100).toFixed(2));
  return [Number((100 - other * (count - 1)).toFixed(2)), ...Array<number>(count - 1).fill(other)];
};
const isPartOf = (values: number[], all: number[]) => {
  const left = [...all];
  return values.every((value) => left.includes(value) && left.splice(left.indexOf(value), 1));
};

const isEven = (values: Values, splitType: SplitType) => {
  const given = values.flatMap(([, value]) => (value ? [value] : []));
  return (
    1 >= new Set(given).size ||
    (PERCENTAGE === splitType &&
      users
        .concat(users)
        .some((_, extra) => isPartOf(given, evenPercentages(given.length + extra))))
  );
};

const getEvenValues = (values: Values, to: SplitType): Values => {
  const isIn = values.filter(([, value]) => 0 !== value).map(([id]) => id);
  const percentages = isIn.length ? evenPercentages(isIn.length) : [];
  return values.map(([id, value]) => {
    if (!isIn.includes(id)) {
      return [id, value];
    }
    if (PERCENTAGE === to) {
      return [id, percentages[isIn.indexOf(id)]];
    }
    return [id, EQUAL === to || SHARE === to ? 1 : undefined];
  });
};

const AMOUNTS = [100, 90, 0.05, -70.01, 1234.56];
const save = (store: Store) =>
  stateOf(store).canSplitScreenClosed
    ? store.getExpenseToSave(stateOf(store)).participants.map((p) => [p.userId, p.amount])
    : 'refused';
const saveWith = (store: Store, amount: number, form: Partial<ReturnType<typeof stateOf>> = {}) => {
  const before = stateOf(store);
  store.useAddExpenseStore.setState(form);
  before.actions.setAmount(amount);
  const saved = save(store);
  store.useAddExpenseStore.setState(before, true);
  return saved;
};
/** Everything in the form. */
const formOf = (store: Store) => ({ ...stateOf(store), actions: undefined });

void it('does what main does, except for changing the type of an even split without an amount', () => {
  const seen = { steps: 0, saved: 0, even: 0, evenWithSomeoneOut: 0, typed: 0 };

  const property = fc.property(
    fc.array(stepArb, { minLength: 2, maxLength: 14 }),
    fc.integer({ min: 0, max: 2 }),
    (steps, friends) => {
      const act = (action: (store: Store) => void, name: string) => {
        both.forEach(action);
        assert.deepEqual(formOf(pr), formOf(main), `${name} is not as on main`);
        const { amount } = stateOf(pr);
        (0 === amount ? AMOUNTS : [undefined]).forEach((entered) => {
          const [ours, theirs] = both.map((store) =>
            undefined === entered ? save(store) : saveWith(store, entered),
          );
          assert.deepEqual(ours, theirs, `${name}, then ${entered ?? amount} is not as on main`);
          seen.saved += Number('refused' !== ours);
        });
        seen.steps += 1;
      };

      const changeType = (to: SplitType) => {
        const before = stateOf(pr);
        const values = valuesOf(pr);
        const change = (store: Store) => stateOf(store).actions.setSplitType(to);
        const isBeforeAmount =
          0 === before.amount && to !== before.splitType && frozen.canSwitchSplitType(before);
        if (!isBeforeAmount || !isEven(values, before.splitType)) {
          act(change, 'changing the type');
          seen.typed += Number(isBeforeAmount);
          return;
        }

        both.forEach(change);
        const expected = getEvenValues(values, to);
        assert.deepEqual(valuesOf(pr), expected, `the even split as ${to}`);
        // Nothing else in the form may differ
        const formWithoutSplit = (store: Store) => ({
          ...formOf(store),
          participants: undefined,
          manualSplit: undefined,
        });
        assert.deepEqual(formWithoutSplit(pr), formWithoutSplit(main));
        const { manualSplit } = stateOf(pr);
        assert.equal(!manualSplit, !stateOf(main).manualSplit);
        valuesOf(pr).forEach(([id, value]) =>
          // Loosely, as a 0 can be a -0 from a refund
          assert.ok(!manualSplit || (value ?? 0) === manualSplit.shares[id]),
        );
        const { actions } = stateOf(main);
        main.useAddExpenseStore.setState({ ...stateOf(pr), actions }, true);

        // It is the same as main's equal split between them
        const isSomeoneOut = values.some(([, value]) => 0 === value);
        if (SHARE === to || EQUAL === to || (ADJUSTMENT === to && !isSomeoneOut)) {
          AMOUNTS.forEach((amount) => {
            // The amount of an expense that is edited would bring back its stored split
            const ours = saveWith(pr, amount, { editSnapshot: undefined });
            const theirs = stateOf(main);
            main.useAddExpenseStore.setState({
              editSnapshot: undefined,
              splitType: EQUAL,
              participants: theirs.participants.map((p) => ({
                ...p,
                splitShare: 0 === p.splitShare ? 0 : 1,
              })),
            });
            assert.deepEqual(ours, saveWith(main, amount), `even ${to} of ${amount}`);
            main.useAddExpenseStore.setState(theirs, true);
          });
        }
        seen.even += 1;
        seen.evenWithSomeoneOut += Number(isSomeoneOut);
      };

      const add = (user: User) => {
        if (!stateOf(pr).participants.some((p) => p.id === user.id)) {
          act((store) => stateOf(store).actions.addOrUpdateParticipant(user), 'adding someone');
        }
      };
      const remove = (id: number) =>
        act((store) => stateOf(store).actions.removeParticipant(id), 'removing someone');
      const change = (id: number, value: number) => {
        const { splitType } = stateOf(pr);
        const splitShare = EQUAL === splitType ? Math.min(1, value) : value;
        act((store) => {
          const participant = stateOf(store).participants.find((p) => p.id === id);
          if (participant) {
            stateOf(store).actions.addOrUpdateParticipant({ ...participant, splitShare });
          }
        }, 'changing a value');
      };

      both.forEach((store) => {
        const { actions } = stateOf(store);
        actions.setCurrentUser(me);
        actions.resetState();
      });
      // The two run apart from each other, so only compare them from here
      const { actions } = stateOf(main);
      main.useAddExpenseStore.setState({ ...stateOf(pr), actions }, true);

      users.slice(1, 1 + friends).forEach(add);
      steps.forEach((next) => {
        switch (next.do) {
          case 'type':
            changeType(next.to);
            break;
          case 'change':
            change(users[next.person]!.id, next.value);
            break;
          case 'amount':
            next.amounts.forEach((amount) =>
              act((store) => stateOf(store).actions.setAmount(amount), 'changing the amount'),
            );
            break;
          case 'add':
            add(users[next.person]!);
            break;
          case 'invite':
            if (0 !== next.person) {
              add(toInvite(users[next.person]!));
            }
            break;
          case 'remove':
            if (0 !== next.person) {
              remove(users[next.person]!.id);
            }
            break;
          case 'fail':
            remove(toInvite(users[next.person]!).id);
            break;
          case 'removeLast':
            act((store) => stateOf(store).actions.removeLastParticipant(), 'removing the last');
            break;
          case 'return':
            act((store) => {
              const user = users[next.person]!;
              stateOf(store).actions.replaceParticipant(toInvite(user).id, user);
            }, 'an invite that returns');
            break;
          case 'payer':
            act((store) => stateOf(store).actions.setPaidBy(users[next.person]!), 'another payer');
            break;
          case 'group':
            act(
              (store) => stateOf(store).actions.selectGroup(next.group, users.slice(0, 3)),
              'selecting a group',
            );
            break;
          case 'edit':
            act((store) => loadStored(store, next.stored), 'editing an expense');
            break;
        }
      });
    },
  );
  fc.assert(property, { ...fcOptions(RUNS), examples: FOUND });

  // It must reach what it checks, which a shorter run can't promise
  assert.ok(
    RUNS > fcRuns(RUNS) || Object.values(seen).every((count) => 100 < count),
    JSON.stringify(seen),
  );
  if (process.env.FC_RUNS) {
    console.info(JSON.stringify(seen));
  }
});
