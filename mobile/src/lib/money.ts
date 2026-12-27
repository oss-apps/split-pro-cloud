/**
 * Money on the server is an integer number of cents (the currency's minor unit), typed `number`.
 * Never do float math on amounts: keep cents end to end and use these helpers, which wrap the web's
 * ../src/utils/numbers.ts so both apps format and parse the same way.
 */
import { parseHundredths } from '~/utils/amountInput';
import { compactMoney } from '~/utils/compactMoney';
import { MAX_AMOUNT_CENTS, toSignedUIString, toUIString } from '~/utils/numbers';

export { type Currency, compactMoney, currencyMark, getCurrency } from '~/utils/compactMoney';

/** `formatMoney(1234, 'usd')` → `USD 12.34`, the web's format. Drops the sign. */
export const formatMoney = (cents: number, currency: string) =>
  `${currency.toUpperCase()} ${toUIString(cents)}`;

/** Like `formatMoney`, but keeps the minus sign of negative amounts. */
export const formatSignedMoney = (cents: number, currency: string) =>
  `${currency.toUpperCase()} ${toSignedUIString(cents)}`;

export const compactSignedMoney = (cents: number, currency: string) =>
  `${0 > cents ? '−' : ''}${compactMoney(cents, currency)}`;

/**
 * Parses what the user typed (e.g. `12.5`, `12,50` or `1,234.50`) into cents, by the rules shared
 * with the web. Returns `null` for anything that isn't a positive amount the server can store.
 */
export const parseMoneyInput = (text: string, currency?: string): number | null => {
  const cents = parseHundredths(text, { currency });
  return null === cents || 0n >= cents || BigInt(MAX_AMOUNT_CENTS) < cents ? null : Number(cents);
};
