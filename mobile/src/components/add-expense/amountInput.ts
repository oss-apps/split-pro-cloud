import { type AmountInputOptions, decimalSeparator, ungroupAmountText } from '~/utils/amountInput';

/**
 * The amount field keeps the text exactly as typed or pasted and reads it by the rules shared with
 * the web (`enterAmount` in ~/utils/amountInput). A leading minus makes a refund, on the web too.
 */

const MINUS = /^\s*[-−]/;

export const isRefundText = (text: string) => MINUS.test(text);

/** Flips a refund to an expense and back. The decimal pad on iOS has no minus key. */
export const toggleAmountSign = (text: string) =>
  isRefundText(text) ? text.replace(MINUS, '') : `-${text}`;

/** A key of the amount keypad (iPad): a digit, the decimal point or delete. */
export type AmountKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'delete';

/**
 * The text the amount field gets for a keypad key: what typing that key at the end of the amount
 * would give, a digit or the locale's decimal point added, the last character removed for delete.
 * The keypad can't type thousands separators, so pasted ones go away first.
 */
export const applyAmountKey = (text: string, key: AmountKey, options?: AmountInputOptions) => {
  const plain = ungroupAmountText(text, options);
  if ('delete' === key) {
    return plain.slice(0, -1);
  }
  return `${plain}${'.' === key ? decimalSeparator(options?.locale) : key}`;
};
