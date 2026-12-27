import { CURRENCIES } from '~/lib/currency';

import { sumHundredths, toFixedNumber } from './numbers';

/**
 * How typed or pasted amounts are read, everywhere: the web form, Quick Split and the app.
 *
 * Amounts are read the way the app shows them (`toLocaleString`), in the locale of the browser or
 * phone. Text that is clear on its own is read as written in any locale:
 * - with two kinds of separator the last one is the decimal point: `1,234.50`, `1.234,50`;
 * - a repeated separator only groups thousands: `1,234,567`, `12,34,567`.
 * A single comma or point followed by one or two digits is always the decimal point, whatever the
 * locale: many people type `12,50` on a phone or browser set to English.
 *
 * A single one followed by exactly three digits (`1,500`, `12.500`) could be either, a thousandfold
 * apart, so the currency and the locale have to agree:
 * - with three decimals (KWD, TND) it is the decimal point if it is the locale's own: `1.500` in
 *   en-US, `1,500` in fr-FR, `1٫500` in ar-KW. Never thousands, and any other separator is refused;
 * - with two decimals it is thousands if the locale groups with it: `1,500` for USD in en-US;
 * - without decimals (JPY) it is thousands.
 *
 * Arabic separators have one meaning each: `٫` is a decimal point, `٬` groups thousands.
 *
 * The currency's own code or symbol may stand before or after the amount. Another currency's is
 * refused: `EUR 100` is not 100 USD.
 *
 * Anything else, e.g. `12.500` for EUR in fr-FR, `1,2345` in en-US or `1.2.3`, is null, never a
 * guess: the magnitude of an amount must not change silently.
 */
export type AmountInputOptions = {
  /** Its decimals and symbols count; without it, an amount with 2 decimals. */
  currency?: string;
  /** Defaults to the browser's or phone's, like the amounts shown. */
  locale?: string;
  /**
   * Set where amounts are stored in the currency's smallest unit as Intl has it (Quick Split).
   * Whole dinars for IQD, so there `1,500` can't be 1.5: that would be stored as 2.
   */
  inMinorUnits?: boolean;
};

export type AmountParts = {
  negative: boolean;
  /** Digits only, without thousands separators. Empty for `.5`. */
  whole: string;
  /** Digits after the decimal point: undefined without one, empty for `12.`. */
  fraction?: string;
};

/** ISO 4217's currencies with three decimals. Browsers say IQD has none, but it is written so. */
const THREE_DECIMALS = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

const fractionDigitsCache = new Map<string, number>();

/** How many decimals a currency has: 2 for USD, 0 for JPY, 3 for KWD. */
export const fractionDigits = (currency: string) => {
  const cached = fractionDigitsCache.get(currency);
  if (undefined !== cached) {
    return cached;
  }
  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  fractionDigitsCache.set(currency, digits);
  return digits;
};

const ARABIC_DECIMAL = '٫';

/** The locale's decimal point. `formatToParts` isn't available in every app runtime. */
export const decimalSeparator = (locale?: string) => {
  const text = (1.5).toLocaleString(locale);
  return [',', ARABIC_DECIMAL].find((separator) => text.includes(separator)) ?? '.';
};

/** Arabic and Persian digits as 0-9. */
export const toLatinDigits = (text: string) =>
  text.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));

/** What the locale groups thousands with, whatever digits it writes: `٬` in ar-KW. */
const groupSeparator = (locale?: string) => {
  const [one, ...rest] = (1_111_111).toLocaleString(locale);
  return rest.find((char) => char !== one);
};

/** Marks for text direction, which come along when copying an amount in Arabic or Hebrew. */
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Ends in a currency sign: `$`, `R$`, `€`, `฿`. */
const ENDS_IN_SIGN = /[$\u00a2-\u00a5\u058f\u060b\u09f2\u09f3\u0e3f\u17db\u20a0-\u20cf\ufdfc]$/;

/** `USD`, a sign like `$`, or an abbreviation like `kr`, which can have a dot of its own. */
type Mark = { text: string; kind: 'code' | 'sign' | 'abbreviation' };
const marksCache = new Map<string, Mark[]>();

/** Signs of a currency that ~/lib/currency has no symbol with. */
const OTHER_SIGNS: Record<string, string> = {
  AMD: '֏',
  AZN: '₼',
  EGP: '£',
  GEL: '₾',
  INR: '₨',
  KZT: '₸',
  LKR: '₨',
  MUR: '₨',
  NPR: '₨',
  SDG: '£',
  TRY: '₺',
};

/**
 * What may stand before or after an amount, longest first: the currency's own code and symbols, and
 * the sign in them (`$` for CA$ and R$, `¥` for CN¥). Without a currency, any code or sign.
 */
