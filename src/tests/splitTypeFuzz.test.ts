/**
 * Random use of the add form, compared after every step with main's store (./fixtures/mainAddStore):
 * it must save the same, or refuse alike. Without an amount, entering one must.
 *
 * What may differ is changing the split type without an amount. Main took over every number,
 * so with nothing typed the split was uneven, and someone without a value was left out. There the
 * split must be the even one worked out here, and stay even when people are added or removed.
 * An even split on the screen is one with nothing typed, whoever made it so.
 * Also without an amount, even percentages that lose someone stay even, where main had them add up to
 * less than 100.
 * Exact amounts are never filled in without an amount, and saved only when they add up.
 *
 * With an amount nothing may differ: from the same form, every step must lead to the same form as in
 * main's store. Only leaving exact amounts that aren't complete, with some blank, is left out.
 *
 * After such a difference one run continues with main's store on the same screen, so everything after
 * it is compared too. The other never copies a value: it compares again once both must be the same.
 * FC_RUNS and FC_SEED run it longer or replay it (./helpers/multiPayerArbitraries).
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { type Group, SplitType, type User } from '@prisma/client';
import * as fc from 'fast-check';

import * as current from '~/store/addStore';
import { toInteger } from '~/utils/numbers';
import * as frozen from './fixtures/mainAddStore';
import { SPLIT_TYPES, createUser, fcOptions, fcRuns } from './helpers/multiPayerArbitraries';

const { EQUAL, PERCENTAGE, SHARE, EXACT, ADJUSTMENT } = SplitType;
const RUNS = 3_000;
const users = [1, 2, 3, 4].map(createUser);
const me = users[0]!;
/** Someone invited by email, until their account comes back. */
const toInvite = (user: User): User => ({ ...user, id: -user.id });
const group = { id: 1, defaultCurrency: 'USD' } as Group;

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
  { weight: 1, arbitrary: step('group', fc.constant({})) },
  { weight: 1, arbitrary: step('edit', fc.record({ stored: fc.constantFrom(...STORED) })) },
);

type Values = [id: number, value: number | undefined][];
const valuesOf = (store: Store): Values =>
  stateOf(store).participants.map((p) => [p.id, p.splitShare]);

/** The even split between `isIn`, as each type shows it without an amount. */
const getEvenValues = (ids: number[], isIn: Map<number, boolean>, splitType: SplitType): Values => {
  const inIds = ids.filter((id) => isIn.get(id));
  // The first ones get the hundredths that are left: 33.34, 33.33, 33.33
  const percent = (id: number) => Math.ceil((10_000 - inIds.indexOf(id)) / inIds.length) / 100;
  return ids.map((id) => {
    if (!isIn.get(id)) {
      return [id, 0];
    }
    return [
      id,
      PERCENTAGE === splitType
        ? percent(id)
        : [EXACT, ADJUSTMENT].some((t) => t === splitType)
          ? undefined
          : 1,
    ];
  });
};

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
  // Exact thirds stay as they are when someone without a part leaves
  [[amounts(1234.56), type(PERCENTAGE), { do: 'add', person: 3 }, { do: 'remove', person: 3 }], 2],
  // Everyone unticked, and someone added to adjustments of 0
  [[change(0, 0), change(1, 0), type(ADJUSTMENT), type(EQUAL)], 1],
  [[amounts(90), type(ADJUSTMENT), amounts(0), { do: 'add', person: 2 }, type(EQUAL)], 1],
];

const isEvenScreen = (splitType: SplitType, values: Values) => {
  const given = values.map(([, value]) => value).filter((value) => 0 !== value);
  if (SHARE === splitType) {
    return given.every((value) => 1 === value);
  }
  if (PERCENTAGE === splitType) {
    const hundredths = given.map((value) => toInteger(value ?? 0)).sort((a, b) => a - b);
    const total = given.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    return (
      !given.length || (10_000 === toInteger(total) && 1 >= hundredths.at(-1)! - hundredths[0]!)
    );
  }
  return EQUAL === splitType || given.every((value) => undefined === value);
};

const save = (store: Store) =>
  stateOf(store).canSplitScreenClosed
    ? store.getExpenseToSave(stateOf(store)).participants.map((p) => [p.userId, p.amount])
    : 'refused';
