import { SplitType, type User } from '@prisma/client';
import fc from 'fast-check';

import { type Participant } from '~/store/addStore';
import { MAX_AMOUNT_CENTS, toFixedNumber } from '~/utils/numbers';

/** Seed for every property test, so a failure reproduces; override with FC_SEED. */
export const FC_SEED = Number(process.env.FC_SEED ?? 20261206);

/** Runs per property; override with FC_RUNS (e.g. FC_RUNS=20000 for a long soak). */
export const fcRuns = (defaultRuns: number) => Number(process.env.FC_RUNS ?? defaultRuns);

export const fcOptions = (defaultRuns: number) => ({
  seed: FC_SEED,
  numRuns: fcRuns(defaultRuns),
  // A failure prints the seed and path, so `FC_SEED=… ` replays exactly that case.
  verbose: 1 as const,
  includeErrorInReport: true,
  // Mutation testing only needs to know a test fails: skip shrinking there.
  endOnFailure: '1' === process.env.FC_END_ON_FAILURE,
});

export const SPLIT_TYPES = [
  SplitType.EQUAL,
  SplitType.PERCENTAGE,
  SplitType.SHARE,
  SplitType.EXACT,
  SplitType.ADJUSTMENT,
] as const;

export const createUser = (id: number): User => ({
  id,
  name: `User ${id}`,
  email: `user-${id}@example.com`,
  emailVerified: null,
  deletedAt: null,
  createdAt: null,
  image: null,
  photo: null,
  currency: 'USD',
});

/** Positive amounts in cents, biased to the edges: 1 cent, a few cents, round sums and int4. */
export const absAmountArb = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(1, 2, 3, 7, 99, 100, 101, 1_000, 10_000, 12_000) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: 100_000 }) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: MAX_AMOUNT_CENTS }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      MAX_AMOUNT_CENTS,
      MAX_AMOUNT_CENTS - 1,
      MAX_AMOUNT_CENTS - 99,
      Math.floor(MAX_AMOUNT_CENTS / 2),
      Math.floor(MAX_AMOUNT_CENTS / 3),
    ),
  },
);

/** Amounts in cents with refunds (negative) about one time in five. */
export const amountArb = fc
  .tuple(absAmountArb, fc.integer({ min: 0, max: 4 }))
  .map(([abs, refund]) => (0 === refund ? -abs : abs));

/** `total` split into `parts` non-negative whole numbers, from random cut points. */
const partitionArb = (total: number, parts: number) =>
  fc
    .array(fc.integer({ min: 0, max: total }), { minLength: parts - 1, maxLength: parts - 1 })
    .map((cuts) => {
      const sorted = [...cuts].sort((a, b) => a - b);
      return [...sorted, total].map((cut, index) => cut - (0 === index ? 0 : sorted[index - 1]!));
    });

/** Valid split inputs (`splitShare`s) for `count` people and an absolute amount in cents. */
export const sharesArb = (splitType: SplitType, count: number, absCents: number) => {
  switch (splitType) {
    case SplitType.EQUAL:
      return fc
        .array(fc.boolean(), { minLength: count, maxLength: count })
        .map((included) => (included.some(Boolean) ? included : [true, ...included.slice(1)]))
        .map((included) => included.map((share) => (share ? 1 : 0)));
    case SplitType.PERCENTAGE:
      // Percentages with up to two decimals that add up to exactly 100.
      return partitionArb(10_000, count).map((hundredths) => hundredths.map((h) => h / 100));
    case SplitType.SHARE:
      return fc
        .array(fc.oneof(fc.integer({ min: 0, max: 10 }), fc.constantFrom(0.5, 1.5, 2.25)), {
          minLength: count,
          maxLength: count,
        })
        .map((shares) => (shares.some((share) => 0 < share) ? shares : [1, ...shares.slice(1)]));
    case SplitType.EXACT:
      return partitionArb(absCents, count).map((cents) => cents.map(toFixedNumber));
    default:
      // ADJUSTMENT: extras that add up to at most the amount.
      return fc
        .integer({ min: 0, max: absCents })
        .chain((budget) => partitionArb(budget, count))
        .map((cents) => cents.map(toFixedNumber));
  }
};

export type ExpenseCase = {
  amount: number;
  splitType: SplitType;
  participants: Participant[];
  /** What each payer paid, in cents, with the expense's sign. */
  payers: { userId: number; paid: number }[];
};

/**
 * A random expense: 1–12 people (ids in random order, not 1..n), a split, and 1..n payers who
 * together paid the amount. `maxPayers: 1` gives single-payer expenses.
 */
export const expenseCaseArb = ({
  maxPeople = 12,
  maxPayers = 12,
  splitTypes = SPLIT_TYPES as readonly SplitType[],
  amounts = amountArb,
}: {
  maxPeople?: number;
  maxPayers?: number;
  splitTypes?: readonly SplitType[];
  amounts?: fc.Arbitrary<number>;
} = {}): fc.Arbitrary<ExpenseCase> =>
  fc
    .record({
      ids: fc.uniqueArray(fc.integer({ min: 1, max: 100_000 }), {
        minLength: 1,
        maxLength: maxPeople,
      }),
      amount: amounts,
      splitType: fc.constantFrom(...splitTypes),
    })
    .chain(({ ids, amount, splitType }) => {
      const abs = Math.abs(amount);
      const maxK = Math.min(ids.length, maxPayers, abs);
      return fc
        .record({
          shares: sharesArb(splitType, ids.length, abs),
          payerIds: fc
            .shuffledSubarray(ids, { minLength: 1, maxLength: Math.max(1, maxK) })
            .map((payerIds) => payerIds.slice(0, Math.max(1, maxK))),
          cuts: fc.array(fc.integer({ min: 1, max: Math.max(1, abs - 1) }), {
            minLength: 0,
            maxLength: 11,
          }),
        })
        .map(({ shares, payerIds, cuts }) => {
          // Split |amount| into one positive part per payer from distinct cut points.
          const distinct = [...new Set(cuts)].sort((a, b) => a - b).slice(0, payerIds.length - 1);
          const used = payerIds.slice(0, distinct.length + 1);
          const parts = [...distinct, abs].map((cut, i) => cut - (0 === i ? 0 : distinct[i - 1]!));
          const sign = 0 > amount ? -1 : 1;
          return {
            amount,
            splitType,
            participants: ids.map((id, index) => ({
              ...createUser(id),
              splitShare: shares[index],
            })),
            payers: used.map((userId, index) => ({ userId, paid: sign * parts[index]! })),
          };
        });
    });
