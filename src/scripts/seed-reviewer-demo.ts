/**
 * Fills the app review demo account with sample friends, groups and expenses (see
 * reviewerDemo.ts). Run it against production once REVIEWER_LOGIN_EMAIL is chosen:
 *
 *   DATABASE_URL=… REVIEWER_LOGIN_EMAIL=… pnpm reviewer:seed [--reset]
 *
 * It does nothing when the account already has expenses, unless --reset (which deletes them,
 * reverting balances, and adds them afresh). It refuses to run on an account connected to anyone
 * outside the demo, and checks the balances reconcile at the end (exit 1 if not).
 */
process.env.SKIP_ENV_VALIDATION ??= '1';

const email = process.env.REVIEWER_LOGIN_EMAIL;
if (!email) {
  console.error('Set REVIEWER_LOGIN_EMAIL to the demo account email.');
  process.exit(1);
}

const { isReconciledFor, seedReviewerDemo } = await import('./reviewerDemo');
const { db } = await import('~/server/db');

try {
  const result = await seedReviewerDemo(email, { reset: process.argv.includes('--reset') });
  if (result.skipped) {
    console.log(
      `The demo account (user ${result.userId}) already has expenses. Use --reset to add them again.`,
    );
  } else {
    const clean = await isReconciledFor(result.people ?? [result.userId]);
    console.log(
      `Added ${result.created} expenses for user ${result.userId}. Balances reconcile: ${clean}`,
    );
    process.exitCode = clean ? 0 : 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
