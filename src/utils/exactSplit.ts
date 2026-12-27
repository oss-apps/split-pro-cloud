import { SplitType } from '@prisma/client';

import {
  MAX_AMOUNT_CENTS,
  type Rational,
  isWholeCents,
  sumHundredths,
  toRational,
} from './numbers';

/**
 * The split calculator: what each person owes of an expense, in whole cents, with exact integer
 * arithmetic (BigInt). No floating point touches money here.
 *
 * Policy (the same on the web, in the app and on the server):
 * 1. Every input is read as the exact decimal it was written as: 33.33 is 3333/100, never the
 *    float nearest to it. Amounts are integer cents.
 * 2. Each person's ideal share of the absolute amount is an exact rational:
 *    - EQUAL: the amount over the number of people in the split;
 *    - PERCENTAGE, SHARE, EXACT: the amount times their value over the sum of all values (for
 *      EXACT values that add up to the amount, that is exactly their value);
 *    - ADJUSTMENT: (amount - all adjustments) / people + their adjustment;
 *    - SETTLEMENT: the amount over the people other than the payer.
 * 3. Everyone's share is rounded to the nearest cent; an exact half cent rounds toward minus
 *    infinity in signed terms (down for an expense, up in size for a refund). This is the
 *    convention the app has always used (`Math.round` on each participant's amount).
 * 4. If the rounded shares don't add up to the amount, the difference is fixed one cent at a
 *    time in ascending user id, only among the people rounded the way that needs undoing: a
 *    missing cent goes to someone rounded down, an extra cent comes off someone rounded up.
 *    There are always enough of them (each rounding moved a share by at most half a cent).
 *    This is the app's established correction (ascending ids), done exactly: the app used to
 *    apply it to anyone with a share, which could move a share past its rounding step or below
 *    zero, and float noise could break exact half-cent ties either way.
 * So a share is always its ideal rounded down or up, never further, and a zero share is exactly
 * zero: nothing crosses zero. The result depends on who is in the split and their values, never
 * on the order they are listed in, nor on who paid.
 */

import { isSettlementBetweenTwo } from './splits';

export { type Rational, toRational } from './numbers';

const add = (a: Rational, b: Rational): Rational => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const sum = (values: Rational[]) => values.reduce(add, { n: 0n, d: 1n });

/** floor(n / d) for d > 0, rounding toward minus infinity also for negative n. */
const floorDiv = (n: bigint, d: bigint) => {
  const q = n / d;
  return n % d !== 0n && n < 0n ? q - 1n : q;
};

export type SplitInput = { id: number; splitShare?: number };

export type OwedResult =
  /** `owed` is in cents, signed like the amount, in the order of the input. */
  | { canSplitScreenClosed: true; owed: number[] }
  /**
   * The split doesn't add up: `owed` is each ideal share rounded on its own, for display. With
   * `tooLarge`, a share is more than can be stored and `owed` is 0 for everyone: it says nothing
   * about what they owe, so nothing may be worked out from it.
   */
  | { canSplitScreenClosed: false; owed: number[]; tooLarge?: true };

/**
 * Ideal shares of `abs` cents, as rationals, and whether the inputs make a complete split
 * (exactly as the split screen decides it, so its save button behaves as before).
 */
const getIdealShares = (
  abs: bigint,
  participants: SplitInput[],
  splitType: SplitType,
  payerId: number | undefined,
): { complete: boolean; ideals: Rational[] } | null => {
  const zero = participants.map(() => ({ n: 0n, d: 1n }));
  const values = participants.map((p) => toRational(p.splitShare ?? 0));
  if (values.some((v) => null === v)) {
    return null;
  }
  const exact = values as Rational[];
  const count = BigInt(participants.length);

  /**
   * Shares in proportion to `weights`, adding up to exactly `abs`. Only used for complete splits,
   * whose weights add up to more than nothing (or for a zero amount, where every share is 0).
   */
  const proportional = (weights: Rational[]) => {
    const total = sum(weights);
    if (0n >= total.n) {
      return zero;
    }
    // abs * w / total = abs * w.n * total.d / (w.d * total.n); every denominator is positive.
    return weights.map((w) => ({ n: abs * w.n * total.d, d: w.d * total.n }));
  };

  switch (splitType) {
    case SplitType.EQUAL: {
      // Someone without a value is in the split; a 0 takes them out.
      const weights = participants.map((p) => ({ n: 0 === p.splitShare ? 0n : 1n, d: 1n }));
      return {
        complete: participants.some((p) => !!p.splitShare),
        ideals: proportional(weights),
      };
    }
    case SplitType.PERCENTAGE: {
      const complete = 10_000 === sumHundredths(participants.map((p) => p.splitShare ?? 0));
      // Incomplete: each percentage of the amount, for display.
      return {
        complete,
        ideals: complete
          ? proportional(exact)
          : exact.map((p) => ({ n: abs * p.n, d: 100n * p.d })),
      };
    }
    case SplitType.SHARE: {
      const total = sum(exact);
      const complete = 0n < total.n;
      return { complete, ideals: complete ? proportional(exact) : zero };
    }
    case SplitType.EXACT: {
      // Money: whole cents only, adding up to the amount exactly.
      const cents = exact.map((v) => ({ n: 100n * v.n, d: v.d }));
      const total = sum(cents);
      const complete =
        participants.every((p) => isWholeCents(p.splitShare ?? 0)) && abs * total.d === total.n;
      return { complete, ideals: cents };
    }
    case SplitType.ADJUSTMENT: {
      const adjustments = exact.map((v) => ({ n: 100n * v.n, d: v.d }));
      const total = sum(adjustments);
      // (abs - total) / count + adjustment
      const rest = { n: abs * total.d - total.n, d: total.d * count };
      return {
        // Money: whole cents only, adding up to at most the amount.
        complete:
          participants.every((p) => isWholeCents(p.splitShare ?? 0)) && abs * total.d >= total.n,
        ideals: adjustments.map((a) => add(rest, a)),
      };
    }
    case SplitType.SETTLEMENT: {
      const weights = participants.map((p) => ({ n: p.id === payerId ? 0n : 1n, d: 1n }));
      // A payment is from the payer to exactly one other person (the server's rule).
      return {
        complete: isSettlementBetweenTwo(
          payerId,
          participants.map((p) => p.id),
        ),
        ideals: proportional(weights),
      };
    }
    default:
      return null;
  }
};