const getMarks = (currency = '') => {
  const cached = marksCache.get(currency);
  if (cached) {
    return cached;
  }
  const marks = new Map<string, Mark['kind']>();
  const add = (symbol: string, kind: Mark['kind']) => {
    const text = symbol.replace(DIRECTION_MARKS, '').replace(/\.$/, '').trim().toLowerCase();
    if (text && !marks.has(text)) {
      marks.set(text, kind);
    }
  };
  const own = CURRENCIES.filter(({ code }) => !currency || code === currency.toUpperCase());
  const symbols = own.flatMap(({ code, symbol, symbolNative }) => [
    symbol,
    symbolNative,
    OTHER_SIGNS[code] ?? '',
  ]);
  own.forEach(({ code }) => add(code, 'code'));
  if (currency) {
    symbols
      // Rupees are written `Rs` everywhere, also where the symbols here are `PKRs`, or `₹` and `₨`
      .flatMap((symbol) => (/(rs|₨)$/i.test(symbol) ? [symbol, 'Rs'] : [symbol]))
      .forEach((symbol) => add(symbol, ENDS_IN_SIGN.test(symbol) ? 'sign' : 'abbreviation'));
  }
  symbols
    .flatMap((symbol) => [...symbol])
    .filter((char) => ENDS_IN_SIGN.test(char))
    .forEach((sign) => add(sign, 'sign'));

  const longestFirst = [...marks]
    .map(([text, kind]) => ({ text, kind }))
    .sort((a, b) => b.text.length - a.text.length);
  marksCache.set(currency, longestFirst);
  return longestFirst;
};

/**
 * Removes the sign, and a currency's code or symbol from either end. The dot of an abbreviation
 * goes with it (`kr.500`, `Rs. 500`, `500 kr.`): it is no decimal point. Null when it isn't clear
 * what a separator right after the mark is (`USD.50`, `$.500`); `$.50` is.
 */
const stripSignAndCurrency = (text: string, currency?: string) => {
  let rest = toLatinDigits(text).replace(DIRECTION_MARKS, '').trim().toLowerCase();
  let negative = false;
  const takeSign = () => {
    if (!negative && /^[-−]/.test(rest)) {
      negative = true;
      rest = rest.slice(1).trim();
    }
  };

  takeSign();
  const marks = getMarks(currency);
  const before = marks.find((mark) => rest.startsWith(mark.text));
  if (before) {
    rest = rest.slice(before.text.length);
    if ('abbreviation' === before.kind) {
      rest = rest.replace(/^\./, '');
    }
    if (('sign' === before.kind ? /^[.,٫]\d{3}$/ : /^[.,٫]/).test(rest)) {
      return null;
    }
    rest = rest.trim();
    takeSign();
    return { negative, rest };
  }

  const undotted = rest.replace(/\.$/, '');
  const after = marks.find((mark) => undotted.endsWith(mark.text));
  // `5k` is five thousand, also in kyat
  if (after && 'k' !== after.text) {
    rest = undotted.slice(0, -after.text.length).trim();
  }
  return { negative, rest };
};

/** Whole thousands (`1,234,567`) or lakhs and crores (`12,34,567`), grouped by spaces here. */
const GROUPED = /^[1-9]\d{0,2}( \d{2,3})* \d{3}$/;

