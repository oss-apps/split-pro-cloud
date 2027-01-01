import assert from 'node:assert/strict';
import { test } from 'node:test';

import { monthlySummarySender } from '~/server/monthlySummary/sender';

const invalidSenders = [
  ' \t ',
  '\rsummary@updates.splitpro.app',
  'summary@updates.splitpro.app\n',
  'SplitPro\r\n <summary@updates.splitpro.app>',
];

void test('the summary sender must be a nonblank, single-line header', () => {
  const address = 'summary@updates.splitpro.app';
  assert.equal(monthlySummarySender.parse(address), address);
  assert.equal(monthlySummarySender.parse(` SplitPro <${address}> `), `SplitPro <${address}>`);
  for (const from of invalidSenders) {
    assert.equal(monthlySummarySender.safeParse(from).success, false);
  }
});

void test('missing or invalid summary senders never fall back to the sign-in sender', async (t) => {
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

  t.mock.method(console, 'error', () => undefined);
  for (const from of [undefined, ...invalidSenders]) {
    const result = await runMonthlySummaryTick({
      from,
      now: new Date('2027-01-02T10:00:00Z'),
      configured: true,
      secret: 'test-secret',
      appUrl: 'https://splitpro.test',
    });
    assert.equal(result.skipped, 'not-configured');
  }
});
