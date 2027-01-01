/**
 * Settings of the monthly summary email. Pure (no env or db), so the dry-run script can use them
 * without the app's environment.
 */
import { type PrismaClient } from '@prisma/client';

import { type MonthKey, previousMonthKey } from './month';

/** "true" turns sending on. Missing or anything else: off. */
export const MONTHLY_SUMMARY_ENABLED_KEY = 'monthly_summary_enabled';
/** Activity cut-off in months (default 6); "0" or "none" for no cut-off. */
export const MONTHLY_SUMMARY_ACTIVE_MONTHS_KEY = 'monthly_summary_active_months';
export const DEFAULT_ACTIVE_MONTHS = 6;
/** Sending runs on days 1 to 7 of the month (UTC), from 09:00 UTC on the 1st. */
export const SEND_WINDOW_DAYS = 7;
export const SEND_START_HOUR_UTC = 9;
/** How often the runner ticks. */
export const TICK_INTERVAL_MS = 5 * 60 * 1000;
/** A full 100 summaries can exceed 1 MB in a single useSend request. */
export const MONTHLY_SUMMARY_BATCH_SIZE = 25;
/** A certain failure is tried this many times in all, at least this far apart. */
export const MAX_ATTEMPTS = 3;
export const RETRY_AFTER_MS = 30 * 60 * 1000;

export type MonthlySummarySettings = {
  enabled: boolean;
  activeWithinMonths: number | null;
};

type Metadata = { key: string; value: string }[];

/** Parses the AppMetadata settings; anything unexpected falls back to the safe default. */
export const parseMonthlySummarySettings = (rows: Metadata): MonthlySummarySettings => {
  const value = (key: string) => rows.find((row) => row.key === key)?.value.trim();
  const months = value(MONTHLY_SUMMARY_ACTIVE_MONTHS_KEY);

  return {
    enabled: 'true' === value(MONTHLY_SUMMARY_ENABLED_KEY),
    activeWithinMonths:
      'none' === months || '0' === months
        ? null
        : months && /^\d{1,3}$/.test(months)
          ? Number(months)
          : DEFAULT_ACTIVE_MONTHS,
  };
};

export const readMonthlySummarySettings = async (client: Pick<PrismaClient, 'appMetadata'>) =>
  parseMonthlySummarySettings(
    await client.appMetadata.findMany({
      where: { key: { in: [MONTHLY_SUMMARY_ENABLED_KEY, MONTHLY_SUMMARY_ACTIVE_MONTHS_KEY] } },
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

/** The month whose sending window has closed, or null while it's open or still to come. */
export const closedMonth = (now: Date): MonthKey | null =>
  SEND_WINDOW_DAYS < now.getUTCDate() ? previousMonthKey(now) : null;
