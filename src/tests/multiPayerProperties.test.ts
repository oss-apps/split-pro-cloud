/**
 * Property-based tests (fast-check) of the money code for expenses paid by several people: the
 * client side (`computePositions`) and the server side (`normalizePayers`,
 * `toStoredParticipants`, `getBalanceRows`). Seeded: set FC_SEED to replay, FC_RUNS to run more.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType } from '@prisma/client';
import fc from 'fast-check';

import {
  type Payer,
  getBalanceRows,
  getPrimaryPayer,
  getStoredPayers,
  normalizePayers,
  toStoredParticipants,
} from '~/utils/multiPayer';
import { computePositions, toExpenseInput } from '~/utils/multiPayerSplit';
import { MAX_AMOUNT_CENTS, toInteger } from '~/utils/numbers';
import { InvalidExpenseError, PROPORTIONAL_SPLIT_TYPES } from '~/utils/splits';

import { type ExpenseCase, expenseCaseArb, fcOptions } from './helpers/multiPayerArbitraries';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The positions of a case, or undefined for split inputs the split screen would not let you save. */
const positionsOf = (c: ExpenseCase) => {
  try {
    return computePositions(c.amount, c.participants, c.splitType, c.payers);
  } catch (error) {
    if (error instanceof InvalidExpenseError) {
      return undefined;
    }
    throw error;
  }
};

/** What the server stores for what the client would send. */
const storeOnServer = (c: ExpenseCase, positions: NonNullable<ReturnType<typeof positionsOf>>) => {
  const input = toExpenseInput(positions);
  const payers = normalizePayers(
    c.amount / 100,
    input.paidBy,
    input.participants.map((participant) => participant.userId),
    input.payers,
  );
  return {
    input,
    payers,
    stored: toStoredParticipants({
      amount: c.amount / 100,
      paidBy: input.paidBy,
      participants: input.participants,
      payers,
      splitType: c.splitType,
    }),
  };
};

/** What the server stores, or undefined when it refuses the input. */
const acceptedOnServer = (
  c: ExpenseCase,
  positions: NonNullable<ReturnType<typeof positionsOf>>,
) => {
  try {
    return storeOnServer(c, positions);
  } catch (error) {
    if (error instanceof InvalidExpenseError) {
      return undefined;
    }
    throw error;
  }
};

void describe('multi-payer properties: client positions', () => {
  void it('conserve every cent: nets add up to 0, paid and owed to the amount', () => {
    fc.assert(
      fc.property(expenseCaseArb(), (c) => {
        const positions = positionsOf(c);
        fc.pre(undefined !== positions);

        assert.equal(sum(positions.map((p) => p.net)), 0);
        assert.equal(sum(positions.map((p) => p.paid)), c.amount);
        assert.equal(sum(positions.map((p) => p.owed)), c.amount);
        positions.forEach((p) => {
          assert.ok(Number.isSafeInteger(p.net) && Number.isSafeInteger(p.owed));
          assert.equal(p.net, p.paid - p.owed);
        });
      }),
      fcOptions(3_000),
    );
  });

  void it('are deterministic, and do not depend on the order of the payers', () => {
    fc.assert(
      fc.property(
        expenseCaseArb().chain((c) =>
          fc.tuple(
            fc.constant(c),
            fc.shuffledSubarray(c.payers, {
              minLength: c.payers.length,
              maxLength: c.payers.length,
            }),
          ),
        ),
        ([c, payers]) => {
          const positions = positionsOf(c);
          fc.pre(undefined !== positions);
          assert.deepStrictEqual(positionsOf(c), positions);
          assert.deepStrictEqual(
            computePositions(c.amount, c.participants, c.splitType, payers),
            positions,
          );
        },
      ),
      fcOptions(1_500),
    );
  });

  void it('are what the server accepts and stores, cent for cent', () => {
    fc.assert(
      fc.property(expenseCaseArb(), (c) => {
        const positions = positionsOf(c);
        fc.pre(undefined !== positions);
        const isMulti = 1 < c.payers.filter((p) => 0 !== p.paid).length;
        const sign = Math.sign(c.amount);
        // The split screen's rounding can, for refunds with tiny percentages, give someone a share
        // of the wrong sign (as for one payer, see the PR). The server must refuse those.
        const outOfBounds =
          PROPORTIONAL_SPLIT_TYPES.includes(c.splitType) &&
          positions.some((p) => 0 > p.owed * sign || Math.abs(c.amount) < p.owed * sign);
        if (isMulti && outOfBounds) {
          assert.throws(() => storeOnServer(c, positions), InvalidExpenseError);
          return;
        }
        let saved;
        try {
          saved = storeOnServer(c, positions);
        } catch (error) {
          // One payer: exactly today's validation, compared with main in the differential test.
          if (!isMulti && error instanceof InvalidExpenseError) {
            return;
          }
          throw error;
        }
        const { input, payers, stored } = saved;

        assert.equal(input.paidBy, getPrimaryPayer(c.payers.filter((p) => 0 !== p.paid)));
        assert.deepStrictEqual(
          stored.map((row) => ({ userId: row.userId, amount: row.amount })),
          positions.map((p) => ({ userId: p.userId, amount: p.net })),
        );
        if (null === payers) {
          // One person paid it all: stored exactly like today, without `paid`.
          assert.ok(stored.every((row) => null === row.paid));
          assert.equal(1, c.payers.filter((p) => 0 !== p.paid).length);
        } else {
          assert.deepStrictEqual(
            stored.map((row) => row.paid),
            positions.map((p) => p.paid),
          );
          assert.deepStrictEqual(
            getStoredPayers(stored),
            c.payers.filter((p) => 0 !== p.paid).sort((a, b) => a.userId - b.userId),
          );
        }
        stored.forEach((row) => {
          assert.ok(Math.abs(row.amount) <= MAX_AMOUNT_CENTS);
          assert.ok(Math.abs(row.paid ?? 0) <= MAX_AMOUNT_CENTS);
        });
      }),
      fcOptions(3_000),
    );
  });
});

