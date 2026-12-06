/**
 * The exact split calculator (src/utils/exactSplit.ts) and everything built on it:
 * - the math audit's failing inputs, as regressions;
 * - properties against an independent oracle (./helpers/splitOracle.ts): the app's established
 *   rounding (nearest cent, halves toward minus infinity, total fixed at ascending ids) done
 *   exactly, no sign crossing, order independence, and the server accepting whatever the client
 *   computes;
 * - a classified differential against main's calculator (./fixtures/legacyCalculator.ts): every
 *   difference must be one of main's known defects, or the test fails.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType } from '@prisma/client';
import fc from 'fast-check';

import { calculateParticipantSplit } from '~/store/addStore';
import { computeOwedCents, isValidOwed, toRational } from '~/utils/exactSplit';
import { normalizePayers, toStoredParticipants } from '~/utils/multiPayer';
import { computePositions, toExpenseInput } from '~/utils/multiPayerSplit';
import { MAX_AMOUNT_CENTS, sumHundredths, toFixedNumber, toInteger } from '~/utils/numbers';
import {
  InvalidExpenseError,
  SETTLEMENT_PARTIES_MESSAGE,
  toBalancedParticipants,
} from '~/utils/splits';

import auditCases from './fixtures/auditCases.json';
import { legacyCalculateParticipantSplit } from './fixtures/legacyCalculator';
import { createUser, fcOptions } from './helpers/multiPayerArbitraries';
import {
  type UnitCase,
  isPolicyWithTiesFlipped,
  oracleBounds,
  oracleOwed,
  toSplitShares,
  unitCaseArb,
} from './helpers/splitOracle';

const participantsOf = (c: UnitCase) => {
  const shares = toSplitShares(c);
  return c.ids.map((id, i) => ({ ...createUser(id), splitShare: shares[i] }));
};

const byUser = <T extends { userId: number }>(rows: T[]) =>
  [...rows].sort((a, b) => a.userId - b.userId);

/** What the server stores for what the client computes (several payers or one). */
const saveOnServer = (
  amount: number,
  splitType: SplitType,
  positions: ReturnType<typeof computePositions>,
) => {
  const input = toExpenseInput(positions);
  const payers = normalizePayers(
    amount / 100,
    input.paidBy,
    input.participants.map((p) => p.userId),
    input.payers,
  );
  return toStoredParticipants({
    amount: amount / 100,
    paidBy: input.paidBy,
    participants: input.participants,
    payers,
    splitType,
  });
};

/** Splits |amount| among `ids` from cut points, one positive part per payer. */
const payersFor = (c: UnitCase, cuts: number[], count: number) => {
  const abs = Math.abs(c.amount);
  const k = Math.max(1, Math.min(count, c.ids.length, abs));
  const points = [...new Set(cuts.map((x) => 1 + (x % Math.max(1, abs - 1))))]
    .filter((x) => x < abs)
    .sort((a, b) => a - b)
    .slice(0, k - 1);
  const sign = 0 > c.amount ? -1 : 1;
  return [...points, abs].map((p, i) => ({
    userId: c.ids[i]!,
    paid: sign * (p - (0 === i ? 0 : points[i - 1]!)),
  }));
};

void describe('toRational reads numbers as the decimals they were written as', () => {
  void it('parses decimals, exponents and signs exactly', () => {
    assert.deepEqual(toRational(33.33), { n: 3333n, d: 100n });
    assert.deepEqual(toRational(-0.01), { n: -1n, d: 100n });
    assert.deepEqual(toRational(1e21), { n: 1000000000000000000000n, d: 1n });
    assert.deepEqual(toRational(1.5e-7), { n: 15n, d: 100000000n });
    assert.deepEqual(toRational(0), { n: 0n, d: 1n });
    assert.equal(toRational(Number.NaN), null);
    assert.equal(toRational(Number.POSITIVE_INFINITY), null);
  });
});