/** Reads an amount by the rules above. Null when it isn't one, or could be a different one. */
export const readAmount = (
  text: string,
  { currency, locale, inMinorUnits }: AmountInputOptions = {},
): AmountParts | null => {
  const stripped = stripSignAndCurrency(text, currency);
  if (!stripped) {
    return null;
  }
  const { negative, rest } = stripped;
  // Spaces (also non-breaking ones), apostrophes (Swiss) and `٬` only ever group thousands.
  const digits = rest.replace(/[\s'’٬]/g, ' ');
  if (!/^[\d.,٫ ]+$/.test(digits)) {
    return null;
  }

  const ungroup = (whole: string, separator: string): string | null => {
    const spaced = whole.split(separator).join(' ');
    return GROUPED.test(spaced) ? spaced.replaceAll(' ', '') : null;
  };
  const withDecimal = (decimal: string, group?: string): AmountParts | null => {
    const [whole = '', fraction = '', ...more] = digits.split(decimal);
    if (more.length || !/^\d*$/.test(fraction)) {
      return null;
    }
    const plain = group ? ungroup(whole, group) : whole;
    return null === plain ? null : { negative, whole: plain, fraction };
  };
  const withoutDecimal = (group: string): AmountParts | null => {
    const whole = ungroup(digits, group);
    return null === whole ? null : { negative, whole };
  };

  const separators = digits.match(/[.,٫ ]/g) ?? [];
  const kinds = [...new Set(separators)];
  const [first, second] = kinds;
  if (!first) {
    return { negative, whole: digits };
  }
  if (2 < kinds.length) {
    return null;
  }
  if (ARABIC_DECIMAL === first && 1 < separators.length) {
    return null;
  }
  if (second) {
    return ' ' === second ? null : withDecimal(second, first);
  }
  if (' ' === first || 1 < separators.length) {
    return withoutDecimal(first);
  }

  // A single comma, point or `٫`.
  const [whole = '', fraction = ''] = digits.split(first);
  const isOwnDecimal = first === decimalSeparator(locale);
  const decimals = currency ? fractionDigits(currency) : 2;
  if (3 === fraction.length && currency && THREE_DECIMALS.has(currency.toUpperCase())) {
    const isStorable = !inMinorUnits || 0 !== decimals;
    return isOwnDecimal && isStorable ? withDecimal(first) : null;
  }
  const thousands = withoutDecimal(first);
  if (thousands) {
    const isGroup = first === groupSeparator(locale);
    return isGroup || (0 === decimals && ARABIC_DECIMAL !== first) ? thousands : null;
  }
  return isOwnDecimal || 2 >= fraction.length || /^0*$/.test(whole) ? withDecimal(first) : null;
};

/** The amount in major units, or null when it can't be read. */
export const parseAmountText = (text: string, options?: AmountInputOptions) => {
  const parts = readAmount(text, options);
  if (!parts || ('' === parts.whole && !parts.fraction)) {
    return null;
  }
  const value = Number(`${parts.whole}.${parts.fraction ?? ''}`);
  return parts.negative && 0 !== value ? -value : value;
};

/**
 * What the amount field holds after a change, on the web and in the app, typed or pasted. The text
 * stays exactly as entered: what a separator means depends on what follows, so changing or cutting
 * it halfway would make typing give another amount than pasting. `amount` is what would be saved,
 * and 0 while the text can't be read.
 *
 * Every currency is stored in hundredths, also those with 3 decimals (KWD) or none (JPY), so any
 * further decimal is rounded here, half away from zero: a refund like the expense it takes back.
 * The decimals are rounded as written, since 1.005 * 100 is just below 100.5 in floats.
 */
export const enterAmount = (text: string, options?: AmountInputOptions) => {
  const value = parseAmountText(text, options) ?? 0;
  const size = Math.abs(value);
  // Too many digits for a number is too large to be saved, not an amount
  const amount = Number.isFinite(size) ? toFixedNumber(sumHundredths([size])) : size;
  return { amountStr: text, amount: 0 > value && 0 !== amount ? -amount : amount };
};

/** Whether something was typed that can't be read as an amount (not just a sign yet). */
export const isUnreadableAmount = (text: string, options?: AmountInputOptions) =>
  !/^[-−]?$/.test(text.trim()) && null === parseAmountText(text, options);

/** Exact hundredths of an amount without a sign; null with more than 2 decimals. */
export const parseHundredths = (text: string, options?: AmountInputOptions) => {
  const parts = readAmount(text, options);
  if (!parts || parts.negative || ('' === parts.whole && !parts.fraction)) {
    return null;
  }
  const { whole, fraction = '' } = parts;
  return 2 < fraction.length ? null : BigInt(`${whole}${fraction.padEnd(2, '0')}`);
};

/**
 * A number as the text an input starts with, e.g. 1234.5 as `1234,5` in de-DE. With the locale's
 * decimal point, adding a digit to it can't turn it into thousands.
 */
export const toAmountText = (value: number | string, locale?: string) =>
  String(value).replace('.', decimalSeparator(locale));

const join = ({ negative, fraction }: AmountParts, whole: string, locale?: string) =>
  `${negative ? '-' : ''}${whole}${
    undefined === fraction ? '' : `${decimalSeparator(locale)}${fraction}`
  }`;

/** The amount as it is saved, for its field once it loses focus. Unreadable text stays. */
export const leaveAmountText = (text: string, options?: AmountInputOptions) =>
  2 < (readAmount(text, options)?.fraction?.length ?? 0)
    ? toAmountText(enterAmount(text, options).amount, options?.locale)
    : ungroupAmountText(text, options);

/** The same amount without thousands separators. */
export const ungroupAmountText = (text: string, options?: AmountInputOptions) => {
  const parts = readAmount(text, options);
  return parts ? join(parts, parts.whole, options?.locale) : text;
};

/** The same amount with the locale's thousands separators, keeping the decimals as typed. */
export const groupAmountText = (text: string, options?: AmountInputOptions) => {
  const parts = readAmount(text, options);
  const group = groupSeparator(options?.locale) ?? '\u00a0';
  return parts
    ? join(parts, parts.whole.replace(/\B(?=(\d{3})+$)/g, group), options?.locale)
    : text;
};
