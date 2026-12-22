/**
 * Dry run of the monthly summary email: how many people would get it (signed in, with
 * notifications on or new last month; see src/server/monthlySummary/audience.ts), under each
 * activity cut-off, and how many useSend batch requests that takes. Sends nothing.
 *
 *   DATABASE_URL=… pnpm monthly-summary:dry-run [--month YYYY-MM]
 *
 * Safe on production: one READ ONLY, REPEATABLE READ transaction (it cannot write), one
 * connection, a statement timeout and a 1s lock timeout. Prints counts only, never names or
 * emails. Runs the same audience query as the app.
 *
 * --month: the month summarised. Default: the one the next run sends (last month during days 1
 * to 7, otherwise this month).
 */
import { PrismaClient } from '@prisma/client';

import { getMonthlySummaryAudience } from '~/server/monthlySummary/audience';
import { readMonthlySummarySettings, sendingMonth } from '~/server/monthlySummary/config';
import { isMonthKey, toMonthKey } from '~/server/monthlySummary/month';
import { USESEND_BATCH_LIMIT } from '~/server/usesend';

const CUT_OFFS = [3, 6, 12, null] as const;

const parseArgs = (argv: string[]) => {
  const options = { month: null as string | null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    if ('--month' === arg && value && isMonthKey(value)) {
      options.month = value;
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

    console.info(
      `\nSettings now: sending ${settings.enabled ? 'ON' : 'off'}, activity cut-off ${
        null === settings.activeWithinMonths ? 'none' : `${settings.activeWithinMonths} months`
      }`,
    );
    console.info(
      '\nWould get it: signed in, with notifications on (web push or the app) or new since the month began;\n' +
        'a balance or activity in the month; not deleted or unsubscribed.\n' +
        'The reason columns overlap (someone can have web push and the app). People whose balances are\n' +
        'all settled with nothing new are skipped when sending, so a few fewer go out.',
    );
    console.table(
      rows.map((row) => ({
        'active within':
          null === row.activeWithinMonths ? 'any time' : `${row.activeWithinMonths} months`,
        people: n(row.total),
        'web push': n(row.webPush),
        'app push': n(row.nativePush),
        'new users': n(row.newUser),
        'new, no push': n(row.newOnly),
        'useSend requests': n(Math.ceil(row.total / USESEND_BATCH_LIMIT)),
      })),
    );
    console.info(`Batches of ${USESEND_BATCH_LIMIT}, the most useSend's batch endpoint takes.`);
  } finally {
    await db.$disconnect();
  }
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