void describe('the math audit, as regressions', () => {
  void it('1. a rounding correction never crosses zero (2 cents, SHARE 1:68:100:100)', () => {
    [2, -2].forEach((amount) => {
      const c: UnitCase = {
        amount,
        type: SplitType.SHARE,
        ids: [1, 2, 3, 4],
        units: [1, 68, 100, 100],
      };
      const sign = Math.sign(amount);
      const positions = computePositions(amount, participantsOf(c), c.type, [
        { userId: 3, paid: sign },
        { userId: 4, paid: sign },
      ]);
      // Rounded: 0, 1, 1, 1 (3 cents); the extra cent comes off the lowest id rounded up
      // (person 2), never off person 1, who has a positive share and was rounded to 0.
      assert.deepEqual(
        positions.map((p) => p.owed),
        [0, 0, sign, sign],
      );
      assert.doesNotThrow(() => saveOnServer(amount, c.type, positions));
    });
  });

  void it('2. the result does not depend on the order (ADJUSTMENT 8 cents, 0.01/0.02/0.03/0)', () => {
    const c: UnitCase = {
      amount: 8,
      type: SplitType.ADJUSTMENT,
      ids: [1, 2, 3, 4],
      units: [1, 2, 3, 0],
    };
    const people = participantsOf(c);
    const payers = [
      { userId: 1, paid: 1 },
      { userId: 4, paid: 7 },
    ];
    const forward = computePositions(8, people, c.type, payers);
    const backward = computePositions(8, [...people].reverse(), c.type, [...payers].reverse());
    // Ideal shares 1.5, 2.5, 3.5 and 0.5 all round down (6 cents); the 2 missing cents go to the
    // lowest ids.
    assert.deepEqual(
      byUser(forward).map((p) => p.owed),
      [2, 3, 3, 0],
    );
    assert.deepEqual(byUser(backward), byUser(forward));
  });

  void it('3. the drift correction cannot push the payer past int4', () => {
    assert.throws(
      () =>
        toBalancedParticipants(
          21474836.47,
          1,
          [
            { userId: 1, amount: 21474836.47 },
            { userId: 2, amount: -21474836.47 },
            { userId: 3, amount: -0.01 },
          ],
          SplitType.EQUAL,
        ),
      /This amount is too large/,
    );
  });

  void it('29 cents between two: the odd cent goes to the lower id, whoever paid', () => {
    const c: UnitCase = { amount: 29, type: SplitType.EQUAL, ids: [1, 2], units: [1, 1] };
    [1, 2].forEach((payer) => {
      const people = participantsOf(c);
      const { participants } = calculateParticipantSplit(0.29, people, c.type, people[payer - 1]);
      const owed = participants.map(
        (p, i) => (i === payer - 1 ? 29 : 0) - toInteger(p.amount ?? 0),
      );
      assert.deepEqual(owed, [15, 14]);
    });
  });

  void it("the audit's other failing cases now match the policy and are accepted", () => {
    (auditCases as (UnitCase & { payers: { userId: number; paid: number }[] })[]).forEach((c) => {
      const positions = computePositions(c.amount, participantsOf(c), c.type, c.payers);
      assert.deepEqual(
        positions.map((p) => p.owed),
        oracleOwed(c),
      );
      assert.doesNotThrow(() => saveOnServer(c.amount, c.type, positions));
      const reversed = computePositions(
        c.amount,
        [...participantsOf(c)].reverse(),
        c.type,
        [...c.payers].reverse(),
      );
      assert.deepEqual(byUser(reversed), byUser(positions));
    });
  });
});