void describe('multi-payer properties: balance rows', () => {
  void it('add up to 0, mirror, move each person by their net and revert exactly', () => {
    fc.assert(
      fc.property(expenseCaseArb(), (c) => {
        const positions = positionsOf(c);
        fc.pre(undefined !== positions);
        const saved = acceptedOnServer(c, positions);
        fc.pre(undefined !== saved);
        const { input, stored } = saved;
        const rows = getBalanceRows(input.paidBy, stored, 1);

        assert.equal(sum(rows.map((row) => row.amount)), 0);
        const byPair = new Map(rows.map((row) => [`${row.userId}:${row.friendId}`, row.amount]));
        rows.forEach((row) => {
          assert.notEqual(row.userId, row.friendId);
          assert.equal(byPair.get(`${row.friendId}:${row.userId}`), -row.amount);
        });
        // Each person's balance with everyone moves by exactly their net on the expense.
        positions.forEach((p) => {
          assert.equal(
            sum(rows.filter((row) => row.userId === p.userId).map((row) => row.amount)),
            p.net,
          );
        });
        const reverted = getBalanceRows(input.paidBy, stored, -1);
        rows.forEach((row, index) => assert.equal(row.amount + reverted[index]!.amount, 0));
        // A stable order, so concurrent writers never deadlock.
        const keys = rows.map((row) => [row.userId, row.friendId] as const);
        keys.slice(1).forEach(([userId, friendId], index) => {
          const [prevUser, prevFriend] = keys[index]!;
          assert.ok(prevUser < userId || (prevUser === userId && prevFriend <= friendId));
        });
      }),
      fcOptions(3_000),
    );
  });
});

void describe('multi-payer properties: the primary payer', () => {
  void it('is whoever paid the most, the lowest id on a tie, whatever the order', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.record({
            userId: fc.integer({ min: 1, max: 50 }),
            paid: fc.integer({ min: 1, max: 5 }),
          }),
          { selector: (payer) => payer.userId, minLength: 1, maxLength: 12 },
        ),
        fc.boolean(),
        (payers: Payer[], refund) => {
          const signed = payers.map((p) => ({ ...p, paid: refund ? -p.paid : p.paid }));
          const top = Math.max(...payers.map((p) => p.paid));
          const expected = Math.min(...payers.filter((p) => p.paid === top).map((p) => p.userId));
          assert.equal(getPrimaryPayer(signed), expected);
          assert.equal(getPrimaryPayer([...signed].reverse()), expected);
        },
      ),
      fcOptions(2_000),
    );
  });
});

