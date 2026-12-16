import { CURRENCIES } from '~/lib/currency';
import { toUIString } from './numbers';

// Format the integer part directly: even the gross totals of a long history stay exact.
export const explanationMoney = (amount: bigint, currency: string, signed = false) => {
  const cents = amount < 0n ? -amount : amount;
  const symbol = CURRENCIES.find((unit) => unit.code === currency)?.symbol ?? `${currency} `;
  const sign = !signed || !amount ? '' : amount < 0n ? '−' : '+';
  const fraction = toUIString(Number(cents % 100n)).slice(1);
  return `${sign}${symbol}${(cents / 100n).toLocaleString()}${fraction}`;
};

export type PaidReceipt = { name: string; paying: boolean; currency: string; cents: number };