void describe('the math re-audit: completeness is exact too', () => {
  void it('EXACT 3 cents as 0.001 / 0.004 / 0.030: refused in any order, with a clear reason', () => {
    const shares = [0.001, 0.004, 0.03];
    const people = shares.map((splitShare, i) => ({ ...createUser(i + 1), splitShare }));
    const payers = [
      { userId: 1, paid: 1 },
      { userId: 3, paid: 2 },
    ];
    [people, [...people].reverse()].forEach((order) => {
      assert.equal(computeOwedCents(3, order, SplitType.EXACT).canSplitScreenClosed, false);
      assert.throws(
        () => computePositions(3, order, SplitType.EXACT, payers),
        /at most 2 decimals/,
      );
    });
    // The same values in whole cents (0.00 / 0.00 / 0.03) add up and work in any order.
    const cents = [0, 0, 0.03].map((splitShare, i) => ({ ...createUser(i + 1), splitShare }));
    [cents, [...cents].reverse()].forEach((order) => {
      assert.deepEqual(
        byUser(computePositions(3, order, SplitType.EXACT, payers)).map((p) => p.owed),
        [0, 0, 3],
      );
    });
  });

  void it('EXACT and ADJUSTMENT need every value in whole cents, even when the total adds up', () => {
    // 0.005 + 0.995 is exactly 1.00, but neither is whole cents.
    assert.equal(owedOf(100, SplitType.EXACT, [0.005, 0.995]).canSplitScreenClosed, false);
    assert.equal(owedOf(100, SplitType.EXACT, [0.01, 0.99]).canSplitScreenClosed, true);
    assert.equal(owedOf(100, SplitType.EXACT, [0.995, 0.005, 0]).canSplitScreenClosed, false);
    assert.equal(owedOf(100, SplitType.ADJUSTMENT, [0.005, 0]).canSplitScreenClosed, false);
    assert.equal(owedOf(100, SplitType.ADJUSTMENT, [0.01, 0]).canSplitScreenClosed, true);
    assert.equal(owedOf(100, SplitType.ADJUSTMENT, [0, 0.005]).canSplitScreenClosed, false);
  });

  void it('PERCENTAGE 0.001 / 0.001 / 99.993: the same answer in any order', () => {
    const shares = [0.001, 0.001, 99.993];
    const people = shares.map((splitShare, i) => ({ ...createUser(i + 1), splitShare }));
    const forward = computeOwedCents(10_000, people, SplitType.PERCENTAGE);
    const backward = computeOwedCents(10_000, [...people].reverse(), SplitType.PERCENTAGE);
    // 99.995% rounds to 100.00% in hundredths, exactly: complete either way.
    assert.equal(forward.canSplitScreenClosed, true);
    assert.deepEqual([...backward.owed].reverse(), forward.owed);
    assert.equal(sumHundredths(shares), sumHundredths([...shares].reverse()));
    assert.equal(sumHundredths(shares), 10_000);
  });

  void it('sums hundredths exactly, whatever the order', () => {
    assert.equal(sumHundredths([0.001, 0.004, 0.03]), 4);
    assert.equal(sumHundredths([0.03, 0.004, 0.001]), 4);
    assert.equal(sumHundredths([33.33, 33.33, 33.34]), 10_000);
    assert.ok(Number.isNaN(sumHundredths([1, Number.NaN])));
    // Rounded like Math.round (halves up), for negative sums too.
    assert.deepEqual(
      [0.013, 0.015, -0.013, -0.015, -0.017, -0.005, 0.005].map((v) => sumHundredths([v])),
      [1, 2, -1, -1, -2, 0, 1],
    );
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.integer({ min: -100_000, max: 100_000 }).map((n) => n / 1_000),
            fc.double({ min: -1e4, max: 1e4, noNaN: true }),
          ),
          { maxLength: 12 },
        ),
        fc.nat(),
        (values, seed) => {
          const shuffled = [...values].sort(
            (a, b) => ((a * 7919 + seed) % 13) - ((b * 7919 + seed) % 13),
          );
          assert.equal(sumHundredths(shuffled), sumHundredths(values));
          assert.equal(sumHundredths([...values].reverse()), sumHundredths(values));
        },
      ),
      fcOptions(3_000),
    );
  });

  void it('acceptance and results never depend on the order, for every split type and precision', () => {
    // Values at and beyond the precision each type allows: cents (and thousandths, refused) for
    // EXACT and ADJUSTMENT, thousandths and arbitrary decimals for percentages and shares, near
    // the completeness boundaries.
    const valueArb = fc.oneof(
      fc.integer({ min: -100, max: 10_000 }).map((n) => n / 100),
      fc.integer({ min: 0, max: 100_000 }).map((n) => n / 1_000),
      fc.double({ min: 0, max: 100, noNaN: true }),
      fc.constantFrom(0, 0.001, 0.005, 0.004, 0.03, 33.333, 33.334, 99.993, 99.995),
    );
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.values(SplitType)),
        fc.integer({ min: -100_000, max: 100_000 }),
        fc.uniqueArray(fc.integer({ min: 1, max: 1_000 }), { minLength: 1, maxLength: 8 }),
        fc.array(valueArb, { minLength: 8, maxLength: 8 }),
        fc.boolean(),
        fc.nat(),
        (type, amount, ids, values, complete, payerAt) => {
          const shares = values.slice(0, ids.length);
          // Often make the values add up exactly, to sit on the completeness boundary.
          if (complete && SplitType.PERCENTAGE === type) {
            shares[0] =
              Math.round((100 - shares.slice(1).reduce((a, b) => a + b, 0)) * 1000) / 1000;
          }
          if (complete && SplitType.EXACT === type) {
            shares[0] =
              Math.round(
                (Math.abs(amount) / 100 - shares.slice(1).reduce((a, b) => a + b, 0)) * 1000,
              ) / 1000;
          }
          const people = ids.map((id, i) => ({ ...createUser(id), splitShare: shares[i] }));
          const payerId = ids[payerAt % ids.length];
          const result = computeOwedCents(amount, people, type, payerId);
          const reversed = computeOwedCents(amount, [...people].reverse(), type, payerId);
          assert.equal(reversed.canSplitScreenClosed, result.canSplitScreenClosed);
          assert.deepEqual([...reversed.owed].reverse(), result.owed);
          const rotated = [...people.slice(1), ...people.slice(0, 1)];
          const r2 = computeOwedCents(amount, rotated, type, payerId);
          assert.equal(r2.canSplitScreenClosed, result.canSplitScreenClosed);
          assert.deepEqual([...r2.owed.slice(-1), ...r2.owed.slice(0, -1)], result.owed);
        },
      ),
      fcOptions(10_000),
    );
  });
});