/**
 * Splits `ideals` (which add up to exactly `abs`) into whole cents (steps 3 and 4 above).
 * `refund` decides which way an exact half cent goes: down in size for an expense, up for a
 * refund, i.e. toward minus infinity once the sign is applied.
 */
const allocate = (abs: bigint, ideals: Rational[], ids: number[], refund: boolean) => {
  // Nearest cent: floor(x + 1/2) rounds halves up, ceil(x - 1/2) rounds them down.
  const rounded = ideals.map((r) =>
    refund ? floorDiv(2n * r.n + r.d, 2n * r.d) : -floorDiv(r.d - 2n * r.n, 2n * r.d),
  );
  let missing = abs - rounded.reduce((total, x) => total + x, 0n);
  const byId = ideals.map((_, i) => i).sort((a, b) => ids[a]! - ids[b]!);
  const result = [...rounded];
  for (const i of byId) {
    if (0n === missing) {
      break;
    }
    // How far rounding moved this share: ideal - rounded, over the ideal's denominator.
    const error = ideals[i]!.n - rounded[i]! * ideals[i]!.d;
    if (0n < missing && 0n < error) {
      result[i] = result[i]! + 1n;
      missing -= 1n;
    } else if (0n > missing && 0n > error) {
      result[i] = result[i]! - 1n;
      missing += 1n;
    }
  }
  if (0n !== missing) {
    throw new Error('Split shares do not add up to the amount');
  }
  return result;
};

/** An ideal rounded to the nearest cent on its own (halves away from zero), for display only. */
const roundAlone = (r: Rational) =>
  0n > r.n ? -floorDiv(-2n * r.n + r.d, 2n * r.d) : floorDiv(2n * r.n + r.d, 2n * r.d);

const MAX_CENTS = BigInt(MAX_AMOUNT_CENTS);

/**
 * What each person owes of `amountCents`, in cents with the amount's sign, in input order.
 * `payerId` only matters for a settlement, where the payer owes nothing.
 */
export const computeOwedCents = (
  amountCents: number,
  participants: SplitInput[],
  splitType: SplitType,
  payerId?: number,
): OwedResult => {
  const nothing: OwedResult = {
    canSplitScreenClosed: false,
    owed: participants.map(() => 0),
    tooLarge: true,
  };
  if (!Number.isSafeInteger(amountCents)) {
    return nothing;
  }
  const amount = BigInt(amountCents);
  const sign = 0n > amount ? -1n : 1n;
  const abs = amount * sign;
  const shares = getIdealShares(abs, participants, splitType, payerId);
  if (!shares) {
    return nothing;
  }

  // Beyond int4 nothing can be saved: show nothing rather than a number that can't be stored.
  const signed = (cents: bigint[]) =>
    cents.some((c) => MAX_CENTS < c || -MAX_CENTS > c)
      ? null
      : cents.map((c) => Number(c * sign) || 0);
  if (!shares.complete || 0 === participants.length || MAX_CENTS < abs) {
    const owed = signed(shares.ideals.map(roundAlone));
    return owed ? { canSplitScreenClosed: false, owed } : nothing;
  }

  const owed = signed(
    allocate(
      abs,
      shares.ideals,
      participants.map((p) => p.id),
      0n > amount,
    ),
  );
  return owed ? { canSplitScreenClosed: true, owed } : nothing;
};

/**
 * The absolute amount split by shares, in whole cents that add up to it, also beyond what can be
 * stored. 0 for everyone when nobody has a share.
 */
export const splitByWeights = (amountCents: number, participants: SplitInput[]): number[] => {
  const shares = Number.isSafeInteger(amountCents)
    ? getIdealShares(BigInt(Math.abs(amountCents)), participants, SplitType.SHARE, undefined)
    : null;
  if (!shares?.complete) {
    return participants.map(() => 0);
  }
  return allocate(
    BigInt(Math.abs(amountCents)),
    shares.ideals,
    participants.map((p) => p.id),
    0 > amountCents,
  ).map(Number);
};

/**
 * Whether owed cents are a valid split of `amountCents`: whole cents that add up to the amount,
 * each within int4, and for EQUAL, PERCENTAGE and SHARE each between nothing and the whole
 * amount, with the amount's sign. The server applies this to what it is sent; the calculator's
 * own output always passes.
 */
export const isValidOwed = (amountCents: number, owed: number[], splitType: SplitType) => {
  if (
    !Number.isSafeInteger(amountCents) ||
    MAX_AMOUNT_CENTS < Math.abs(amountCents) ||
    owed.some((o) => !Number.isSafeInteger(o) || MAX_AMOUNT_CENTS < Math.abs(o))
  ) {
    return false;
  }
  if (owed.reduce((total, o) => total + o, 0) !== amountCents) {
    return false;
  }
  const proportional: SplitType[] = [SplitType.EQUAL, SplitType.PERCENTAGE, SplitType.SHARE];
  if (!proportional.includes(splitType)) {
    return true;
  }
  const sign = 0 > amountCents ? -1 : 1;
  return owed.every((o) => 0 <= o * sign && o * sign <= Math.abs(amountCents));
};
