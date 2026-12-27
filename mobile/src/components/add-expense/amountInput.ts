import {
  type AmountInputOptions,
  decimalSeparator,
  parseAmountText,
  readAmount,
  ungroupAmountText,
} from '~/utils/amountInput';

/**
 * The amount field keeps the text as typed, and the form gets the amount it reads as by the rules
 * shared with the web (~/utils/amountInput). A leading minus makes a refund, which the web allows
 * too.
 */

/** Amounts are stored with 2 decimals, whatever the currency. */
const MAX_DECIMALS = 2;

/**
 * Cleans typed text: digits, separators and an optional leading minus, at most 2 decimals and one
 * decimal point. Separators stay as typed: whether `1,234` is thousands depends on what follows.
 */
export const sanitizeAmountInput = (text: string, options?: AmountInputOptions) => {
  const sign = /^\s*[-−]/.test(text) ? '-' : '';
  const digits = text
    .replace(/[^\d.,\s'’]/g, '')
    // What is left of e.g. "Rs. 500"
    .replace(/^\s*[.,]\s+/, '')
    .trim();
  const parts = readAmount(digits, options);
  if (parts) {
    const extra = (parts.fraction?.length ?? 0) - MAX_DECIMALS;
    return `${sign}${0 < extra ? digits.slice(0, -extra) : digits}`;
  }

  // A second decimal point does nothing.
  const before = digits.slice(0, -1);
  const isSecondPoint =
    digits.endsWith(decimalSeparator(options?.locale)) &&
    undefined !== readAmount(before, options)?.fraction;
  return `${sign}${isSecondPoint ? before : digits}`;
};

/** The amount in major units, 0 while the text isn't an amount (e.g. `-`, `.` or `1,2345`). */
export const parseAmountInput = (text: string, options?: AmountInputOptions) =>
  parseAmountText(text, options) ?? 0;

/** Flips a refund to an expense and back. The decimal pad on iOS has no minus key. */
export const toggleAmountSign = (text: string) =>
  text.startsWith('-') ? text.slice(1) : `-${text}`;

/** A key of the amount keypad (iPad): a digit, the decimal point or delete. */
export type AmountKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'delete';

/**
 * The text the amount field gets for a keypad key: what typing that key at the end of the amount
 * would give, a digit or the locale's decimal point added, the last character removed for delete.
 * It goes through `sanitizeAmountInput` like typed text, so the keypad saves exactly what typing
 * would. The keypad can't type thousands separators, so pasted ones go away first.
 */
export const applyAmountKey = (text: string, key: AmountKey, options?: AmountInputOptions) => {
  const plain = ungroupAmountText(text, options);
  if ('delete' === key) {
    return plain.slice(0, -1);
  }
  return `${plain}${'.' === key ? decimalSeparator(options?.locale) : key}`;
};
