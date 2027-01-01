/**
 * Sends one real monthly summary email: the one this person would get now, built by the runner's
 * own code from their current data, to the address you give instead of theirs.
 *
 *   DATABASE_URL=… UNSEND_API_KEY=… MONTHLY_SUMMARY_FROM_EMAIL=… NEXTAUTH_SECRET=… NEXTAUTH_URL=… \
 *     pnpm monthly-summary:test-send --user <id> --to <email> [--month YYYY-MM]
 *
 * It reads the database and writes nothing. It ignores the kill switch, the pause and the window.
 * The unsubscribe links are real: using one turns the email off for that person.
 *
 * --month: the month summarised. Default: the one the next run sends, as in the dry run.
 */
import { parseArgs } from 'node:util';

import { monthlySummarySender } from '~/server/monthlySummary/sender';

process.env.SKIP_ENV_VALIDATION ??= '1';

const required = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
};

const main = async () => {
  const { values } = parseArgs({
    options: { user: { type: 'string' }, to: { type: 'string' }, month: { type: 'string' } },
  });
  const { user = '', to = '' } = values;
  if (!/^[1-9]\d*$/.test(user) || !/^[^\s@,]+@[^\s@,]+$/.test(to)) {
    throw new Error('Usage: --user <id> --to <email> [--month YYYY-MM]');
  }
  ['DATABASE_URL', 'UNSEND_API_KEY'].forEach(required);
  const links = {
    appUrl: required('NEXTAUTH_URL'),
    secret: required('NEXTAUTH_SECRET'),
    from: monthlySummarySender.parse(required('MONTHLY_SUMMARY_FROM_EMAIL')),
  };

  const [{ db }, { sendTestSummary }, { sendingMonth }, { isMonthKey, toMonthKey }] =
    await Promise.all([
      import('~/server/db'),
      import('~/server/monthlySummary/runner'),
      import('~/server/monthlySummary/config'),
      import('~/server/monthlySummary/month'),
    ]);
  const now = new Date();
  const month = values.month ?? sendingMonth(now) ?? toMonthKey(now);
  if (!isMonthKey(month)) {
    throw new Error('--month must be YYYY-MM');
  }

  try {
    const result = await sendTestSummary({ userId: Number(user), to, month, ...links });
    if ('sent' !== result.kind) {
      throw new Error(`Not confirmed as sent: ${JSON.stringify(result)}`);
    }
    console.info(`Sent user ${user}'s ${month} summary to ${to}: useSend id ${result.emailIds[0]}`);
  } finally {
    await db.$disconnect();
  }
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
