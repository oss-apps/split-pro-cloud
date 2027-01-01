import assert from 'node:assert/strict';
import { test } from 'node:test';

void test('monthly summaries never fall back to the sign-in sender', async () => {
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.FROM_EMAIL = 'login@auth.splitpro.test';
  delete process.env.MONTHLY_SUMMARY_FROM_EMAIL;
  const { db } = await import('~/server/db');
  const { runMonthlySummaryTick } = await import('~/server/monthlySummary/runner');

  Object.assign(db.appMetadata, {
    findMany: async () => [{ key: 'monthly_summary_enabled', value: 'true' }],
    findUnique: async () => null,
  });
  Object.assign(db, { $queryRaw: async () => assert.fail('Should not acquire a sending lease') });

  const result = await runMonthlySummaryTick({
    now: new Date('2027-01-02T10:00:00Z'),
    configured: true,
    secret: 'test-secret',
    appUrl: 'https://splitpro.test',
  });
  assert.equal(result.skipped, 'not-configured');
});
