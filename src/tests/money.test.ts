/**
 * The money math, as properties (fast-check; FC_SEED replays, FC_RUNS runs more):
 * - the split calculator equals an independent exact oracle (./helpers/splitOracle.ts);
 * - what any client computes, one payer or several, the server stores cent for cent, and its
 *   balance rows add up to zero, mirror and revert exactly, and give everyone their net;
 * - the server refuses money that does not add up;
 * - single-payer requests, including what old app versions still send, are stored and balanced
 *   byte for byte like main did (frozen copies in ./fixtures).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType } from '@prisma/client';
import fc from 'fast-check';

import { calculateParticipantSplit } from '~/store/addStore';
import { computeOwedCents, isValidOwed } from '~/utils/exactSplit';
import {
  type PayerInput,
  getPrimaryPayer,
  getStoredPayers,
  normalizePayers,
  toStoredParticipants,
} from '~/utils/multiPayer';
import { getBalanceRows } from '~/utils/expenseFlows';
import { computePositions, toExpenseInput } from '~/utils/multiPayerSplit';
import { MAX_AMOUNT_CENTS, toFixedNumber, toInteger } from '~/utils/numbers';
import { InvalidExpenseError, PROPORTIONAL_SPLIT_TYPES } from '~/utils/splits';

import { legacyCalculateParticipantSplit } from './fixtures/legacyCalculator';
import {
  legacyBalanceRows,
  legacyToBalancedParticipants,
  legacyToStoredParticipants,
} from './fixtures/legacySplit';
import {
  type ExpenseCase,
  createUser,
  expenseCaseArb,
  fcOptions,
} from './helpers/multiPayerArbitraries';
import {
  type UnitCase,
  oracleBounds,
  oracleOwed,
  toSplitShares,
  unitCaseArb,
} from './helpers/splitOracle';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const byUser = <T extends { userId: number }>(rows: T[]) =>
  [...rows].sort((a, b) => a.userId - b.userId);

/** The positions of a case, or undefined for split inputs the split screen would not save. */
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

type Positions = NonNullable<ReturnType<typeof positionsOf>>;

/** What the server stores for what the client sends. */
const save = (
  c: ExpenseCase,
  input: ReturnType<typeof toExpenseInput>,
  splitType: SplitType = c.splitType,
) => {
  const payers = normalizePayers(
    c.amount / 100,
    input.paidBy,
    input.participants.map((participant) => participant.userId),
    input.payers,
  );
  return {
    payers,
    stored: toStoredParticipants({
      amount: c.amount / 100,
      paidBy: input.paidBy,
      participants: input.participants,
      payers,
      splitType,
    }),
  };
};

void describe('the split calculator', () => {
  void it('equals the exact oracle, conserves every cent and never crosses zero', () => {
    fc.assert(
      fc.property(unitCaseArb(), (c: UnitCase) => {
        const shares = toSplitShares(c);
        const people = c.ids.map((id, i) => ({ ...createUser(id), splitShare: shares[i] }));
        const result = computeOwedCents(c.amount, people, c.type);
        assert.equal(result.canSplitScreenClosed, true);
        assert.deepEqual(result.owed, oracleOwed(c));
        assert.equal(sum(result.owed), c.amount);
        const sign = Math.sign(c.amount);
        oracleBounds(c).forEach((bound, i) => {
          const owed = result.owed[i]!;
          assert.ok(bound.low <= owed && owed <= bound.high);
          if (bound.zero) {
            assert.equal(owed, 0);
          }
          if (SplitType.ADJUSTMENT !== c.type && SplitType.EXACT !== c.type) {
            assert.ok(0 <= owed * sign);
          }
        });
        assert.ok(isValidOwed(c.amount, result.owed, c.type));
      }),
      fcOptions(5_000),
    );
  });
});

