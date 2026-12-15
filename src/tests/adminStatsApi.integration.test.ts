/**
 * The admin stats' API numbers count real people's keys, connected apps and expenses, split by how
 * they were added, and leave out our own accounts (reviewer demo logins and `@example.com`).
 * Measured as the change around this test's own rows, since the test database is shared.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { setupPublicApi } from './helpers/publicApi';

void test(
  'admin stats: only real signups count as new users',
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    const { db, suffix } = await setupPublicApi();
    const { getAdminStats } = await import('~/server/api/services/adminStats');
    const now = new Date();
    const reviewer = `reviewer-${suffix}@splitpro.test`;
    const today = async () =>
      (await getAdminStats(db, { days: 1, now, internalEmails: [reviewer.toUpperCase()] }))
        .daily[0]!;
    const before = await today();
    await db.user.createMany({
      data: [
        { createdAt: now, email: `invited-${suffix}@splitpro.test` },
        { createdAt: now, email: `real-${suffix}@splitpro.test`, emailVerified: now },
        { createdAt: now, email: `seed-${suffix}@EXAMPLE.com`, emailVerified: now },
        { createdAt: now, email: reviewer, emailVerified: now },
      ],
    });
    await db.user.create({
      data: {
        createdAt: now,
        accounts: { create: { type: 'oauth', provider: 'apple', providerAccountId: suffix } },
      },
    });
    const after = await today();
    assert.equal(after.newUsers - before.newUsers, 2);
    assert.equal(after.newInvitedUsers - before.newInvitedUsers, 1);
  },
);

void test('admin stats: API usage', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const api = await setupPublicApi();
  const { db, suffix } = api;
  const { getAdminStats } = await import('~/server/api/services/adminStats');
  const reviewerEmail = `Reviewer-${suffix}@splitpro.test`;
  const stats = async () =>
    (await getAdminStats(db, { days: 7, internalEmails: [reviewerEmail] })).api;

  const before = await stats();

  const makeUser = (email: string) => db.user.create({ data: { name: email, email } });
  const real = await makeUser(`real-${suffix}@splitpro.test`);
  const reviewer = await makeUser(reviewerEmail.toLowerCase());
  const demo = await api.makeUser('Demo');
  const now = new Date();
  const appName = `Claude ${suffix}`;

  await Promise.all(
    [real, reviewer, demo].map(async (user) => {
      await db.apiKey.create({
        data: {
          userId: user.id,
          name: 'k',
          prefix: 'sp_x',
          tokenHash: `${user.id}-${suffix}`,
          scope: 'WRITE',
          lastUsedAt: now,
        },
      });
      await db.oAuthGrant.create({
        data: {
          userId: user.id,
          clientId: `client-${suffix}`,
          clientName: appName,
          scope: 'splitpro.read splitpro.write',
          resource: 'https://splitpro.test/mcp',
          refreshExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
          lastUsedAt: now,
        },
      });
      const expense = (source: string, sourceName: string | null) => ({
        name: 'x',
        paidBy: user.id,
        addedBy: user.id,
        category: 'general',
        amount: 100,
        currency: 'USD',
        splitType: 'EQUAL' as const,
        source,
        sourceName,
      });
      await db.expense.createMany({
        data: [expense('api', null), expense('oauth', appName), expense('oauth', appName)],
      });
    }),
  );

  const after = await stats();

  assert.equal(after.keys.active - before.keys.active, 1);
  assert.equal(after.keys.usedLast7Days - before.keys.usedLast7Days, 1);
  assert.equal(after.apps.active - before.apps.active, 1);
  assert.deepEqual(
    after.apps.byApp.find((app) => appName === app.name),
    { name: appName, active: 1, users: 1, usersLast7Days: 1, usersLast30Days: 1 },
  );
  assert.equal(after.users.last7Days - before.users.last7Days, 1);
  assert.equal(after.expenses.last7Days.total - before.expenses.last7Days.total, 3);
  assert.equal(after.expenses.last7Days.apiKey - before.expenses.last7Days.apiKey, 1);
  assert.equal(after.expenses.last7Days.apps[appName], 2);
  assert.equal(after.expenses.daily.at(-1)!.apps[appName], 2);
});
