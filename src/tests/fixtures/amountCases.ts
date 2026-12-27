/** How typed amounts must read, by hand. The web's and the app's tests both check all of it. */

export const CASE_LOCALES = ['en-US', 'de-DE', 'fr-FR', 'pl-PL', 'en-IN', 'ar-KW'] as const;

type Reading = number | null;
export type AmountCase = {
  text: string;
  currency: string;
  /** One for every locale, or one per locale of `CASE_LOCALES`. Null is refused. */
  expected: Reading | [Reading, Reading, Reading, Reading, Reading, Reading];
};

export const expectedIn = ({ expected }: AmountCase, index: number) =>
  Array.isArray(expected) ? expected[index]! : expected;

/**
 * A comma before one or two digits is the decimal point in every locale: many people type it with
 * their phone or browser set to English (since #41).
 */
export const COMMA_DECIMALS: AmountCase[] = [
  { text: '12,5', currency: 'USD', expected: 12.5 },
  { text: '12,50', currency: 'USD', expected: 12.5 },
  { text: '0,99', currency: 'USD', expected: 0.99 },
  { text: '1234,56', currency: 'USD', expected: 1234.56 },
  { text: '12,50', currency: 'KWD', expected: 12.5 },
  // On the way there
  { text: '12,', currency: 'USD', expected: 12 },
];

/**
 * One separator before exactly three digits. With three decimals it is read only if it is the
 * locale's own decimal point; with two only if the locale groups thousands with it.
 */
export const THREE_DIGITS: AmountCase[] = [
  { text: '1,500', currency: 'USD', expected: [1500, null, null, null, 1500, null] },
  { text: '12.500', currency: 'USD', expected: [null, 12500, null, null, null, null] },
  ...['KWD', 'BHD', 'OMR', 'TND', 'JOD', 'IQD', 'LYD'].flatMap((currency): AmountCase[] => [
    { text: '1,500', currency, expected: [null, 1.5, 1.5, 1.5, null, null] },
    { text: '12.500', currency, expected: [12.5, null, null, null, 12.5, null] },
    { text: '1٫500', currency, expected: [null, null, null, null, null, 1.5] },
    { text: '١٫٥٠٠', currency, expected: [null, null, null, null, null, 1.5] },
  ]),
  // Without decimals there is nothing else it could be
  { text: '1,500', currency: 'JPY', expected: 1500 },
  { text: '12.500', currency: 'JPY', expected: 12500 },
];

/** Clear on their own, so the same in every locale. */
export const FULL_FORMATS: AmountCase[] = [
  { text: '1,234.56', currency: 'USD', expected: 1234.56 },
  { text: '1.234,56', currency: 'USD', expected: 1234.56 },
  { text: '1 234,56', currency: 'USD', expected: 1234.56 },
  { text: '1\u202f234,56', currency: 'USD', expected: 1234.56 },
  { text: '1\u00a0234,56', currency: 'USD', expected: 1234.56 },
  { text: "1'234.56", currency: 'USD', expected: 1234.56 },
  { text: '1,00,000', currency: 'USD', expected: 100000 },
  { text: '١٬٢٣٤٫٥٦', currency: 'USD', expected: 1234.56 },
];

export const AMOUNT_CASES = [...COMMA_DECIMALS, ...THREE_DIGITS, ...FULL_FORMATS];

/** Amounts written in full, every way people group them. Each reads the same in every locale. */
export const FULL_AMOUNTS: [text: string, value: number][] = [
  ['1,234.56', 1234.56],
  ['1.234,56', 1234.56],
  ['1 234,56', 1234.56],
  ['1\u202f234,56', 1234.56],
  ['1\u00a0234,56', 1234.56],
  ["1'234.56", 1234.56],
  ['1’234.56', 1234.56],
  ['1234,56', 1234.56],
  ['1234.56', 1234.56],
  ['1,234,567.89', 1234567.89],
  ['1.234.567,89', 1234567.89],
  ['1 234 567,89', 1234567.89],
  ["1'234'567.89", 1234567.89],
  ['12,34,567.89', 1234567.89],
  ['1,00,000', 100000],
  ['1,000,000', 1000000],
  ['1.000.000', 1000000],
  ['1 000 000', 1000000],
  ['25,000,000', 25000000],
  ['25.000.000', 25000000],
  ['-1.234,56', -1234.56],
  ['1٬234٫56', 1234.56],
  ['١٬٢٣٤٬٥٦٧٫٨٩', 1234567.89],
  ['۱٬۲۳۴٫۵۶', 1234.56],
  ['١٬٥٠٠', 1500],
];
export const TYPED_LOCALES = ['en-US', 'de-DE', 'fr-FR', 'ar-KW', 'ar-IQ', 'en-IN'];
export const TYPED_CURRENCIES = ['KWD', 'TND', 'IQD', 'JPY', 'USD', 'EUR'];
