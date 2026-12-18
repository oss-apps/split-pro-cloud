/**
 * Labels for the stats screens, shared by the web and the app. Days and months are local calendar
 * dates (see stats.ts), formatted in UTC so they never shift a day.
 */
import { currencyMark } from './compactMoney';
import { formatSpending } from './spending';
import { type StatsPeriod, addDays, compactAxis, periodEnd } from './stats';

const at = (day: string) => new Date(`${day.length === 7 ? `${day}-01` : day}T12:00:00Z`);

const format = (locale: string | undefined, options: Intl.DateTimeFormatOptions, day: string) =>
  new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options }).format(at(day));

/** An amount in one currency: `₹41,727.00`, `US$42.00`, `-€5.00`. */
export const statsMoney = (amount: bigint, currency: string, locale?: string) =>
  `${amount < 0n ? '-' : ''}${currencyMark(currency)}${formatSpending(amount < 0n ? -amount : amount, locale)}`;

/** Axis labels: `₹0`, `₹5k`, `₹2.5k`. */
export const statsAxisMoney = (amount: bigint, currency: string) =>
  `${currencyMark(currency)}${compactAxis(amount)}`;

/** "November 2026", "2026", "14–20 December", "29 Dec – 4 Jan 2027". */
export const statsPeriodLabel = (
  period: StatsPeriod,
  start: string,
  today: string,
  locale?: string,
) => {
  if ('year' === period) return start.slice(0, 4);
  if ('month' === period) return format(locale, { month: 'long', year: 'numeric' }, start);
  const last = addDays(periodEnd('week', start), -1);
  const year = last.slice(0, 4) === today.slice(0, 4) ? {} : ({ year: 'numeric' } as const);
  if (start.slice(0, 7) === last.slice(0, 7)) {
    // Day numbers in the locale's digits, then the month as the locale writes it after a day.
    const from = format(locale, { day: 'numeric' }, start);
    const to = format(locale, { day: 'numeric', month: 'long', ...year }, last);
    return `${from}–${to}`;
  }
  const from = format(locale, { day: 'numeric', month: 'short' }, start);
  const to = format(locale, { day: 'numeric', month: 'short', ...year }, last);
  return `${from} – ${to}`;
};

/** Under a bar: the weekday initial (week), a day number (month: 1, 8, 15, 22, 29), a month initial. */
export const statsBarLabel = (period: StatsPeriod, key: string, locale?: string) => {
  if ('year' === period) return format(locale, { month: 'narrow' }, key);
  if ('week' === period) return format(locale, { weekday: 'narrow' }, key);
  const day = Number(key.slice(8, 10));
  return 1 === day % 7 ? format(locale, { day: 'numeric' }, key) : null;
};

/** The heading of a tapped bar: "Saturday, 14 November" or "November 2026". */
export const statsBucketTitle = (period: StatsPeriod, key: string, locale?: string) =>
  'year' === period
    ? format(locale, { month: 'long', year: 'numeric' }, key)
    : format(locale, { weekday: 'long', day: 'numeric', month: 'long' }, key);

/** "14 November", "November". */
export const statsBucketShort = (period: StatsPeriod, key: string, locale?: string) =>
  'year' === period
    ? format(locale, { month: 'long' }, key)
    : format(locale, { day: 'numeric', month: 'long' }, key);

/** "14 Nov", kept on one line (a non-breaking space), so a wrapped sentence never ends on "Nov". */
export const statsShortDate = (day: string, locale?: string) =>
  format(locale, { day: 'numeric', month: 'short' }, day).replace(/ /g, '\u00a0');

/** "May", "November". */
export const statsMonthName = (month: string, locale?: string) =>
  format(locale, { month: 'long' }, month);

/** "Jan", "Nov". */
export const statsMonthShort = (month: string, locale?: string) =>
  format(locale, { month: 'short' }, month);

/** The range of days behind a bar, for the expense list (end exclusive). */
export const statsBucketRange = (period: StatsPeriod, key: string) =>
  'year' === period
    ? { from: `${key}-01`, to: periodEnd('month', `${key}-01`) }
    : { from: key, to: addDays(key, 1) };

/** Width of `amount` against `max`, as a CSS/Yoga percentage. */
export const statsWidth = (amount: bigint, max: bigint, minimum = 0) => {
  if (0n >= max || 0n >= amount) return `${minimum}%` as const;
  return `${Math.max(minimum, Number((amount * 10000n) / max) / 100)}%` as const;
};

/** Whole percent of a total, rounded half up. */
export const statsPercent = (amount: bigint, total: bigint) =>
  0n >= total ? 0 : Number((amount * 200n + total) / (total * 2n));

/** A bar's short name for a hover card: "Wed 4 Nov", "May 2026". */
export const statsBucketShortTitle = (period: StatsPeriod, key: string, locale?: string) =>
  'year' === period
    ? format(locale, { month: 'long', year: 'numeric' }, key)
    : format(locale, { weekday: 'short', day: 'numeric', month: 'short' }, key);

/** The period in a sentence: "November", "2026", "14–20 December". */
export const statsPeriodName = (
  period: StatsPeriod,
  start: string,
  today: string,
  locale?: string,
) =>
  'month' === period
    ? format(locale, { month: 'long' }, start)
    : statsPeriodLabel(period, start, today, locale);
