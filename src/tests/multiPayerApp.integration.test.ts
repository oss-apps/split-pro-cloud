/**
 * The app's side of "Paid by: multiple people" on the server: the config endpoint turns the option
 * on with the web's MULTI_PAYER_UI_ENABLED (off by default), and requests with the app's headers
 * may save expenses several people paid.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

void test(
  'the app: config flag and headers for several payers',
  { skip: !databaseUrl },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i, 'Refusing to use a non-test database');
    process.env.DATABASE_URL = databaseUrl;
    process.env.SKIP_ENV_VALIDATION = '1';

    const [{ db }, { appRouter }, { parseClientFeatures, CLIENT_FEATURES_HEADER }] =
      await Promise.all([
        import('~/server/db'),
        import('~/server/api/root'),
        import('~/utils/multiPayer'),
      ]);
    // The app's module isn't part of the web's type project, so type what the test uses.
    const headers = (await import('../../mobile/src/lib/requestHeaders')) as {
      getRequestHeaders: (token: string) => Record<string, string | undefined>;
    };

    const suffix = `${Date.now()}-${Math.random()}`;
    const [ana, ben] = await Promise.all(
      ['ana', 'ben'].map((name) =>
        db.user.create({ data: { email: `${name}-${suffix}@example.com`, name } }),
      ),
    );
    const group = await db.group.create({
      data: { name: 'Trip', publicId: `trip-${suffix}`, userId: ana!.id },
    });
    await db.groupUser.createMany({
      data: [ana!, ben!].map((u) => ({ groupId: group.id, userId: u.id })),
    });
    // Exactly what the app sends.
    const app = appRouter.createCaller({
      db,
      ip: 'test',
      clientFeatures: parseClientFeatures(headers.getRequestHeaders('t')[CLIENT_FEATURES_HEADER]),
      session: {
        expires: new Date(Date.now() + 60_000).toISOString(),
        user: { id: ana!.id, name: ana!.name, email: ana!.email, currency: 'USD' },
      },
    } as never);

    const saved = process.env.MULTI_PAYER_UI_ENABLED;
    try {
      delete process.env.MULTI_PAYER_UI_ENABLED;
      assert.equal((await app.user.getAppConfig()).multiPayerEnabled, false);
      process.env.MULTI_PAYER_UI_ENABLED = 'true';
      assert.equal((await app.user.getAppConfig()).multiPayerEnabled, true);
    } finally {
      if (undefined === saved) {
        delete process.env.MULTI_PAYER_UI_ENABLED;
      } else {
        process.env.MULTI_PAYER_UI_ENABLED = saved;
      }
    }

    const expense = (await app.user.addOrEditExpense({
      name: 'Dinner',
      category: 'food',
      amount: 30,
      currency: 'USD',
      splitType: 'EQUAL',
      paidBy: ana!.id,
      participants: [
        { userId: ana!.id, amount: 5 },
        { userId: ben!.id, amount: -5 },
      ],
      payers: [
        { userId: ana!.id, amount: 20 },
        { userId: ben!.id, amount: 10 },
      ],
    })) as { id: string };
    const rows = await db.expenseParticipant.findMany({
      where: { expenseId: expense.id },
      orderBy: { userId: 'asc' },
    });
    assert.deepEqual(
      rows.map((r) => [r.userId, r.amount, r.paid]),
      // Users are created in parallel, so either may have the lower id.
      [
        [ana!.id, 500, 2_000],
        [ben!.id, -500, 1_000],
      ].sort((a, b) => a[0]! - b[0]!),
    );
    await app.user.deleteExpense({ expenseId: expense.id });
  },
);
