/**
 * Differential test: for single-payer input, the new code must store exactly what origin/main
 * (fe8bc5a) stored and write exactly the same balance rows, byte for byte (`deepStrictEqual`, so
 * even -0 vs 0 counts), and must reject exactly what it rejected, with the same message. The
 * reference is a frozen verbatim copy in ./fixtures/legacySplit.ts.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType } from '@prisma/client';
import fc from 'fast-check';

import { calculateParticipantSplit } from '~/store/addStore';
import {
  type PayerInput,
  getBalanceRows,
  normalizePayers,
  toStoredParticipants,
} from '~/utils/multiPayer';
import { MAX_AMOUNT_CENTS, toFixedNumber } from '~/utils/numbers';
import { InvalidExpenseError } from '~/utils/splits';

import {
  legacyBalanceRows,
  legacyToBalancedParticipants,
  legacyToStoredParticipants,
} from './fixtures/legacySplit';
import { legacyCalculateParticipantSplit } from './fixtures/legacyCalculator';
import { createUser, expenseCaseArb, fcOptions } from './helpers/multiPayerArbitraries';

type Input = {
  amount: number;
  paidBy: number;
  participants: { userId: number; amount: number }[];
  splitType: SplitType;
};

type Outcome =
  | { ok: true; rows: { userId: number; amount: number }[] }
  | { ok: false; message: string };

const run = (save: () => { userId: number; amount: number }[]): Outcome => {
  try {
    return { ok: true, rows: save() };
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

/** The new code, with no payers (old clients) or the given payers (new clients). */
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
    // Exactly the keys main stored, in the same order.
    return rows.map(({ userId, amount }) => ({ userId, amount }));
  });
  return { outcome, paid };
};

let compared = { accepted: 0, rejected: 0 };

/**
 * The one difference allowed: main's drift correction could push the payer's row past int4
 * (math audit, bug 3), and stored it; now that is refused as too large.
 */
let overflowsFixed = 0;
const isOverflowFix = (expected: Outcome, outcome: Outcome) =>
  expected.ok &&
  !outcome.ok &&
  expected.rows.some((row) => MAX_AMOUNT_CENTS < Math.abs(row.amount)) &&
  /This amount is too large/.test(outcome.message);

const assertSameAsMain = (input: Input) => {
  const expected = legacy(input);
  const { outcome, paid } = current(input);
  if (isOverflowFix(expected, outcome)) {
    overflowsFixed += 1;
    return;
  }
  assert.deepStrictEqual(outcome, expected);

  // A new client naming the one payer explicitly saves exactly the same.
  const explicit = current(input, [{ userId: input.paidBy, amount: input.amount }]);
  assert.equal(explicit.outcome.ok, expected.ok);

  if (!expected.ok || !outcome.ok || !explicit.outcome.ok) {
    compared.rejected += 1;
    return;
  }
  compared.accepted += 1;
  assert.deepStrictEqual(explicit.outcome.rows, expected.rows);
  assert.ok(paid.every((value) => null === value));
  assert.ok(explicit.paid.every((value) => null === value));

  ([1, -1] as const).forEach((direction) => {
    assert.deepStrictEqual(
      getBalanceRows(input.paidBy, outcome.rows, direction),
      legacyBalanceRows(input.paidBy, expected.rows, direction),
    );
  });
};

