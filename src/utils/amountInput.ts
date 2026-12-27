import { CURRENCIES } from '~/lib/currency';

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
 * apart. It is read only when one rule applies and not the other: it is what the locale groups
 * thousands with (`1,500` for USD in en-US), or the currency has three decimals (`12.500` for TND in
 * fr-FR). A currency without decimals (JPY) has no decimal point, so there it is thousands.
 *
 * Anything else, e.g. `12.500` for EUR in fr-FR, `1,2345` in en-US or `1.2.3`, is null, never a
 * guess: the magnitude of an amount must not change silently.
 */
export type AmountInputOptions = {
  /** Its decimals and symbols count; without it, an amount with 2 decimals. */
  currency?: string;
  /** Defaults to the browser's or phone's, like the amounts shown. */
  locale?: string;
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

/** The locale's decimal point. `formatToParts` isn't available in every app runtime. */
export const decimalSeparator = (locale?: string) =>
  (1.5).toLocaleString(locale).includes(',') ? ',' : '.';

/** What the locale groups thousands with, whatever digits it writes: `٬` in ar-KW. */
const groupSeparator = (locale?: string) => {
  const [one, ...rest] = (1_111_111).toLocaleString(locale);
  return rest.find((char) => char !== one);
};

/** Removes the sign, and the currency's own code or symbol from either end. */
const stripSignAndCurrency = (text: string, currency?: string) => {
  const unit = CURRENCIES.find(({ code }) => code === currency?.toUpperCase());
  const marks = unit ? [unit.code, unit.symbol, unit.symbolNative] : [];
  let rest = text.trim().toLowerCase();
  let negative = false;
  const takeSign = () => {
    if (!negative && /^[-−]/.test(rest)) {
      negative = true;
      rest = rest.slice(1).trim();
    }
  };

  takeSign();
  const mark = marks
    .map((value) => value.toLowerCase())
    .sort((a, b) => b.length - a.length)
    .find((value) => rest.startsWith(value) || rest.endsWith(value));
  if (mark) {
    rest = (rest.startsWith(mark) ? rest.slice(mark.length) : rest.slice(0, -mark.length)).trim();
    takeSign();
  }
  return { negative, rest };
};

/** Whole thousands (`1,234,567`) or lakhs and crores (`12,34,567`), grouped by spaces here. */
const GROUPED = /^[1-9]\d{0,2}( \d{2,3})* \d{3}$/;

/** Reads an amount by the rules above. Null when it isn't one, or could be a different one. */
export const readAmount = (
  text: string,
  { currency, locale }: AmountInputOptions = {},
): AmountParts | null => {
  const { negative, rest } = stripSignAndCurrency(text, currency);
  // Spaces (also non-breaking ones) and apostrophes (Swiss) only ever group thousands.
  const digits = rest.replace(/[\s'’]/g, ' ');
  if (!/^[\d., ]+$/.test(digits)) {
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

  const separators = digits.match(/[., ]/g) ?? [];
  const kinds = [...new Set(separators)];
  const [first, second] = kinds;
  if (!first) {
    return { negative, whole: digits };
  }
  if (2 < kinds.length) {
    return null;
  }
  if (second) {
    return ' ' === second ? null : withDecimal(second, first);
  }
  if (' ' === first || 1 < separators.length) {
    return withoutDecimal(first);
  }

  // A single comma or point.
  const hasThreeDecimals = !!currency && THREE_DECIMALS.has(currency.toUpperCase());
  const thousands = withoutDecimal(first);
  if (thousands) {
    const isGroup = first === groupSeparator(locale);
    if (hasThreeDecimals) {
      return isGroup ? null : withDecimal(first);
    }
    return isGroup || (currency && 0 === fractionDigits(currency)) ? thousands : null;
  }
  const [whole = '', fraction = ''] = digits.split(first);
  const isDecimal =
    first === decimalSeparator(locale) ||
    fraction.length <= (hasThreeDecimals ? 3 : 2) ||
    /^0*$/.test(whole);
  return isDecimal ? withDecimal(first) : null;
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

/** Whether something was typed that can't be read as an amount (not just a sign yet). */
export const isUnreadableAmount = (text: string, options?: AmountInputOptions) =>
  !/^[-−]?$/.test(text.trim()) && null === readAmount(text, options);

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

/** The same amount without thousands separators, e.g. once its field loses focus. */
export const ungroupAmountText = (text: string, options?: AmountInputOptions) => {
  const parts = readAmount(text, options);
  return parts ? join(parts, parts.whole, options?.locale) : text;
};

/** The same amount with the locale's thousands separators, keeping the decimals as typed. */
export const groupAmountText = (text: string, options?: AmountInputOptions) => {
  const parts = readAmount(text, options);
  const separator = groupSeparator(options?.locale) ?? '';
  // One that isn't read back (`٬`) would be, as a space
  const group = /^[.,\s'’]$/.test(separator) ? separator : '\u00a0';
  return parts
    ? join(parts, parts.whole.replace(/\B(?=(\d{3})+$)/g, group), options?.locale)
    : text;
};
