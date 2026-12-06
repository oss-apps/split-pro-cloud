// Amounts are stored as 32-bit integer cents.
export const MAX_AMOUNT_CENTS = 2_147_483_647;

export const AMOUNT_TOO_LARGE_MESSAGE = `This amount is too large. Amounts and balances can be at most ${(
  MAX_AMOUNT_CENTS / 100
).toLocaleString('en-US', { minimumFractionDigits: 2 })}.`;

export function toFixedNumber(num: number) {
  return num / 100;
}

export function toInteger(num: number) {
  return Math.round(num * 100);
}

export type Rational = { n: bigint; d: bigint };

/** The exact value of a number as written in decimal (its shortest round-trip form). */
export const toRational = (value: number): Rational | null => {
  if (!Number.isFinite(value)) {
    return null;
  }
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) {
    return null;
  }
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  let n = BigInt(`${whole}${fraction}`);
  let d = 10n ** BigInt(fraction.length);
  const e = Number(exponent);
  if (0 < e) {
    n *= 10n ** BigInt(e);
  } else if (0 > e) {
    d *= 10n ** BigInt(-e);
  }
  return { n: '-' === sign ? -n : n, d };
};

/**
 * A sum of percentages or shares in whole hundredths, rounded like `Math.round` (halves up).
 * The sum is exact, of the values as written, so it never depends on their order: in floats,
 * 0.001 + 0.004 + 0.03 and 0.03 + 0.004 + 0.001 round differently. NaN for a non-number.
 */
export function sumHundredths(values: number[]) {
  const exact = values.map(toRational);
  if (exact.some((value) => null === value)) {
    return Number.NaN;
  }
  const total = (exact as Rational[]).reduce(
    (acc, value) => ({ n: acc.n * value.d + value.n * acc.d, d: acc.d * value.d }),
    { n: 0n, d: 1n },
  );
  // round(total * 100) = floor((200n + d) / 2d)
  const twice = 200n * total.n + total.d;
  const d = 2n * total.d;
  const floor = twice / d - (twice % d !== 0n && 0n > twice ? 1n : 0n);
  return Number(floor);
}

/** Whether a value is a whole number of cents as written, e.g. 12.34 but not 12.345. */
export const isWholeCents = (value: number) => {
  const exact = toRational(value);
  return null !== exact && 0n === (100n * exact.n) % exact.d;
};

/** Whether a value is written with at most 2 decimals, e.g. 33.33 but not 33.333. */
export function hasAtMostTwoDecimals(value: number) {
  return isWholeCents(value);
}

/** Whether a major-unit amount (e.g. 12.34) fits the stored integer cents. */
export function isAmountWithinLimit(num: number) {
  const cents = toInteger(num);
  return Number.isFinite(cents) && Math.abs(cents) <= MAX_AMOUNT_CENTS;
}

export function toUIString(num: number) {
  return toFixedNumber(Math.abs(num)).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Like `toUIString`, but keeps the minus sign of negative amounts. */
export function toSignedUIString(num: number) {
  return `${0 > num ? '-' : ''}${toUIString(num)}`;
}