void describe('client and server', () => {
  void it('store what the client computes cent for cent, with balance rows that add up, mirror and revert', () => {
    fc.assert(
      fc.property(expenseCaseArb(), (c) => {
        const positions = positionsOf(c);
        fc.pre(undefined !== positions);

        assert.equal(sum(positions.map((p) => p.net)), 0);
        assert.equal(sum(positions.map((p) => p.paid)), c.amount);
        assert.equal(sum(positions.map((p) => p.owed)), c.amount);
        positions.forEach((p) => assert.equal(p.net, p.paid - p.owed));
        const sign = Math.sign(c.amount);
        if (PROPORTIONAL_SPLIT_TYPES.includes(c.splitType)) {
          assert.ok(
            positions.every((p) => 0 <= p.owed * sign && p.owed * sign <= Math.abs(c.amount)),
          );
        }

        const input = toExpenseInput(positions);
        const { payers, stored } = save(c, input);
        assert.equal(input.paidBy, getPrimaryPayer(c.payers.filter((p) => 0 !== p.paid)));
        assert.deepStrictEqual(
          stored.map((row) => ({ userId: row.userId, amount: row.amount })),
          positions.map((p) => ({ userId: p.userId, amount: p.net })),
        );
        if (null === payers) {
          // One person paid it all: stored exactly like before several payers existed.
          assert.ok(stored.every((row) => null === row.paid));
        } else {
          assert.deepStrictEqual(
            getStoredPayers(stored),
            c.payers.filter((p) => 0 !== p.paid).sort((a, b) => a.userId - b.userId),
          );
        }
        stored.forEach((row) => {
          assert.ok(Math.abs(row.amount) <= MAX_AMOUNT_CENTS);
          assert.ok(Math.abs(row.paid ?? 0) <= MAX_AMOUNT_CENTS);
        });

        const rows = getBalanceRows({ paidBy: input.paidBy, expenseParticipants: stored }, 1);
        assert.equal(sum(rows.map((row) => row.amount)), 0);
        const byPair = new Map(rows.map((row) => [`${row.userId}:${row.friendId}`, row.amount]));
        rows.forEach((row) => {
          assert.notEqual(row.userId, row.friendId);
          assert.equal(byPair.get(`${row.friendId}:${row.userId}`), -row.amount);
        });
        positions.forEach((p) => {
          assert.equal(
            sum(rows.filter((row) => row.userId === p.userId).map((row) => row.amount)),
            p.net,
          );
        });
        const reverted = getBalanceRows({ paidBy: input.paidBy, expenseParticipants: stored }, -1);
        rows.forEach((row, index) => assert.equal(row.amount + reverted[index]!.amount, 0));
      }),
      fcOptions(3_000),
    );
  });

  void it('refuse several payers whose money is off by a cent, misnamed, or on a payment', () => {
    const validMulti = expenseCaseArb({ amounts: fc.integer({ min: 2, max: 1_000_000 }) })
      .filter((c) => 2 <= c.payers.length)
      .map((c) => ({ c, positions: positionsOf(c) }))
      .filter((v): v is { c: ExpenseCase; positions: Positions } => {
        if (undefined === v.positions) {
          return false;
        }
        try {
          save(v.c, toExpenseInput(v.positions));
          return true;
        } catch {
          return false;
        }
      });
    fc.assert(
      fc.property(validMulti, fc.nat(), fc.constantFrom(-1, 1), ({ c, positions }, at, delta) => {
        const refused = (change: (input: ReturnType<typeof toExpenseInput>) => void) => {
          const input = toExpenseInput(positions);
          change(input);
          assert.throws(() => save(c, input), InvalidExpenseError);
        };
        // Nets that do not add up to 0
        refused((input) => {
          const p = input.participants[at % input.participants.length]!;
          p.amount = (toInteger(p.amount) + delta) / 100;
        });
        // Paid amounts that do not add up to the amount
        refused((input) => {
          const payer = input.payers[at % input.payers.length]!;
          payer.amount = (toInteger(payer.amount) + delta) / 100;
        });
        // A paidBy that is not the primary payer
        const input = toExpenseInput(positions);
        const others = input.participants.filter((p) => p.userId !== input.paidBy);
        if (0 < others.length) {
          refused((i) => {
            i.paidBy = others[at % others.length]!.userId;
          });
        }
        // A payer outside the expense, or a duplicate payer
        refused((i) => {
          i.payers.push({ userId: 999_999, amount: 0 });
        });
        refused((i) => {
          i.payers.push({ ...i.payers[0]!, amount: 0 });
        });
        // Several payers on a payment
        assert.throws(() => save(c, input, SplitType.SETTLEMENT), InvalidExpenseError);
      }),
      fcOptions(1_000),
    );
  });

  void it('refuse amounts beyond int4 on both sides', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MAX_AMOUNT_CENTS + 1, max: Number.MAX_SAFE_INTEGER }),
        fc.boolean(),
        (cents, refund) => {
          const amount = refund ? -cents : cents;
          const half = Math.trunc(amount / 2);
          const people = [1, 2].map((id) => ({ ...createUser(id), splitShare: 1 }));
          assert.throws(
            () =>
              computePositions(amount, people, SplitType.EQUAL, [
                { userId: 1, paid: amount - half },
                { userId: 2, paid: half },
              ]),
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
                payers: null,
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

type Input = {
  amount: number;
  paidBy: number;
  participants: { userId: number; amount: number }[];
  splitType: SplitType;
};

type Outcome =
  | { ok: true; rows: { userId: number; amount: number }[] }
  | { ok: false; message: string };

const run = (store: () => { userId: number; amount: number }[]): Outcome => {
  try {
    return { ok: true, rows: store() };
  } catch (error) {
    if (error instanceof InvalidExpenseError) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
};

const legacy = (input: Input) =>
  run(() =>
    legacyToStoredParticipants(
      legacyToBalancedParticipants(input.amount, input.paidBy, input.participants, input.splitType),
    ),
  );

const current = (input: Input, payers?: PayerInput[]) => {
  let paid: (number | null)[] = [];
  const outcome = run(() => {
    const rows = toStoredParticipants({
      amount: input.amount,
      paidBy: input.paidBy,
      participants: input.participants,
      payers: normalizePayers(
        input.amount,
        input.paidBy,
        input.participants.map((participant) => participant.userId),
        payers,
      ),
      splitType: input.splitType,
    });
    paid = rows.map((row) => row.paid);
    return rows.map(({ userId, amount }) => ({ userId, amount }));
  });
  return { outcome, paid };
};

/** What a split screen sends for one payer: today's calculator or main's (old app versions). */
const splitScreenInputArb = (calculate: typeof calculateParticipantSplit) =>
  expenseCaseArb({ maxPayers: 1 })
    .map((c) => {
      const payer = c.participants.find((p) => p.id === c.payers[0]!.userId)!;
      const { participants, canSplitScreenClosed } = calculate(
        toFixedNumber(c.amount),
        c.participants,
        c.splitType,
        payer,
      );
      return {
        canSplitScreenClosed,
        input: {
          amount: toFixedNumber(c.amount),
          paidBy: payer.id,
          participants: participants.map((p) => ({ userId: p.id, amount: p.amount ?? 0 })),
          splitType: c.splitType,
        },
      };
    })
    .filter((v) => v.canSplitScreenClosed)
    .map((v) => v.input);

/** Old clients rounded each person on their own, leaving a few cents of drift. */
const driftedInputArb = splitScreenInputArb(calculateParticipantSplit).chain((input) =>
  fc
    .array(fc.tuple(fc.nat(), fc.constantFrom(-0.01, 0.01, -0.02, 0.02)), { maxLength: 4 })
    .map((drifts) => {
      const participants = input.participants.map((p) => ({ ...p }));
      drifts.forEach(([at, delta]) => {
        const participant = participants[at % participants.length]!;
        participant.amount = Math.round((participant.amount + delta) * 100) / 100;
      });
      return { ...input, participants };
    }),
);

/** Payments between two people, any sign and shape. */
const settlementInputArb = fc
  .record({
    payer: fc.integer({ min: 1, max: 1_000 }),
    receiver: fc.integer({ min: 1, max: 1_000 }),
    cents: fc.integer({ min: -MAX_AMOUNT_CENTS, max: MAX_AMOUNT_CENTS }),
    shape: fc.constantFrom('canonical', 'zero', 'any'),
    other: fc.integer({ min: -1_000_000, max: 1_000_000 }),
  })
  .map(({ payer, receiver, cents, shape, other }) => ({
    amount: toFixedNumber(cents),
    paidBy: payer,
    participants: [
      { userId: payer, amount: 'canonical' === shape ? toFixedNumber(cents) : 0 },
      {
        userId: receiver,
        amount:
          'any' === shape ? toFixedNumber(other) : 'zero' === shape ? 0 : toFixedNumber(-cents),
      },
    ],
    splitType: SplitType.SETTLEMENT,
  }));

/** Anything at all: duplicates, a payer not in the expense, NaN, infinities, huge values. */
const weirdNumberArb = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: -100_000, max: 100_000 }).map(toFixedNumber) },
  { weight: 2, arbitrary: fc.double({ min: -1e7, max: 1e7, noNaN: true }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      MAX_AMOUNT_CENTS / 100,
      (MAX_AMOUNT_CENTS + 1) / 100,
      0.005,
      -0.005,
      1e15,
      -0,
    ),
  },
);