const saveWith = (store: Store, amount: number) => {
  const before = stateOf(store);
  before.actions.setAmount(amount);
  const saved = save(store);
  store.useAddExpenseStore.setState(before);
  return saved;
};

const run = (copiesValues: boolean) => {
  const seen = {
    compared: 0,
    saved: 0,
    likeMain: 0,
    even: 0,
    rebalanced: 0,
    typedKept: 0,
    ticksKept: 0,
    comparedAgain: 0,
  };

  const property = fc.property(
    fc.array(stepArb, { minLength: 2, maxLength: 14 }),
    fc.integer({ min: 0, max: 2 }),
    (steps, friends) => {
      both.forEach((store) => {
        const { actions } = stateOf(store);
        actions.setCurrentUser(me);
        actions.resetState();
      });
      // Who the user has in the split
      let isIn = new Map<number, boolean>([[me.id, true]]);
      // Whether both must save the same, and since they needn't, whose value was set by hand
      let isSame = true;
      // Before any type change without an amount, not even the values may differ
      let isIdentical = true;
      let setByHand = new Set<number>();

      /**
       * Does it in both stores. With an amount, main's store must also end up with the same form when
       * it starts from this one, whatever came before.
       */
      const act = (action: (store: Store) => void, isLikeMain = 0 !== stateOf(pr).amount) => {
        let expected: object | undefined;
        if (isLikeMain) {
          const before = stateOf(main);
          const { actions } = before;
          main.useAddExpenseStore.setState({ ...stateOf(pr), actions });
          action(main);
          expected = { ...stateOf(main), actions: undefined };
          main.useAddExpenseStore.setState(before, true);
          seen.likeMain += 1;
        }
        both.forEach(action);
        if (expected) {
          assert.deepEqual({ ...stateOf(pr), actions: undefined }, expected, 'not as on main');
        }
      };
      const readIsIn = () => {
        isIn = new Map(valuesOf(isSame ? main : pr).map(([id, value]) => [id, 0 !== value]));
      };
      const differ = () => {
        isIdentical = false;
        const { participants, canSplitScreenClosed, editSnapshot } = stateOf(pr);
        const { manualSplit, pendingInviteSplit } = stateOf(pr);
        if (copiesValues) {
          main.useAddExpenseStore.setState({
            participants,
            canSplitScreenClosed,
            manualSplit,
            pendingInviteSplit,
            editSnapshot,
            splitTypeSource: undefined,
          });
          return;
        }
        isSame = false;
        setByHand = new Set();
      };
      /** Takes values from a split changed by hand earlier, which main may have stored unevenly. */
      const takeEarlierValues = (action: (store: Store) => void) => {
        const [ours, theirs] = both.map((store) => {
          const { manualSplit, pendingInviteSplit } = stateOf(store);
          return { manualSplit, pendingInviteSplit };
        });
        act(action);
        if (!isDeepStrictEqual(ours, theirs)) {
          differ();
        }
        readIsIn();
      };
      const compare = () => {
        const { amount, splitType } = stateOf(pr);
        if (isIdentical) {
          // Someone added without an amount has no value here, and a 0 on main
          const [ours, theirs] = both.map((store) =>
            valuesOf(store).map(([id, value]) => [id, value ?? 0]),
          );
          assert.deepEqual(ours, theirs, 'values');
        }
        if (EXACT === splitType) {
          // Saved only when what was entered adds up in whole cents, with a blank as 0
          const isInCents = valuesOf(pr).every(
            ([, value = 0]) => value === Number(value.toFixed(2)),
          );
          const entered = valuesOf(pr).reduce((sum, [, value]) => sum + toInteger(value ?? 0), 0);
          [...(0 === amount ? [100, 90, 30, 0.05] : [amount]), entered / 100].forEach((total) => {
            // The stored amount of an expense that is edited brings back its stored split
            const next = { ...current.useAddExpenseStore.getState(), amount: total };
            if (0 !== total && !current.matchesEditSnapshot(next)) {
              const addsUp = isInCents && entered === Math.abs(toInteger(total));
              assert.equal(
                'refused' !== saveWith(pr, total),
                addsUp,
                `exact ${entered} of ${total}`,
              );
            }
          });
        }
        // Selecting a group keeps a split changed by hand, which main's may not have been
        const isSameType = splitType === stateOf(main).splitType;
        if (!isSame && EQUAL === splitType && isSameType) {
          // An equal split has no values: both are the same if the same people are in it
          const isInOnMain = valuesOf(main);
          isSame =
            isInOnMain.every(([id, value]) => isIn.get(id) === (0 !== value)) &&
            isInOnMain.some(([, value]) => !!value) &&
            undefined === stateOf(main).editSnapshot &&
            // What main worked out before this doesn't come back with the next type
            undefined === stateOf(main).splitTypeSource;
          seen.comparedAgain += Number(isSame);
        }
        if (!isSame) {
          return;
        }
        if (EQUAL === splitType && !valuesOf(main).some(([, value]) => !!value)) {
          // Only you are in it, or nobody. Main refuses that until you were ticked by hand
          assert.ok(valuesOf(pr).every(([id, value]) => id === me.id || !value));
          return;
        }
        (0 === amount ? [100, 90, 0.05, -70.01, 1234.56] : [undefined]).forEach((entered) => {
          const [ours, theirs] = both.map((store) =>
            undefined === entered ? save(store) : saveWith(store, entered),
          );
          assert.deepEqual(ours, theirs, `${splitType} with ${entered ?? amount}`);
          seen.compared += 1;
          seen.saved += Number('refused' !== ours);
        });
      };

      const add = (user: User) => {
        const { amount, splitType, participants } = stateOf(pr);
        if (participants.some((p) => p.id === user.id)) {
          return;
        }
        const isAnyoneIn = valuesOf(pr).some(([, value]) => 0 !== value);
        const isEven =
          0 === amount &&
          EQUAL !== splitType &&
          isAnyoneIn &&
          isEvenScreen(splitType, valuesOf(pr));
        act((store) => stateOf(store).actions.addOrUpdateParticipant(user));
        // With an amount, or nobody in the split, someone added to another type than an equal split
        // starts at 0
        isIn.set(user.id, EQUAL === splitType || (0 === amount && isAnyoneIn));
        if (isEven) {
          keepsEven();
        } else {
          setByHand.add(user.id);
        }
      };
      /** An even split without an amount stays the even one. */
      const keepsEven = () => {
        const { splitType } = stateOf(pr);
        const ids = stateOf(pr).participants.map((p) => p.id);
        assert.deepEqual(valuesOf(pr), getEvenValues(ids, isIn, splitType), `even ${splitType}`);
        seen.even += 1;
        differ();
      };
      /**
       * Someone leaves. Without an amount, even percentages that lose a part are worked out again. No
       * other value changes.
       */
      const leave = (id: number, action: (store: Store) => void) => {
        const { amount, splitType } = stateOf(pr);
        const values = valuesOf(pr);
        const isRebalanced =
          0 === amount &&
          PERCENTAGE === splitType &&
          isIn.get(id) &&
          isEvenScreen(splitType, values);
        act(action);
        isIn.delete(id);
        if (isRebalanced) {
          keepsEven();
          seen.rebalanced += 1;
          return;
        }
        assert.deepEqual(
          valuesOf(pr),
          values.filter(([other]) => other !== id),
          'someone leaving changed a value',
        );
      };

      const changeType = (to: SplitType) => {
        const before = stateOf(pr);
        const { amount, splitType: from } = before;
        if (from === to || !current.canSwitchSplitType(before)) {
          return;
        }
        if (from !== stateOf(main).splitType) {
          setByHand = new Set();
        }
        const values = valuesOf(pr);
        const hasNoValue = values.some(([, value]) => undefined === value);
        const isWorkedOut =
          0 !== amount && !(EXACT === from && hasNoValue && !before.canSplitScreenClosed);
        act((store) => stateOf(store).actions.setSplitType(to), isWorkedOut);
        if (isWorkedOut) {
          // From what everyone owes, by the same code
          setByHand = new Set();
          readIsIn();
          return;
        }
        isIdentical = false;
        if (EQUAL === to) {
          assert.deepEqual(
            valuesOf(pr).map(([id, value]) => [id, 0 !== value]),
            values.map(([id]) => [id, isIn.get(id)]),
            'changing the type ticked or unticked someone',
          );
          seen.ticksKept += 1;
          const theirs = valuesOf(main);
          if (
            // Main works it out from an exact split that isn't complete
            0 !== amount ||
            theirs.some(
              ([id, value]) =>
                isIn.get(id) !== (0 !== value) || (me.id !== id && undefined === value),
            ) ||
            !theirs.some(([, value]) => !!value)
          ) {
            differ();
          }
          return;
        }
        if (
          isEvenScreen(from, values) ||
          (hasNoValue &&
            [EXACT, ADJUSTMENT].some((t) => t === from) &&
            [SHARE, PERCENTAGE].some((t) => t === to))
        ) {
          keepsEven();
          return;
        }
        assert.deepEqual(valuesOf(pr), values, 'changing the type changed a typed value');
        seen.typedKept += 1;
        if (0 !== amount) {
          // Main works them out from an exact split that isn't complete
          differ();
        }
      };

      const remove = (id: number) => {
        if (me.id !== id && stateOf(pr).participants.some((p) => p.id === id)) {
          leave(id, (store) => stateOf(store).actions.removeParticipant(id));
        }
      };

      const change = (id: number, value: number) => {
        const { splitType, participants } = stateOf(pr);
        if (
          !participants.some((p) => p.id === id) ||
          current.isSplitWaitingForInvite(stateOf(pr))
        ) {
          return;
        }
        const splitShare = EQUAL === splitType ? Math.min(1, value) : value;
        act((store) => {
          const participant = stateOf(store).participants.find((p) => p.id === id)!;
          stateOf(store).actions.addOrUpdateParticipant({ ...participant, splitShare });
        });
        isIn.set(id, 0 !== splitShare);
        setByHand.add(id);
        if (
          !isSame &&
          EQUAL !== splitType &&
          splitType === stateOf(main).splitType &&
          participants.every((p) => setByHand.has(p.id))
        ) {
          isSame = true;
          seen.comparedAgain += 1;
        }
      };

      const giveAccountBack = (user: User) => {
        const invite = toInvite(user);
        const { participants, pendingInviteSplit } = stateOf(pr);
        const wasIn = participants.some((p) => p.id === invite.id);
        const isAlready = participants.some((p) => p.id === user.id);
        const giveBack = (store: Store) =>
          stateOf(store).actions.replaceParticipant(invite.id, user);
        if (!wasIn && undefined !== pendingInviteSplit[invite.id]) {
          // The value of an invite that left the form for a group
          takeEarlierValues(giveBack);
          return;
        }
        if (wasIn && isAlready) {
          leave(invite.id, giveBack);
          return;
        }
        act(giveBack);
        if (!wasIn) {
          return;
        }
        isIn.set(user.id, isIn.get(invite.id)!);
        if (setByHand.has(invite.id)) {
          setByHand.add(user.id);
        }
        isIn.delete(invite.id);
      };

      users.slice(1, 1 + friends).forEach(add);
      compare();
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
              act((store) => stateOf(store).actions.setAmount(amount)),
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
            remove(users[next.person]!.id);
            break;
          case 'fail':
            remove(toInvite(users[next.person]!).id);
            break;
          case 'return':
            giveAccountBack(users[next.person]!);
            break;
          case 'group':
            takeEarlierValues((store) =>
              stateOf(store).actions.selectGroup(group, users.slice(0, 3)),
            );
            setByHand = new Set();
            break;
          case 'edit':
            act((store) => loadStored(store, next.stored));
            isSame = true;
            isIdentical = true;
            readIsIn();
            break;
        }
        compare();
      });
    },
  );
  fc.assert(property, { ...fcOptions(RUNS), examples: FOUND });

  // It must reach what it checks, which a shorter run can't promise
  const { comparedAgain, rebalanced, ...always } = seen;
  assert.ok(
    RUNS > fcRuns(RUNS) ||
      (Object.values(always).every((count) => 100 < count) &&
        10 < rebalanced &&
        (copiesValues || 100 < comparedAgain)),
    JSON.stringify(seen),
  );
  if (process.env.FC_RUNS) {
    console.info(JSON.stringify(seen));
  }
};

void it('saves what main saves, continuing from the same screen after an even split', () =>
  run(true));

void it('saves what main saves, without ever copying a value', () => run(false));
