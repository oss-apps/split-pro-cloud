import { CURRENCIES } from '~/lib/currency';
import { toUIString } from './numbers';

export type Currency = (typeof CURRENCIES)[number];

export const getCurrency = (code: string): Currency | undefined => {
  const upper = code.toUpperCase();
  return CURRENCIES.find((currency) => upper === currency.code);
};

/** Compact display only. Keep the region for ambiguous dollars outside a labelled total. */
export const currencyMark = (currency: string, labelled = false) => {
  const unit = getCurrency(currency);
  if (!unit) return `${currency} `;
  if (labelled && '$' === unit.symbolNative) return '$';
  if (!labelled && 'Br' === unit.symbol) return `${unit.code} `;
  return 'USD' === unit.code ? 'US$' : unit.symbol;
};

export const compactMoney = (cents: number, currency: string, labelled = false) =>
  `${currencyMark(currency, labelled)}${toUIString(cents)}`;