const adversarialInputArb = fc.record({
  amount: weirdNumberArb,
  paidBy: fc.integer({ min: 1, max: 6 }),
  participants: fc.array(
    fc.record({ userId: fc.integer({ min: 1, max: 6 }), amount: weirdNumberArb }),
    { minLength: 0, maxLength: 7 },
  ),
  splitType: fc.constantFrom(...Object.values(SplitType)),
});

void describe('single payer, as main stored it', () => {
  void it('stores, rejects and balances every request byte for byte like main, old apps included', () => {
    let accepted = 0;
    fc.assert(
      fc.property(
        fc.oneof(
          splitScreenInputArb(calculateParticipantSplit),
          splitScreenInputArb(legacyCalculateParticipantSplit),
          driftedInputArb,
          settlementInputArb,
          adversarialInputArb,
        ),
        (input: Input) => {
          const expected = legacy(input);
          const { outcome, paid } = current(input);
          // The one difference allowed: main's drift correction could push the payer's row past
          // int4 and stored it; that is now refused as too large.
          if (
            expected.ok &&
            !outcome.ok &&
            expected.rows.some((row) => MAX_AMOUNT_CENTS < Math.abs(row.amount)) &&
            /This amount is too large/.test(outcome.message)
          ) {
            return;
          }
          // Refused exactly when main refused (the message may name an earlier check).
          assert.equal(outcome.ok, expected.ok);
          if (!expected.ok || !outcome.ok) {
            return;
          }
          assert.deepStrictEqual(outcome, expected);
          accepted += 1;
          assert.ok(paid.every((value) => null === value));
          // A new client naming the one payer explicitly saves exactly the same.
          const explicit = current(input, [{ userId: input.paidBy, amount: input.amount }]);
          assert.deepStrictEqual(explicit.outcome, expected);
          assert.ok(explicit.paid.every((value) => null === value));
          ([1, -1] as const).forEach((direction) => {
            assert.deepStrictEqual(
              getBalanceRows(
                { paidBy: input.paidBy, expenseParticipants: outcome.rows },
                direction,
              ),
              legacyBalanceRows(input.paidBy, expected.rows, direction),
            );
          });
        },
      ),
      fcOptions(20_000),
    );
    assert.ok(accepted > 5_000, `only ${accepted} accepted cases compared`);
  });

  void it('agrees between client and server on every payment, whatever the number of people', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 1_000 }), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.boolean(),
        fc.nat(),
        (ids, abs, refund, payerAt) => {
          const amount = refund ? -abs : abs;
          const people = ids.map((id) => ({ ...createUser(id), splitShare: 0 }));
          const payerId = ids[payerAt % ids.length]!;
          const single = calculateParticipantSplit(
            amount / 100,
            people,
            SplitType.SETTLEMENT,
            people.find((p) => p.id === payerId),
          );
          let positions: Positions | undefined;
          try {
            positions = computePositions(amount, people, SplitType.SETTLEMENT, [
              { userId: payerId, paid: amount },
            ]);
          } catch (error) {
            assert.ok(error instanceof InvalidExpenseError);
          }
          assert.equal(undefined !== positions, single.canSplitScreenClosed);
          const request = ids.map((id) => ({
            userId: id,
            amount: id === payerId ? amount / 100 : -amount / 100 / Math.max(1, ids.length - 1),
          }));
          const stored = run(() =>
            toStoredParticipants({
              amount: amount / 100,
              paidBy: payerId,
              participants: positions
                ? positions.map((p) => ({ userId: p.userId, amount: p.net / 100 }))
                : request,
              payers: null,
              splitType: SplitType.SETTLEMENT,
            }),
          );
          assert.equal(stored.ok, undefined !== positions);
          if (positions && stored.ok) {
            assert.deepEqual(
              byUser(stored.rows).map((r) => r.amount),
              byUser(positions).map((p) => p.net || 0),
            );
          }
        },
      ),
      fcOptions(3_000),
    );
  });
});