void describe('the math re-audit: a payment is between exactly two people', () => {
  void it('SETTLEMENT 1.00 with three people: refused by the client as by the server', () => {
    const people = [1, 2, 3].map((id) => ({ ...createUser(id), splitShare: 0 }));
    assert.equal(
      computeOwedCents(100, people, SplitType.SETTLEMENT, 1).canSplitScreenClosed,
      false,
    );
    assert.throws(
      () => computePositions(100, people, SplitType.SETTLEMENT, [{ userId: 1, paid: 100 }]),
      (error: Error) => SETTLEMENT_PARTIES_MESSAGE === error.message,
    );
    assert.throws(
      () =>
        toStoredParticipants({
          amount: 1,
          paidBy: 1,
          participants: [
            { userId: 1, amount: 1 },
            { userId: 2, amount: -0.5 },
            { userId: 3, amount: -0.5 },
          ],
          payers: null,
          splitType: SplitType.SETTLEMENT,
        }),
      (error: Error) => SETTLEMENT_PARTIES_MESSAGE === error.message,
    );
    assert.equal(
      calculateParticipantSplit(1, people, SplitType.SETTLEMENT, people[0]).canSplitScreenClosed,
      false,
    );
  });

  void it('client and server agree on every payment, whatever the number of people', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 1_000 }), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.boolean(),
        fc.nat(),
        fc.boolean(),
        (ids, abs, refund, payerAt, payerInSplit) => {
          const amount = refund ? -abs : abs;
          const people = ids.map((id) => ({ ...createUser(id), splitShare: 0 }));
          const payerId = payerInSplit ? ids[payerAt % ids.length]! : 9_999;
          const paidBy = people.find((p) => p.id === payerId);

          // The split screen and computePositions decide the same way.
          const single = calculateParticipantSplit(
            amount / 100,
            people,
            SplitType.SETTLEMENT,
            paidBy,
          );
          let positions: ReturnType<typeof computePositions> | undefined;
          try {
            positions = computePositions(amount, people, SplitType.SETTLEMENT, [
              { userId: payerId, paid: amount },
            ]);
          } catch (error) {
            assert.ok(error instanceof InvalidExpenseError);
          }
          assert.equal(undefined !== positions, single.canSplitScreenClosed);

          // The server, sent what the client would send (or what an old app sent): accepted
          // exactly when the client accepts, with the same cents; else refused.
          const request = ids.map((id) => ({
            userId: id,
            amount: id === payerId ? amount / 100 : -amount / 100 / Math.max(1, ids.length - 1),
          }));
          let stored: { userId: number; amount: number }[] | undefined;
          let refusal: string | undefined;
          try {
            stored = toStoredParticipants({
              amount: amount / 100,
              paidBy: payerId,
              participants: positions
                ? positions.map((p) => ({ userId: p.userId, amount: p.net / 100 }))
                : request,
              payers: null,
              splitType: SplitType.SETTLEMENT,
            });
          } catch (error) {
            assert.ok(error instanceof InvalidExpenseError);
            refusal = error.message;
          }
          assert.equal(undefined !== stored, undefined !== positions);
          if (positions && stored) {
            assert.deepEqual(
              byUser(stored).map((r) => r.amount),
              byUser(positions).map((p) => p.net || 0),
            );
          }
          if (payerInSplit && !positions) {
            assert.equal(refusal, SETTLEMENT_PARTIES_MESSAGE);
          }
        },
      ),
      fcOptions(5_000),
    );
  });
});

