import { z } from 'zod/v4';

import { CURRENCIES } from '~/lib/currency';
import { MAX_AMOUNT_CENTS } from '~/utils/numbers';

import { ApiError } from './errors';

/**
 * Money in the public API. SplitPro stores every amount as an integer number of hundredths of
 * the currency unit ("minor" in the API), whatever the currency, and the app enters, splits and
 * settles every currency to the hundredth (¥1 split two ways is ¥0.50 each). The API does the
 * same: amounts are decimal strings ("12.50"), never JSON numbers, with at most 2 decimals in
 * every currency, parsed exactly (no float touches money). So any balance it shows can be
 * settled by sending that same amount back.
 */

/** Hundredths per unit: the precision SplitPro stores, for every currency. */
export const MINOR_PER_UNIT = 100;

const CURRENCY_CODES = new Set(CURRENCIES.map((currency) => currency.code));

export const isKnownCurrency = (code: string) => CURRENCY_CODES.has(code);

/** Decimals an amount may be written with, in every currency: SplitPro's stored precision. */
export const MAX_DECIMALS = 2;

export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, { error: 'Use a 3-letter ISO 4217 code in capitals, e.g. "USD" or "EUR"' })
  .refine(isKnownCurrency, { error: 'SplitPro does not support this currency code' })
  .describe('ISO 4217 currency code, e.g. "USD"')
  .meta({ examples: ['USD'] });

const DECIMAL = /^(\d+)(?:\.(\d+))?$/;

/** A positive-or-zero decimal string as described above. */
export const decimalStringSchema = z
  .string()
  // The largest storable amount is 11 characters ("21474836.47"): this only stops huge strings.
  .max(40, { error: 'Too long for an amount: write it like "12.50"' })
  .regex(DECIMAL, {
    error:
      'Write amounts as a decimal string with a dot, e.g. "12.50" (no currency sign, no commas)',
  })
  .meta({ examples: ['12.50'] });

/**
 * Exact hundredths of a decimal string, or an ApiError naming `field`. Rejects more than 2
 * decimals and anything that doesn't fit a stored amount.
 */
export const parseAmount = (
  value: string,
  currency: string,
  field: string,
  { allowZero = false }: { allowZero?: boolean } = {},
): number => {
  const match = DECIMAL.exec(value);
  const fail = (message: string) =>
    new ApiError('invalid_input', `${field}: ${message}`, {
      details: { issues: [{ field, message }] },
    });

  if (!match) {
    throw fail('Write amounts as a decimal string with a dot, e.g. "12.50"');
  }
  const [, whole = '0', fraction = ''] = match;
  if (fraction.length > MAX_DECIMALS) {
    throw fail(
      `SplitPro keeps amounts to the hundredth in every currency (as the app does): send at most ${MAX_DECIMALS} decimals, got "${value}"`,
    );
  }
  // Exact: digits only, at most 2 decimals, so BigInt arithmetic, then a range check.
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0') || '0');
  if (minor > BigInt(MAX_AMOUNT_CENTS)) {
    throw fail(
      `The largest amount SplitPro can store is ${formatMinor(MAX_AMOUNT_CENTS)}, got "${value}"`,
    );
  }
  if (0n === minor && !allowZero) {
    throw fail('Must be more than zero');
  }
  return Number(minor);
};

/** Hundredths as a decimal string with two decimals and a leading minus when negative. */
export const formatMinor = (minor: number) => {
  const sign = 0 > minor ? '-' : '';
  const abs = Math.abs(minor);
  const units = Math.floor(abs / 100);
  const hundredths = abs % 100;
  return `${sign}${units}.${String(hundredths).padStart(2, '0')}`;
};

export type Money = { currency: string; amount: string; minor: number };

export const toMoney = (minor: number, currency: string): Money => ({
  currency,
  amount: formatMinor(minor),
  // -0 would print as 0 but compare oddly in clients
  minor: minor || 0,
});

export const moneySchema = z
  .object({
    currency: z
      .string()
      .describe('ISO 4217 code')
      .meta({ examples: ['USD'] }),
    amount: z
      .string()
      .describe('Decimal string with two decimals, e.g. "12.50" or "-3.00"')
      .meta({ examples: ['12.50'] }),
    minor: z
      .number()
      .int()
      .describe(
        'The same amount in hundredths of the currency unit (SplitPro stores every currency this way): 1250 for 12.50',
      )
      .meta({ examples: [1250] }),
  })
  .describe('An exact amount of money');

/**
 * A percentage or share count as a decimal string with at most 2 decimals, as exact hundredths.
 * `max` is in whole units.
 */
export const parseHundredths = (value: string, field: string, max: number) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  const fail = (message: string) =>
    new ApiError('invalid_input', `${field}: ${message}`, {
      details: { issues: [{ field, message }] },
    });
  if (!match) {
    throw fail(
      `Write it as a decimal string with at most 2 decimals, e.g. "33.33", got "${value}"`,
    );
  }
  const hundredths = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(hundredths) || hundredths > max * 100) {
    throw fail(`Must be at most ${max}, got "${value}"`);
  }
  return hundredths;
};
