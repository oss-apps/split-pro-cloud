/**
 * Settings and limits of the monthly summary email. Pure (no env or db), so the dry-run script
 * can use them without the app's environment.
 */
import { type PrismaClient } from '@prisma/client';

import { MONTHLY_SUMMARY_AUDIENCES, type MonthlySummaryAudience } from './audience';
import { type MonthKey, previousMonthKey } from './month';

/** "true" turns sending on. Missing or anything else: off. */
export const MONTHLY_SUMMARY_ENABLED_KEY = 'monthly_summary_enabled';
/** `signed-up` (default) or `signed-up-and-invited`; see `audience.ts`. */
export const MONTHLY_SUMMARY_AUDIENCE_KEY = 'monthly_summary_audience';
/** Activity cut-off in months (default 6); "0" or "none" for no cut-off. */
export const MONTHLY_SUMMARY_ACTIVE_MONTHS_KEY = 'monthly_summary_active_months';
/** Most emails sent per UTC day (default `DEFAULT_DAILY_LIMIT`). */
export const MONTHLY_SUMMARY_DAILY_LIMIT_KEY = 'monthly_summary_daily_limit';
export const DEFAULT_AUDIENCE: MonthlySummaryAudience = 'signed-up';
export const DEFAULT_ACTIVE_MONTHS = 6;
/**
 * Most emails a day, unless AppMetadata says otherwise. useSend's API (behind its SMTP relay)
 * allows 2 requests a second per team by default and sign-in codes share it, so we send at most
 * one a second. Its cloud Free plan allows only 100 a day: raise or lower this to match the plan.
 */
export const DEFAULT_DAILY_LIMIT = 2000;
/** Emails per tick. A tick takes about 2 minutes at one a second, then waits 5: ~1,000 an hour. */
export const BATCH_SIZE = 120;
export const MIN_SEND_INTERVAL_MS = 1000;
/** Sending runs on days 1 to 7 of the month (UTC), from 09:00 UTC on the 1st. */
export const SEND_WINDOW_DAYS = 7;
export const SEND_START_HOUR_UTC = 9;
/** How often the runner ticks. */
export const TICK_INTERVAL_MS = 5 * 60 * 1000;
/** A certain failure is tried this many times in all, at least this far apart. */
export const MAX_ATTEMPTS = 3;
export const RETRY_AFTER_MS = 30 * 60 * 1000;
/** A tick stops after this many failures in a row (e.g. SMTP down or over its limit). */
export const MAX_CONSECUTIVE_FAILURES = 3;

export type MonthlySummarySettings = {
  enabled: boolean;
  audience: MonthlySummaryAudience;
  activeWithinMonths: number | null;
  dailyLimit: number;
};

type Metadata = { key: string; value: string }[];

/** Parses the AppMetadata settings; anything unexpected falls back to the safe default. */
export const parseMonthlySummarySettings = (rows: Metadata): MonthlySummarySettings => {
  const value = (key: string) => rows.find((row) => row.key === key)?.value.trim();
  const audience = value(MONTHLY_SUMMARY_AUDIENCE_KEY);
  const months = value(MONTHLY_SUMMARY_ACTIVE_MONTHS_KEY);
  const limit = Number(value(MONTHLY_SUMMARY_DAILY_LIMIT_KEY));

  return {
    enabled: 'true' === value(MONTHLY_SUMMARY_ENABLED_KEY),
    audience: MONTHLY_SUMMARY_AUDIENCES.includes(audience as MonthlySummaryAudience)
      ? (audience as MonthlySummaryAudience)
      : DEFAULT_AUDIENCE,
    activeWithinMonths:
      'none' === months || '0' === months
        ? null
        : months && /^\d{1,3}$/.test(months)
          ? Number(months)
          : DEFAULT_ACTIVE_MONTHS,
    dailyLimit: Number.isInteger(limit) && 0 <= limit ? limit : DEFAULT_DAILY_LIMIT,
  };
};

export const readMonthlySummarySettings = async (client: Pick<PrismaClient, 'appMetadata'>) =>
  parseMonthlySummarySettings(
    await client.appMetadata.findMany({
      where: {
        key: {
          in: [
            MONTHLY_SUMMARY_ENABLED_KEY,
            MONTHLY_SUMMARY_AUDIENCE_KEY,
            MONTHLY_SUMMARY_ACTIVE_MONTHS_KEY,
            MONTHLY_SUMMARY_DAILY_LIMIT_KEY,
          ],
        },
      },
    }),
  );

/** The month to send now, or null outside the sending window. */
export const sendingMonth = (now: Date): MonthKey | null => {
  const day = now.getUTCDate();
  if (SEND_WINDOW_DAYS < day || (1 === day && now.getUTCHours() < SEND_START_HOUR_UTC)) {
    return null;
  }
  return previousMonthKey(now);
};

/**
 * Emails the batching can send in a full UTC day: a batch per tick, paced at one a second, with
 * the next tick starting `TICK_INTERVAL_MS` after the last one finished; then the daily cap.
 */
export const sendsPerDay = (dailyLimit: number) => {
  const tickMs = TICK_INTERVAL_MS + BATCH_SIZE * MIN_SEND_INTERVAL_MS;
  const byBatching = Math.floor((24 * 3600 * 1000) / tickMs) * BATCH_SIZE;
  return { byBatching, perDay: Math.min(byBatching, dailyLimit) };
};

/** How many go out on each day of the window for `total` people (day 1 starts at 09:00 UTC). */
export const sendingSchedule = (total: number, dailyLimit: number) => {
  const { perDay } = sendsPerDay(dailyLimit);
  const firstDay = Math.min(perDay, Math.floor((perDay * (24 - SEND_START_HOUR_UTC)) / 24));
  const days: number[] = [];
  let left = total;
  for (let day = 1; day <= SEND_WINDOW_DAYS && 0 < left; day += 1) {
    const today = Math.min(left, 1 === day ? firstDay : perDay);
    days.push(today);
    left -= today;
  }
  return { days, unsent: left };
};