void describe('exact calculator properties', () => {
  void it('equals the independent oracle: nearest cent, halves down, total fixed at ascending ids', () => {
    fc.assert(
      fc.property(unitCaseArb(), (c) => {
        const result = computeOwedCents(c.amount, participantsOf(c), c.type);
        assert.equal(result.canSplitScreenClosed, true);
        assert.deepEqual(result.owed, oracleOwed(c));
      }),
      fcOptions(5_000),
    );
  });

  void it('never crosses zero: each share is its ideal rounded down or up, a zero share is 0', () => {
    fc.assert(
      fc.property(unitCaseArb(), (c) => {
        const { owed } = computeOwedCents(c.amount, participantsOf(c), c.type);
        const sign = Math.sign(c.amount);
        oracleBounds(c).forEach((b, i) => {
          assert.ok(b.low <= owed[i]! && owed[i]! <= b.high);
          if (b.zero) {
            assert.equal(owed[i], 0);
          }
          if (SplitType.ADJUSTMENT !== c.type && SplitType.EXACT !== c.type) {
            assert.ok(0 <= owed[i]! * sign);
          }
        });
        assert.equal(
          owed.reduce((s, o) => s + o, 0),
          c.amount,
        );
        assert.ok(isValidOwed(c.amount, owed, c.type));
      }),
      fcOptions(5_000),
    );
  });

  void it('is permutation invariant: shuffling people and payers changes nobody', () => {
    fc.assert(
      fc.property(
        unitCaseArb().chain((c) =>
          fc.tuple(
            fc.constant(c),
            fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 11, maxLength: 11 }),
            fc.integer({ min: 1, max: 12 }),
            fc.shuffledSubarray(
              c.ids.map((_, i) => i),
              {
                minLength: c.ids.length,
                maxLength: c.ids.length,
              },
            ),
          ),
        ),
        ([c, cuts, count, order]) => {
          const people = participantsOf(c);
          const payers = payersFor(c, cuts, count);
          const positions = computePositions(c.amount, people, c.type, payers);
          const shuffled = computePositions(
            c.amount,
            order.map((i) => people[i]!),
            c.type,
            [...payers].reverse(),
          );
          assert.deepEqual(byUser(shuffled), byUser(positions));
        },
      ),
      fcOptions(3_000),
    );
  });

  void it('for a fixed payer, the order of the people never changes anything', () => {
    fc.assert(
      fc.property(
        unitCaseArb({ maxAmount: 10_000_000 }).chain((c) =>
          fc.tuple(
            fc.constant(c),
            fc.nat(),
            fc.shuffledSubarray(
              c.ids.map((_, i) => i),
              { minLength: c.ids.length, maxLength: c.ids.length },
            ),
          ),
        ),
        ([c, payerIndex, order]) => {
          const people = participantsOf(c);
          const payer = people[payerIndex % people.length]!;
          const netsOf = (list: typeof people) =>
            calculateParticipantSplit(c.amount / 100, list, c.type, payer)
              .participants.map((p) => [p.id, toInteger(p.amount ?? 0)])
              .sort((a, b) => a[0]! - b[0]!);
          assert.deepEqual(netsOf(order.map((i) => people[i]!)), netsOf(people));
        },
      ),
      fcOptions(3_000),
    );
  });

  void it('the server accepts what the client computes, one payer or several', () => {
    fc.assert(
      fc.property(
        unitCaseArb(),
        fc.array(fc.integer({ min: 1, max: 1_000_000 }), { minLength: 11, maxLength: 11 }),
        fc.integer({ min: 1, max: 12 }),
        (c, cuts, count) => {
          const people = participantsOf(c);
          const payers = payersFor(c, cuts, count);
          const positions = computePositions(c.amount, people, c.type, payers);
          const stored = saveOnServer(c.amount, c.type, positions);
          assert.deepEqual(
            byUser(stored).map((r) => r.amount),
            byUser(positions).map((p) => p.net || 0),
          );

          // Today's single-payer path: the split screen's amounts through the server's checks.
          const payer = people.find((p) => p.id === payers[0]!.userId)!;
          const single = calculateParticipantSplit(c.amount / 100, people, c.type, payer);
          assert.equal(single.canSplitScreenClosed, true);
          assert.doesNotThrow(() =>
            toBalancedParticipants(
              c.amount / 100,
              payer.id,
              single.participants.map((p) => ({ userId: p.id, amount: p.amount ?? 0 })),
              c.type,
            ),
          );
        },
      ),
      fcOptions(5_000),
    );
  });

  void it('never returns a share or net beyond int4 as saveable', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: MAX_AMOUNT_CENTS }),
        fc.integer({ min: 1, max: MAX_AMOUNT_CENTS }),
        (abs, extra) => {
          // An adjustment below zero lifts the others' shares: here past int4.
          const people = [1, 2].map((id) => ({ ...createUser(id), splitShare: 0 }));
          people[0]!.splitShare = toFixedNumber(-extra);
          const { canSplitScreenClosed, participants } = calculateParticipantSplit(
            abs / 100,
            people,
            SplitType.ADJUSTMENT,
            people[0],
          );
          const nets = participants.map((p) => toInteger(p.amount ?? 0));
          if (canSplitScreenClosed) {
            assert.ok(nets.every((n) => Math.abs(n) <= MAX_AMOUNT_CENTS));
          }
        },
      ),
      fcOptions(2_000),
    );
  });
});