void describe('multi-payer properties: the server rejects', () => {
  const validMulti = expenseCaseArb({ amounts: fc.integer({ min: 2, max: 1_000_000 }) })
    .filter((c) => 2 <= c.payers.length)
    .map((c) => ({ c, positions: positionsOf(c) }))
    .filter(
      (v): v is { c: ExpenseCase; positions: NonNullable<ReturnType<typeof positionsOf>> } =>
        undefined !== v.positions && undefined !== acceptedOnServer(v.c, v.positions),
    );

  const save = (
    c: ExpenseCase,
    input: ReturnType<typeof toExpenseInput>,
    splitType = c.splitType,
  ) =>
    toStoredParticipants({
      amount: c.amount / 100,
      paidBy: input.paidBy,
      participants: input.participants,
      payers: normalizePayers(
        c.amount / 100,
        input.paidBy,
        input.participants.map((participant) => participant.userId),
        input.payers,
      ),
      splitType,
    });

  void it('nets that do not add up to 0, by even one cent', () => {
    fc.assert(
      fc.property(validMulti, fc.nat(), fc.constantFrom(-1, 1), ({ c, positions }, at, delta) => {
        const input = toExpenseInput(positions);
        const index = at % input.participants.length;
        input.participants[index]!.amount =
          (toInteger(input.participants[index]!.amount) + delta) / 100;
        assert.throws(() => save(c, input), InvalidExpenseError);
      }),
      fcOptions(1_000),
    );
  });

  void it('paid amounts that do not add up to the amount, by even one cent', () => {
    fc.assert(
      fc.property(validMulti, fc.nat(), fc.constantFrom(-1, 1), ({ c, positions }, at, delta) => {
        const input = toExpenseInput(positions);
        const payer = input.payers[at % input.payers.length]!;
        payer.amount = (toInteger(payer.amount) + delta) / 100;
        assert.throws(() => save(c, input), InvalidExpenseError);
      }),
      fcOptions(1_000),
    );
  });

  void it('a paidBy that is not the primary payer', () => {
    fc.assert(
      fc.property(validMulti, fc.nat(), ({ c, positions }, at) => {
        const input = toExpenseInput(positions);
        const others = input.participants.filter((p) => p.userId !== input.paidBy);
        fc.pre(0 < others.length);
        input.paidBy = others[at % others.length]!.userId;
        assert.throws(() => save(c, input), InvalidExpenseError);
      }),
      fcOptions(1_000),
    );
  });

  void it('a payer who is not part of the expense, a duplicate payer, and mixed signs', () => {
    fc.assert(
      fc.property(validMulti, ({ c, positions }) => {
        const input = toExpenseInput(positions);
        const outsider = { ...input, payers: [...input.payers, { userId: 999_999, amount: 0 }] };
        assert.throws(() => save(c, outsider), InvalidExpenseError);
        const duplicate = {
          ...input,
          payers: [...input.payers, { ...input.payers[0]!, amount: 0 }],
        };
        assert.throws(() => save(c, duplicate), InvalidExpenseError);
        // Move one cent from one payer into a negative paid amount for another person.
        const [first, ...rest] = input.payers;
        const sign = Math.sign(c.amount);
        const mixed = {
          ...input,
          payers: [{ ...first!, amount: first!.amount + sign * 0.01 }, ...rest].concat(
            input.participants
              .filter((p) => !input.payers.some((payer) => payer.userId === p.userId))
              .slice(0, 1)
              .map((p) => ({ userId: p.userId, amount: -sign * 0.01 })),
          ),
        };
        fc.pre(mixed.payers.length > input.payers.length);
        assert.throws(() => save(c, mixed), InvalidExpenseError);
      }),
      fcOptions(500),
    );
  });

  void it('several payers on a payment (settlement)', () => {
    fc.assert(
      fc.property(validMulti, ({ c, positions }) => {
        assert.throws(
          () => save(c, toExpenseInput(positions), SplitType.SETTLEMENT),
          InvalidExpenseError,
        );
      }),
      fcOptions(300),
    );
  });

  void it('amounts beyond int4, client side and server side', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MAX_AMOUNT_CENTS + 1, max: Number.MAX_SAFE_INTEGER }),
        fc.boolean(),
        (cents, refund) => {
          const amount = refund ? -cents : cents;
          const people = [1, 2].map((id) => ({
            id,
            name: null,
            email: null,
            emailVerified: null,
            deletedAt: null,
            createdAt: null,
            image: null,
            currency: 'USD',
            splitShare: 1,
          }));
          const half = Math.trunc(amount / 2);
          assert.throws(
            () =>
              computePositions(amount, people, SplitType.EQUAL, [
                { userId: 1, paid: amount - half },
                { userId: 2, paid: half },
              ]),
            InvalidExpenseError,
          );
          // The server: a paid amount, a net or the amount beyond int4.
          assert.throws(
            () =>
              normalizePayers(
                amount / 100,
                1,
                [1, 2],
                [
                  { userId: 1, amount: (amount - half) / 100 },
                  { userId: 2, amount: half / 100 },
                ],
              ),
            InvalidExpenseError,
          );
          assert.throws(
            () =>
              toStoredParticipants({
                amount: amount / 100,
                paidBy: 1,
                participants: [
                  { userId: 1, amount: amount / 100 },
                  { userId: 2, amount: -amount / 100 },
                ],
                payers: [
                  { userId: 1, paid: amount - half },
                  { userId: 2, paid: half },
                ],
                splitType: SplitType.EXACT,
              }),
            InvalidExpenseError,
          );
        },
      ),
      fcOptions(500),
    );
  });
});

