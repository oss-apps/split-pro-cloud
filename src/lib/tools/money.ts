/**
 * Money helpers for the public calculators. Amounts are integers in the currency's minor unit
 * (cents for USD, yen for JPY), so every split adds back up to the exact total.
 */
import { fractionDigits, isUnreadableAmount, readAmount, toAmountText } from '~/utils/amountInput';

export const minorUnitFactor = (currency: string) => 10 ** fractionDigits(currency);

/**
 * Parses user input into minor units by the rules shared with the app (~/utils/amountInput),
 * rounding halves up. Empty, unreadable or negative input is 0.
 */
export const parseAmount = (value: string, currency: string, locale?: string) => {
  const parts = readAmount(value, { currency, locale, inMinorUnits: true });
  if (!parts || parts.negative) {
    return 0;
  }
  const digits = fractionDigits(currency);
  const fraction = (parts.fraction ?? '').padEnd(digits + 1, '0');
  const minor = BigInt(`${parts.whole}${fraction.slice(0, digits)}`);
  return Number(minor + ('5' <= fraction.charAt(digits) ? 1n : 0n));
};

/** Whether `parseAmount` gives 0 because the text can't be read, not because it is empty. */
export const isUnreadableInput = (value: string, currency: string, locale?: string) =>
  isUnreadableAmount(value, { currency, locale, inMinorUnits: true });

export const formatMoney = (minor: number, currency: string) => {
  const factor = minorUnitFactor(currency);
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      minimumFractionDigits: fractionDigits(currency),
    }).format(minor / factor);
  } catch {
    return `${currency} ${(minor / factor).toFixed(2)}`;
  }
};

/**
 * Splits `total` into integer parts proportional to `weights` using the largest remainder method,
 * so the parts always sum to `total`. With no positive weights, it splits equally.
 */
export const allocate = (total: number, weights: readonly number[]) => {
  if (0 === weights.length) {
    return [];
  }
  const positive = weights.map((weight) => (Number.isFinite(weight) && weight > 0 ? weight : 0));
  const sum = positive.reduce((acc, weight) => acc + weight, 0);
  const effective = 0 === sum ? positive.map(() => 1) : positive;
  const effectiveSum = 0 === sum ? effective.length : sum;

  const exact = effective.map((weight) => (total * weight) / effectiveSum);
  const parts = exact.map((value) => Math.floor(value));
  let remainder = total - parts.reduce((acc, part) => acc + part, 0);

  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  for (const { index } of order) {
    if (remainder <= 0) {
      break;
    }
    parts[index] = (parts[index] ?? 0) + 1;
    remainder -= 1;
  }

  return parts;
};

/** Minor units back to a number for an input field, like 12345 → "123.45" ("123,45" in de-DE). */
export const toInputAmount = (minor: number, currency: string, locale?: string) => {
  if (!minor) {
    return '';
  }
  const digits = fractionDigits(currency);
  const fixed = (minor / 10 ** digits).toFixed(digits);
  return toAmountText(digits ? fixed.replace(/\.?0+$/, '') : fixed, locale);
};

export const currencySymbol = (currency: string) => {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
        .formatToParts(0)
        .find((part) => 'currency' === part.type)?.value ?? currency
    );
  } catch {
    return currency;
  }
};
