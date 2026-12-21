/**
 * Dry run of the monthly summary email: how many people would get it (signed in, with
 * notifications on or new last month; see src/server/monthlySummary/audience.ts), under each
 * activity cut-off, and how many emails a day the batching would send. Sends nothing.
 *
 *   DATABASE_URL=… pnpm monthly-summary:dry-run [--month YYYY-MM] [--daily-limit 2000]
 *
 * Safe on production: one READ ONLY, REPEATABLE READ transaction (it cannot write), one
 * connection, a statement timeout and a 1s lock timeout. Prints counts only, never names or
 * emails. Runs the same audience query as the app (src/server/monthlySummary/audience.ts).
 *
 * --month: the month summarised. Default: the one the next run sends (last month during days 1
 * to 7, otherwise this month). --daily-limit: the daily cap to plan with. Default: the one set in
 * AppMetadata, or the code's default.
 */
import { PrismaClient } from '@prisma/client';

import { getMonthlySummaryAudience } from '~/server/monthlySummary/audience';
import {
  BATCH_SIZE,
  MIN_SEND_INTERVAL_MS,
  SEND_START_HOUR_UTC,
  SEND_WINDOW_DAYS,
  TICK_INTERVAL_MS,
  readMonthlySummarySettings,
  sendingMonth,
  sendingSchedule,
  sendsPerDay,
} from '~/server/monthlySummary/config';
import { isMonthKey, toMonthKey } from '~/server/monthlySummary/month';

const CUT_OFFS = [3, 6, 12, null] as const;

const parseArgs = (argv: string[]) => {
  const options = { month: null as string | null, dailyLimit: null as number | null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    if ('--month' === arg && value && isMonthKey(value)) {
      options.month = value;
      i += 1;
    } else if ('--daily-limit' === arg && value && /^\d+$/.test(value)) {
      options.dailyLimit = Number(value);
      i += 1;
    } else {
      throw new Error(`Unknown or invalid argument: ${arg}`);
    }
  }
  return options;
};

const getDatabase = () => {
  const raw = process.env.DATABASE_URL;
  if (!raw) {
    throw new Error('DATABASE_URL is not set');
  }
  const url = new URL(raw);
  url.searchParams.set('connection_limit', '1');
  return { url: url.toString(), label: `${url.hostname}:${url.port || '5432'}${url.pathname}` };
};

const n = (value: number) => value.toLocaleString('en-US');

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  const database = getDatabase();
  const db = new PrismaClient({ datasources: { db: { url: database.url } } });
  const now = new Date();
  const month = options.month ?? sendingMonth(now) ?? toMonthKey(now);
  const excludeEmails = [process.env.REVIEW_LOGIN_EMAIL, process.env.REVIEWER_LOGIN_EMAIL].filter(
    (email): email is string => !!email,
  );

  console.info(`Monthly summary dry run on ${database.label} (read only), for ${month}`);

  try {
    const { settings, rows } = await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        await tx.$executeRawUnsafe('SET LOCAL statement_timeout = 120000');
        await tx.$executeRawUnsafe('SET LOCAL lock_timeout = 1000');
        const [state] = await tx.$queryRaw<{ readOnly: string }[]>`
          SELECT current_setting('transaction_read_only') AS "readOnly"`;
        if ('on' !== state?.readOnly) {
          throw new Error('Could not open a read-only transaction');
        }

        const current = await readMonthlySummarySettings(tx);
        const counted = [];
        for (const activeWithinMonths of CUT_OFFS) {
          const members = await getMonthlySummaryAudience(tx, {
            activeWithinMonths,
            month,
            now,
            excludeEmails,
          });
          counted.push({
            activeWithinMonths,
            total: members.length,
            webPush: members.filter((member) => member.webPush).length,
            nativePush: members.filter((member) => member.nativePush).length,
            newUser: members.filter((member) => member.newUser).length,
            newOnly: members.filter(
              (member) => member.newUser && !member.webPush && !member.nativePush,
            ).length,
          });
        }
        return { settings: current, rows: counted };
      },
      { isolationLevel: 'RepeatableRead', timeout: 15 * 60 * 1000, maxWait: 10_000 },
    );

    const dailyLimit = options.dailyLimit ?? settings.dailyLimit;
    const { byBatching, perDay } = sendsPerDay(dailyLimit);

    console.info(
      `\nSettings now: sending ${settings.enabled ? 'ON' : 'off'}, activity cut-off ${
        null === settings.activeWithinMonths ? 'none' : `${settings.activeWithinMonths} months`
      }, daily limit ${n(settings.dailyLimit)}`,
    );
    console.info(
      '\nWould get it: signed in, with notifications on (web push or the app) or new since the month began;\n' +
        'a balance or activity in the month; not deleted, unsubscribed or undeliverable.\n' +
        'The reason columns overlap (someone can have web push and the app).',
    );
    console.table(
      rows.map((row) => {
        const schedule = sendingSchedule(row.total, dailyLimit);
        return {
          'active within':
            null === row.activeWithinMonths ? 'any time' : `${row.activeWithinMonths} months`,
          people: n(row.total),
          'web push': n(row.webPush),
          'app push': n(row.nativePush),
          'new users': n(row.newUser),
          'new, no push': n(row.newOnly),
          'days to send': schedule.days.length,
          'left unsent': n(schedule.unsent),
        };
      }),
    );
    console.info(
      `Batching: ${BATCH_SIZE} per tick at one every ${MIN_SEND_INTERVAL_MS / 1000}s, a tick every ${
        TICK_INTERVAL_MS / 60_000
      } min after the last: ${n(byBatching)} a day at most.`,
    );
    console.info(
      `Daily limit ${n(dailyLimit)}: ${n(perDay)} emails per day (day 1 starts at ${SEND_START_HOUR_UTC}:00 UTC; the window is days 1-${SEND_WINDOW_DAYS}).`,
    );
    const current = rows.find((row) => row.activeWithinMonths === settings.activeWithinMonths);
    if (current) {
      const schedule = sendingSchedule(current.total, dailyLimit);
      console.info(
        `With the current settings: ${schedule.days.map((count, day) => `day ${day + 1}: ${n(count)}`).join(', ') || 'nothing to send'}${
          schedule.unsent ? `; ${n(schedule.unsent)} would not fit in the window` : ''
        }.`,
      );
    }
  } finally {
    await db.$disconnect();
  }
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