void describe('multi-payer: examples', () => {
  const people = [1, 2, 3, 4].map((id) => ({
    id,
    name: null,
    email: null,
    emailVerified: null,
    deletedAt: null,
    createdAt: null,
    image: null,
    currency: 'USD',
    splitShare: 1,
  }));

  void it('dinner 120: Alice paid 80, Bob 40, split equally among four', () => {
    const positions = computePositions(12_000, people, SplitType.EQUAL, [
      { userId: 1, paid: 8_000 },
      { userId: 2, paid: 4_000 },
    ]);
    assert.deepStrictEqual(
      positions.map((p) => [p.userId, p.paid, p.owed, p.net]),
      [
        [1, 8_000, 3_000, 5_000],
        [2, 4_000, 3_000, 1_000],
        [3, 0, 3_000, -3_000],
        [4, 0, 3_000, -3_000],
      ],
    );
    const { input, stored } = storeOnServer(
      { amount: 12_000, splitType: SplitType.EQUAL, participants: people, payers: [] },
      positions,
    );
    assert.equal(input.paidBy, 1);
    assert.deepStrictEqual(getBalanceRows(1, stored, 1), [
      { userId: 1, friendId: 2, amount: -1_000 },
      { userId: 1, friendId: 3, amount: 3_000 },
      { userId: 1, friendId: 4, amount: 3_000 },
      { userId: 2, friendId: 1, amount: 1_000 },
      { userId: 3, friendId: 1, amount: -3_000 },
      { userId: 4, friendId: 1, amount: -3_000 },
    ]);
  });

  void it('1 cent between two payers is one payer: they cannot both pay a part', () => {
    assert.throws(() =>
      computePositions(1, people, SplitType.EQUAL, [
        { userId: 1, paid: 1 },
        { userId: 2, paid: 1 },
      ]),
    );
    const positions = computePositions(1, people, SplitType.EQUAL, [
      { userId: 2, paid: 1 },
      { userId: 1, paid: 0 },
    ]);
    assert.equal(sum(positions.map((p) => p.owed)), 1);
    assert.equal(toExpenseInput(positions).paidBy, 2);
  });

  void it('a tie goes to the lowest user id', () => {
    assert.equal(
      getPrimaryPayer([
        { userId: 9, paid: 500 },
        { userId: 4, paid: 500 },
      ]),
      4,
    );
  });

  void it('a zero amount with no one paying is a plain single-payer expense', () => {
    assert.equal(normalizePayers(0, 1, [1, 2], [{ userId: 1, amount: 0 }]), null);
  });
});