/**
 * Every way main's calculator can differ from the exact one, in order. Anything else fails.
 * - overflow: a net beyond int4;
 * - sign: a share of the wrong sign, or a cent for someone with no share;
 * - beyond-rounding: a share further than one rounding step from its exact value;
 * - order: main's own result changes when the people are listed in reverse;
 * - float-tie: an exact half cent rounded the other way because of float noise
 *   (0.545 * 100 is 54.50000000000001), i.e. exactly the policy with some ties flipped.
 * There is no class for "leftover cents placed differently": the policy is main's convention.
 */
const classify = (c: UnitCase, payerIndex: number) => {
  const people = participantsOf(c);
  const payer = people[payerIndex % people.length]!;
  const owedOf = (result: ReturnType<typeof calculateParticipantSplit>, list = people) => {
    const nets = new Map(result.participants.map((p) => [p.id, toInteger(p.amount ?? 0)]));
    return {
      nets: [...nets.values()],
      owed: c.ids.map((id) => (id === payer.id ? c.amount : 0) - (nets.get(id) ?? 0)),
      closed: result.canSplitScreenClosed,
      list,
    };
  };
  const legacy = owedOf(legacyCalculateParticipantSplit(c.amount / 100, people, c.type, payer));
  const exact = owedOf(calculateParticipantSplit(c.amount / 100, people, c.type, payer));

  if (legacy.closed && legacy.nets.some((n) => MAX_AMOUNT_CENTS < Math.abs(n))) {
    return 'overflow';
  }
  assert.equal(exact.closed, true, 'the exact calculator closes every valid split');
  if (!legacy.closed) {
    return 'unclassified: main could not close a valid split';
  }
  if (JSON.stringify(legacy.owed) === JSON.stringify(exact.owed)) {
    return 'same';
  }
  const bounds = oracleBounds(c);
  const sign = Math.sign(c.amount);
  if (
    legacy.owed.some(
      (o, i) =>
        (bounds[i]!.zero && 0 !== o) ||
        (SplitType.ADJUSTMENT !== c.type && SplitType.EXACT !== c.type && 0 > o * sign),
    )
  ) {
    return 'sign';
  }
  if (legacy.owed.some((o, i) => o < bounds[i]!.low || o > bounds[i]!.high)) {
    return 'beyond-rounding';
  }
  const reversedPeople = [...people].reverse();
  const reversed = legacyCalculateParticipantSplit(c.amount / 100, reversedPeople, c.type, payer);
  const reversedOwed = owedOf(reversed, reversedPeople).owed;
  if (JSON.stringify(reversedOwed) !== JSON.stringify(legacy.owed)) {
    return 'order';
  }
  if (isPolicyWithTiesFlipped(c, legacy.owed)) {
    return 'float-tie';
  }
  return 'unclassified';
};

const runDifferential = (arb: fc.Arbitrary<UnitCase>, runs: number, label: string) => {
  const counts: Record<string, number> = {};
  fc.assert(
    fc.property(arb, fc.nat(), (c, payerIndex) => {
      const kind = classify(c, payerIndex);
      counts[kind] = (counts[kind] ?? 0) + 1;
      assert.ok(!kind.startsWith('unclassified'), `${kind}: ${JSON.stringify(c)}`);
    }),
    fcOptions(runs),
  );
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const differ = total - (counts.same ?? 0);
  console.info(
    `differential vs main (${label}): ${total} cases, ${differ} differ (${((100 * differ) / total).toFixed(2)}%)`,
    JSON.stringify(counts),
  );
  return counts;
};

