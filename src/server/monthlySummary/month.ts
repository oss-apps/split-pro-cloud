/**
 * Calendar months in UTC for the monthly summary. Pure, so it can be unit tested.
 */

/** A month as `YYYY-MM`, e.g. `2026-12`. */
export type MonthKey = string;

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

export const isMonthKey = (value: string): value is MonthKey => MONTH_KEY.test(value);

export const toMonthKey = (date: Date): MonthKey =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

/** The month before the one `now` is in: the month a summary sent now is about. */
export const previousMonthKey = (now: Date): MonthKey =>
  toMonthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));

/** The first instant of the month and of the month after, in UTC. */
export const monthRange = (month: MonthKey) => {
  const match = MONTH_KEY.exec(month);
  if (!match) {
    throw new Error(`Not a month: ${month}`);
  }
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return { start: new Date(Date.UTC(year, index, 1)), end: new Date(Date.UTC(year, index + 1, 1)) };
};

/** `now` minus whole calendar months, in UTC (the day is clamped to the shorter month). */
export const monthsBefore = (now: Date, months: number) => {
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  target.setUTCHours(
    now.getUTCHours(),
    now.getUTCMinutes(),
    now.getUTCSeconds(),
    now.getUTCMilliseconds(),
  );
  return target;
};

export const monthName = (month: MonthKey) =>
  monthRange(month).start.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });

export const monthNameWithYear = (month: MonthKey) =>
  monthRange(month).start.toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
