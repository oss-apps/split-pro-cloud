import { SplitType } from '@prisma/client';
import fc from 'fast-check';

import { MAX_AMOUNT_CENTS } from '~/utils/numbers';

/**
 * An independent oracle for the split policy, written separately from src/utils/exactSplit.ts:
 * it starts from integer units (cents, hundredths of a percent, whole shares), never parses a
 * float, and allocates by sorting exact remainders.
 *
 * Policy: ideal = exact rational share of |amount|; owed = floor(ideal), plus one cent each for
 * the largest remainders (ties to the lower id) until the total is |amount|; sign of the amount.
 */
export type UnitCase = {
  amount: number;
  type: SplitType;
  ids: number[];
  /** EQUAL 0/1, PERCENTAGE hundredths of a percent, SHARE whole shares, EXACT/ADJUSTMENT cents. */
  units: number[];
};

const floorDiv = (n: bigint, d: bigint) => (n >= 0n ? n / d : -((-n + d - 1n) / d));

/** Each person's ideal share of |amount| as [numerator, denominator], in the order of `ids`. */
export const oracleIdeals = (c: UnitCase): [bigint, bigint][] => {
  const abs = BigInt(Math.abs(c.amount));
  const units = c.units.map(BigInt);
  const total = units.reduce((s, u) => s + u, 0n);
  const n = BigInt(c.ids.length);
  return units.map((u) => {
    switch (c.type) {
      case SplitType.EQUAL: {
        const k = BigInt(units.filter((x) => 0n !== x).length);
        return [0n === u ? 0n : abs, k];
      }
      case SplitType.PERCENTAGE:
      case SplitType.SHARE:
      case SplitType.EXACT:
        return [abs * u, total];
      default:
        // ADJUSTMENT: (abs - total) / n + u
        return [abs - total + u * n, n];
    }
  });
};

/** Owed cents by the policy, signed like the amount, in the order of `ids`. */
export const oracleOwed = (c: UnitCase): number[] => {
  const abs = BigInt(Math.abs(c.amount));
  const ideals = oracleIdeals(c);
  const floors = ideals.map(([n, d]) => floorDiv(n, d));
  const leftover = Number(abs - floors.reduce((s, f) => s + f, 0n));
  const ranked = ideals
    .map(([n, d], i) => ({ i, r: n - floors[i]! * d, d }))
    .filter((x) => 0n !== x.r)
    .sort((a, b) => {
      const diff = b.r * a.d - a.r * b.d;
      return 0n !== diff ? (0n < diff ? 1 : -1) : c.ids[a.i]! - c.ids[b.i]!;
    });
  const owed = floors.map((f) => f);
  ranked.slice(0, leftover).forEach(({ i }) => (owed[i] = owed[i]! + 1n));
  const sign = 0 > c.amount ? -1 : 1;
  return owed.map((o) => Number(o) * sign || 0);
};

/** Floor and ceiling of each ideal, signed like the amount (low <= high). */
export const oracleBounds = (c: UnitCase) => {
  const sign = 0 > c.amount ? -1 : 1;
  return oracleIdeals(c).map(([n, d]) => {
    const lo = floorDiv(n, d);
    const hi = 0n === n % d ? lo : lo + 1n;
    const a = Number(lo) * sign || 0;
    const b = Number(hi) * sign || 0;
    return { low: Math.min(a, b), high: Math.max(a, b), zero: 0n === n };
  });
};

/** The split screen's inputs for a unit case: percentages and cents back in major units. */
export const toSplitShares = (c: UnitCase) =>
  c.units.map((u) =>
    [SplitType.PERCENTAGE, SplitType.EXACT, SplitType.ADJUSTMENT].includes(c.type as never)
      ? u / 100
      : u,
  );

const partition = (total: number, parts: number) =>
  fc
    .array(fc.integer({ min: 0, max: total }), { minLength: parts - 1, maxLength: parts - 1 })
    .map((cuts) => {
      const sorted = [...cuts].sort((a, b) => a - b);
      return [...sorted, total].map((cut, i) => cut - (0 === i ? 0 : sorted[i - 1]!));
    });

/** Random unit cases: 1–12 people with unordered ids, amounts from 1 cent to int4, refunds. */
export const unitCaseArb = ({
  maxPeople = 12,
  maxAmount = MAX_AMOUNT_CENTS,
  types = [
    SplitType.EQUAL,
    SplitType.PERCENTAGE,
    SplitType.SHARE,
    SplitType.EXACT,
    SplitType.ADJUSTMENT,
  ] as SplitType[],
}: { maxPeople?: number; maxAmount?: number; types?: SplitType[] } = {}): fc.Arbitrary<UnitCase> =>
  fc
    .record({
      ids: fc.uniqueArray(fc.integer({ min: 1, max: 100_000 }), {
        minLength: 1,
        maxLength: maxPeople,
      }),
      abs: fc.oneof(
        fc.constantFrom(1, 2, 3, 7, 29, 99, 100, 101, 1_000),
        fc.integer({ min: 1, max: Math.min(maxAmount, 100_000) }),
        fc.integer({ min: 1, max: maxAmount }),
        fc.constantFrom(maxAmount, maxAmount - 1),
      ),
      refund: fc.integer({ min: 0, max: 4 }).map((x) => 0 === x),
      type: fc.constantFrom(...types),
    })
    .chain(({ ids, abs, refund, type }) => {
      const n = ids.length;
      const units: fc.Arbitrary<number[]> =
        SplitType.EQUAL === type
          ? fc
              .array(fc.integer({ min: 0, max: 2 }), { minLength: n, maxLength: n })
              .map((u) => u.map((x) => (0 === x ? 0 : 1)))
              .map((u) => (u.some(Boolean) ? u : [1, ...u.slice(1)]))
          : SplitType.PERCENTAGE === type
            ? partition(10_000, n)
            : SplitType.SHARE === type
              ? fc
                  .array(
                    fc.oneof(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 1_000 })),
                    {
                      minLength: n,
                      maxLength: n,
                    },
                  )
                  .map((u) => (u.some(Boolean) ? u : [1, ...u.slice(1)]))
              : SplitType.EXACT === type
                ? partition(abs, n)
                : fc.integer({ min: 0, max: abs }).chain((budget) => partition(budget, n));
      return units.map((u) => ({ amount: refund ? -abs : abs, type, ids, units: u }));
    });