/** What today's clients send: the split screen's participant amounts for one payer. */
const clientInputArb = expenseCaseArb({ maxPayers: 1 })
  .map((c) => {
    const payer = c.participants.find((p) => p.id === c.payers[0]!.userId)!;
    const { participants, canSplitScreenClosed } = calculateParticipantSplit(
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

/**
 * What app versions 1.0.0–1.0.4 (and web builds before this PR) send: the split screen's amounts
 * from main's float calculator, frozen in ./fixtures/legacyCalculator.ts.
 */
const oldAppInputArb = expenseCaseArb({ maxPayers: 1 })
  .map((c) => {
    const payer = c.participants.find((p) => p.id === c.payers[0]!.userId)!;
    const { participants, canSplitScreenClosed } = legacyCalculateParticipantSplit(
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
  // The old split screen only lets a complete split be saved.
  .filter((v) => v.canSplitScreenClosed)
  .map((v) => v.input);

/** Old clients rounded each person on their own, leaving a few cents of drift. */
const driftedInputArb = clientInputArb.chain((input) =>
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

/** Payments between two people, any sign, as personal and group settlements send them. */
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

/** Anything at all: duplicates, a payer not in the expense, noise, NaN, infinities, huge values. */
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
      -(MAX_AMOUNT_CENTS + 1) / 100,
      0.005,
      -0.005,
      0.015,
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

/** A valid split whose rows are then shifted so they add up to zero, as exact clients send. */
const balancedArbitraryInputArb = fc
  .record({
    ids: fc.uniqueArray(fc.integer({ min: 1, max: 50 }), { minLength: 1, maxLength: 12 }),
    cents: fc.array(fc.integer({ min: -500_000, max: 500_000 }), { minLength: 12, maxLength: 12 }),
    splitType: fc.constantFrom(...Object.values(SplitType)),
    payerAt: fc.nat(),
  })
  .map(({ ids, cents, splitType, payerAt }) => {
    const paidBy = ids[payerAt % ids.length]!;
    const others = ids
      .filter((id) => id !== paidBy)
      .map((id, i) => ({ userId: id, cents: cents[i]! }));
    const payerCents = -others.reduce((sum, p) => sum + p.cents, 0);
    return {
      amount: toFixedNumber(payerCents + (cents[11] ?? 0)),
      paidBy,
      participants: [
        { userId: paidBy, amount: toFixedNumber(payerCents) },
        ...others.map((p) => ({ userId: p.userId, amount: toFixedNumber(p.cents) })),
      ],
      splitType,
    };
  });

void describe('single payer: byte-identical to origin/main', () => {
  void it('for what the split screen sends, every split type, refunds included', () => {
    compared = { accepted: 0, rejected: 0 };
    fc.assert(fc.property(clientInputArb, assertSameAsMain), fcOptions(5_000));
    assert.ok(compared.accepted > compared.rejected * 10, JSON.stringify(compared));
  });

  void it("for what old apps send (main's float calculator): every request kept exactly", () => {
    const seen = { accepted: 0, rejected: 0 };
    fc.assert(
      fc.property(oldAppInputArb, (input) => {
        const expected = legacy(input);
        const { outcome, paid } = current(input);
        // No exception here: main accepted -> accepted with the same cents; rejected -> rejected.
        assert.deepStrictEqual(outcome, expected);
        if (expected.ok) {
          seen.accepted += 1;
          assert.ok(paid.every((value) => null === value));
        } else {
          seen.rejected += 1;
        }
      }),
      fcOptions(100_000),
    );
    console.info(`old app requests: ${JSON.stringify(seen)}, every outcome identical to main`);
    assert.ok(seen.accepted > seen.rejected * 50, JSON.stringify(seen));
  });

  void it('for old clients with rounding drift', () => {
    overflowsFixed = 0;
    fc.assert(fc.property(driftedInputArb, assertSameAsMain), fcOptions(3_000));
    console.info(`drift: ${overflowsFixed} of 3000 differ, all main storing a row beyond int4`);
  });

  void it('for personal and group payments (settlements) of any shape', () => {
    fc.assert(fc.property(settlementInputArb, assertSameAsMain), fcOptions(3_000));
  });

  void it('for balanced but arbitrary rows, any split type', () => {
    fc.assert(fc.property(balancedArbitraryInputArb, assertSameAsMain), fcOptions(3_000));
  });

  void it('for invalid and adversarial input: rejected exactly like main', () => {
    fc.assert(fc.property(adversarialInputArb, assertSameAsMain), fcOptions(5_000));
  });

  void it('for a hand-picked dinner, cent for cent', () => {
    const people = [1, 2, 3].map((id) => ({ ...createUser(id), splitShare: 1 }));
    const { participants } = calculateParticipantSplit(100, people, SplitType.EQUAL, people[0]);
    assertSameAsMain({
      amount: 100,
      paidBy: 1,
      participants: participants.map((p) => ({ userId: p.id, amount: p.amount ?? 0 })),
      splitType: SplitType.EQUAL,
    });
  });
});