void describe('single payer: equal to main except for its classified defects', () => {
  void it('realistic expenses: 2–8 people, up to 1,000.00', () => {
    runDifferential(unitCaseArb({ maxPeople: 8, maxAmount: 100_000 }), 20_000, 'realistic');
  });

  void it('everyday: an equal split of 1.00–500.00 among 2–6 people, everyone in', () => {
    runDifferential(
      fc
        .record({
          ids: fc.uniqueArray(fc.integer({ min: 1, max: 100_000 }), { minLength: 2, maxLength: 6 }),
          amount: fc.integer({ min: 100, max: 50_000 }),
        })
        .map(({ ids, amount }) => ({
          amount,
          type: SplitType.EQUAL,
          ids,
          units: ids.map(() => 1),
        })),
      20_000,
      'everyday equal',
    );
  });

  void it('anything: 1–12 people, 1 cent to int4, refunds', () => {
    runDifferential(unitCaseArb(), 20_000, 'full range');
  });
});

const owedOf = (
  amount: number,
  type: SplitType,
  shares: (number | undefined)[],
  payerId?: number,
) =>
  computeOwedCents(
    amount,
    shares.map((splitShare, i) => ({ id: i + 1, splitShare })),
    type,
    payerId,
  );

void describe('exact calculator edges', () => {
  void it('a zero amount keeps the participants and can be saved', () => {
    const people = [1, 2].map((id) => ({ ...createUser(id), splitShare: 1 }));
    const result = calculateParticipantSplit(0, people, SplitType.EQUAL, people[0]);
    assert.equal(result.canSplitScreenClosed, true);
    assert.equal(result.participants, people);
  });

  void it('refuses amounts that are not whole cents or beyond int4, and no participants', () => {
    assert.deepEqual(owedOf(1.5, SplitType.EQUAL, [1, 1]), {
      canSplitScreenClosed: false,
      owed: [0, 0],
    });
    assert.deepEqual(owedOf(Number.NaN, SplitType.EQUAL, [1]), {
      canSplitScreenClosed: false,
      owed: [0],
    });
    // Beyond int4: shown, but never saveable.
    assert.deepEqual(owedOf(MAX_AMOUNT_CENTS + 1, SplitType.EQUAL, [1, 1]), {
      canSplitScreenClosed: false,
      owed: [1_073_741_824, 1_073_741_824],
    });
    assert.deepEqual(owedOf(100, SplitType.EQUAL, []), { canSplitScreenClosed: false, owed: [] });
    assert.deepEqual(owedOf(100, SplitType.SETTLEMENT, []), {
      canSplitScreenClosed: false,
      owed: [],
    });
    assert.deepEqual(owedOf(100, SplitType.ADJUSTMENT, []), {
      canSplitScreenClosed: false,
      owed: [],
    });
    // A payment with nobody but the payer in it.
    assert.deepEqual(owedOf(100, SplitType.SETTLEMENT, [0], 1), {
      canSplitScreenClosed: false,
      owed: [0],
    });
    assert.deepEqual(owedOf(100, SplitType.SHARE, [1, Number.NaN]), {
      canSplitScreenClosed: false,
      owed: [0, 0],
    });
    // Nobody in an equal split.
    assert.deepEqual(owedOf(100, SplitType.EQUAL, [0, 0]), {
      canSplitScreenClosed: false,
      owed: [0, 0],
    });
  });

  void it('shows an incomplete split as each value rounded on its own, halves away from zero', () => {
    // 50% + 49% of 1.01: 50.5 -> 51 and 49.49 -> 49.
    assert.deepEqual(owedOf(101, SplitType.PERCENTAGE, [50, 49]), {
      canSplitScreenClosed: false,
      owed: [51, 49],
    });
    assert.deepEqual(owedOf(-101, SplitType.PERCENTAGE, [50, 49]), {
      canSplitScreenClosed: false,
      owed: [-51, -49],
    });
    // EXACT values that don't add up: each as entered.
    assert.deepEqual(owedOf(1_000, SplitType.EXACT, [3.33, 4.5]), {
      canSplitScreenClosed: false,
      owed: [333, 450],
    });
    // Adjustments over the amount: (1.00 - 1.50) / 2 + adjustment, so -0.25 + 1.50 and -0.25.
    assert.deepEqual(owedOf(100, SplitType.ADJUSTMENT, [1.5, 0]), {
      canSplitScreenClosed: false,
      owed: [125, -25],
    });
    // -0.255 rounds away from zero to -26.
    assert.deepEqual(owedOf(100, SplitType.ADJUSTMENT, [1.51, 0]), {
      canSplitScreenClosed: false,
      owed: [126, -26],
    });
  });

  void it('never shows or saves a value beyond int4', () => {
    // Exactly int4 max either way is still shown.
    assert.deepEqual(
      owedOf(100, SplitType.EXACT, [-MAX_AMOUNT_CENTS / 100, MAX_AMOUNT_CENTS / 100]),
      {
        canSplitScreenClosed: false,
        owed: [-MAX_AMOUNT_CENTS, MAX_AMOUNT_CENTS],
      },
    );
    // Incomplete EXACT entries beyond int4 show nothing, whichever sign.
    assert.deepEqual(owedOf(100, SplitType.EXACT, [30_000_000, 1]), {
      canSplitScreenClosed: false,
      owed: [0, 0],
    });
    assert.deepEqual(owedOf(100, SplitType.EXACT, [-30_000_000, 1]), {
      canSplitScreenClosed: false,
      owed: [0, 0],
    });
    // A complete split whose share would pass int4: a large negative adjustment lifts the other.
    const lifted = toFixedNumber(-2 * MAX_AMOUNT_CENTS);
    assert.deepEqual(owedOf(100, SplitType.ADJUSTMENT, [lifted, 0]), {
      canSplitScreenClosed: false,
      owed: [0, 0],
    });
    // Shares within int4, but the payer's net (amount minus a negative share) beyond it.
    const people = [1, 2, 3].map((id) => ({ ...createUser(id), splitShare: 0 }));
    const x = MAX_AMOUNT_CENTS - 50;
    const r = (100 + x) / 2;
    people[0]!.splitShare = toFixedNumber(-(x + r));
    const result = calculateParticipantSplit(1, people, SplitType.ADJUSTMENT, people[0]);
    assert.equal(result.canSplitScreenClosed, false);
    assert.deepEqual(
      result.participants.map((p) => p.amount),
      [0, 0, 0],
    );
  });

  void it('rounds negative shares exactly too (EXACT and ADJUSTMENT below zero)', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 1_000 }), { minLength: 2, maxLength: 8 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.array(fc.integer({ min: -1_000_000, max: 1_000_000 }), { minLength: 8, maxLength: 8 }),
        fc.boolean(),
        fc.boolean(),
        (ids, abs, raw, refund, exactType) => {
          const units = raw.slice(0, ids.length);
          let c: UnitCase;
          if (exactType) {
            // EXACT values, some negative, that add up to the amount.
            units[0] = abs - units.slice(1).reduce((s, u) => s + u, 0);
            c = { amount: refund ? -abs : abs, type: SplitType.EXACT, ids, units };
          } else {
            // Adjustments, some negative, adding up to at most the amount.
            const total = units.reduce((s, u) => s + u, 0);
            if (total > abs) {
              units[0] = units[0]! - (total - abs);
            }
            c = { amount: refund ? -abs : abs, type: SplitType.ADJUSTMENT, ids, units };
          }
          const result = computeOwedCents(c.amount, participantsOf(c), c.type);
          fc.pre(result.canSplitScreenClosed);
          assert.deepEqual(result.owed, oracleOwed(c));
        },
      ),
      fcOptions(3_000),
    );
  });

  void it('isValidOwed refuses non-cents, int4 overflow and totals that do not add up', () => {
    assert.equal(isValidOwed(100, [60, 40], SplitType.EQUAL), true);
    assert.equal(isValidOwed(1.5, [1.5], SplitType.EXACT), false);
    assert.equal(isValidOwed(MAX_AMOUNT_CENTS + 1, [MAX_AMOUNT_CENTS + 1], SplitType.EXACT), false);
    assert.equal(isValidOwed(MAX_AMOUNT_CENTS + 1, [MAX_AMOUNT_CENTS, 1], SplitType.EXACT), false);
    assert.equal(isValidOwed(MAX_AMOUNT_CENTS, [MAX_AMOUNT_CENTS - 1, 1], SplitType.EQUAL), true);
    assert.equal(isValidOwed(100, [60, 40.5], SplitType.EXACT), false);
    assert.equal(isValidOwed(100, [60, 39], SplitType.EXACT), false);
    assert.equal(isValidOwed(100, [120, -20], SplitType.EXACT), true);
    assert.equal(isValidOwed(100, [120, -20], SplitType.SHARE), false);
    assert.equal(isValidOwed(-100, [-120, 20], SplitType.PERCENTAGE), false);
    assert.equal(isValidOwed(-100, [-60, -40], SplitType.PERCENTAGE), true);
  });
});

void describe('the server never rejects the calculator: error class check', () => {
  void it('only refuses input it should', () => {
    assert.throws(
      () =>
        computePositions(100, [{ ...createUser(1), splitShare: Number.NaN }], SplitType.SHARE, [
          { userId: 1, paid: 100 },
        ]),
      InvalidExpenseError,
    );
  });
});
