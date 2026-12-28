/**
 * Receipt upload limits, for each person and for everyone together: links from the app (tRPC) and
 * the public API count toward the same limits, also when asked for at the same moment.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { setupPublicApi } from './helpers/publicApi';

Object.assign(process.env, {
  R2_URL: 'https://storage.example.test',
  R2_BUCKET: 'receipts',
  R2_ACCESS_KEY: 'test',
  R2_SECRET_KEY: 'test',
});

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const DAY_LIMIT = /today's receipt upload limit/;
const MONTH_LIMIT = /this month's receipt upload limit/;
const PAUSED = /Receipt uploads are paused for now/;

void test('receipt upload limits', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const api = await setupPublicApi();
  const { db } = api;
  const [{ appRouter }, { RECEIPT_UPLOAD_LIMITS }] = await Promise.all([
    import('~/server/api/root'),
    import('~/server/api/services/receiptUploads'),
  ]);
  const ana = await api.makeUser('Ana');
  const bo = await api.makeUser('Bo');
  const keys = new Map([
    [ana.id, (await api.makeKey(ana.id)).key],
    [bo.id, (await api.makeKey(bo.id)).key],
  ]);

  const inApp = (user: typeof ana) =>
    appRouter
      .createCaller({
        db,
        ip: 'test',
        session: {
          user: { id: user.id, currency: 'USD' },
          expires: new Date(Date.now() + HOUR).toISOString(),
        },
      })
      .user.getUploadUrl({ fileName: 'a.jpg', fileType: 'image/jpeg', fileSize: 1234 });
  const inApi = async (user: typeof ana) => {
    const { status, body, headers } = await api.callRest(keys.get(user.id)!, 'POST', '/receipts', {
      file_name: 'a.jpg',
      content_type: 'image/jpeg',
      size_bytes: 1234,
    });
    return { status, headers, error: (body as { error?: Record<string, unknown> }).error };
  };
  const issued = (userId?: number) => db.receiptUpload.count({ where: { userId } });
  /** `count` links issued `ago` ms ago, by one person or (without `userId`) by many others. */
  const seed = (count: number, ago: number, userId?: number) => db.$executeRaw`
    INSERT INTO "ReceiptUpload" ("userId", "createdAt")
    SELECT COALESCE(${userId ?? null}::int, -i), ${new Date(Date.now() - ago)}
    FROM generate_series(1, ${count}::int) i`;
  const reset = async () => {
    await db.receiptUpload.deleteMany({});
    await db.rateLimit.deleteMany({});
  };
  t.beforeEach(reset);
  t.after(reset);

  assert.deepEqual(RECEIPT_UPLOAD_LIMITS, {
    user: { day: 100, month: 500 },
    global: { day: 2_000, month: 40_000 },
  });

  await t.test('the 101st in 24 hours is refused, in the app and the API alike', async () => {
    await seed(98, 23 * HOUR, ana.id);
    await inApp(ana);
    assert.equal((await inApi(ana)).status, 201);

    await assert.rejects(inApp(ana), { code: 'TOO_MANY_REQUESTS', message: DAY_LIMIT });
    const { status, headers, error } = await inApi(ana);
    assert.equal(status, 429);
    assert.equal(error?.code, 'rate_limited');
    assert.match(String(error?.message), DAY_LIMIT);
    // Room again when the oldest link is 24 hours old
    const wait = Number(error?.retry_after_seconds);
    assert.ok(3500 < wait && 3600 >= wait, `waits ${wait}`);
    assert.equal(headers.get('retry-after'), String(wait));

    assert.equal(await issued(ana.id), 100, 'refusals are not counted');
    await inApp(bo);
  });

  await t.test('older links leave the 24 hours but count for 30 days', async () => {
    await seed(100, DAY + HOUR, ana.id);
    await inApp(ana);
    await seed(399, 29 * DAY, ana.id);
    await assert.rejects(inApp(ana), { code: 'TOO_MANY_REQUESTS', message: MONTH_LIMIT });
    assert.match(String((await inApi(ana)).error?.message), MONTH_LIMIT);

    await reset();
    await seed(500, 30 * DAY + HOUR, ana.id);
    await inApp(ana);
    assert.equal(await issued(ana.id), 1, 'and are removed after that');
  });

  await t.test('links asked for at the same moment stay within the limit', async () => {
    await seed(90, HOUR, ana.id);
    const results = await Promise.allSettled(
      Array.from({ length: 24 }, async (_, i) =>
        i % 2 ? inApp(ana) : assert.equal((await inApi(ana)).status, 201),
      ),
    );
    assert.equal(results.filter(({ status }) => 'fulfilled' === status).length, 10);
    assert.equal(await issued(ana.id), 100);
  });

  await t.test('everyone together: pauses uploads for all, and logs it once', async (t) => {
    const errors = t.mock.method(console, 'error', () => undefined);
    const warnings = t.mock.method(console, 'warn', () => undefined);
    const logged = (mock: typeof errors, text: string) =>
      mock.mock.calls.filter(({ arguments: [first] }) => text === first).length;
    const half = '[receipts] half of the global daily upload limit used';
    const reached = '[receipts] global upload limit reached';

    await seed(998, HOUR);
    await inApp(ana);
    assert.equal(logged(warnings, half), 0);
    await inApp(bo);
    await inApp(ana);
    assert.equal(logged(warnings, half), 1);

    await seed(989, HOUR);
    const results = await Promise.allSettled(
      Array.from({ length: 24 }, (_, i) => inApp(i % 2 ? ana : bo)),
    );
    assert.equal(results.filter(({ status }) => 'fulfilled' === status).length, 10);
    assert.equal(await issued(), 2_000);

    await assert.rejects(inApp(bo), { code: 'TOO_MANY_REQUESTS', message: PAUSED });
    const { status, error } = await inApi(ana);
    assert.equal(status, 429);
    assert.match(String(error?.message), PAUSED);
    assert.ok(0 < Number(error?.retry_after_seconds));
    assert.equal(logged(errors, reached), 1);
    assert.equal(logged(warnings, half), 1);
  });

  await t.test('everyone together over 30 days', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    await seed(39_999, 2 * DAY);
    await inApp(ana);
    await assert.rejects(inApp(bo), { code: 'TOO_MANY_REQUESTS', message: PAUSED });
  });

  await t.test('with both limits reached, says the one that lasts longer', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    await seed(1_900, 2 * HOUR);
    await seed(100, HOUR, ana.id);
    await assert.rejects(inApp(ana), { message: DAY_LIMIT });
    await assert.rejects(inApp(bo), { message: PAUSED });
  });

  await t.test('storage takes only the declared file, except from the native apps', async () => {
    const [{ createTRPCContext }, { generateOpaqueToken }] = await Promise.all([
      import('~/server/api/trpc'),
      import('~/server/mobileAuthTokens'),
    ]);
    const signed = (url: string) => new URL(url).searchParams.get('X-Amz-SignedHeaders');
    const withBearer = async (sessionToken: string) => {
      const expires = new Date(Date.now() + DAY);
      await db.session.create({ data: { sessionToken, userId: ana.id, expires } });
      const ctx = await createTRPCContext({
        req: {
          headers: { authorization: `Bearer ${sessionToken}`, 'user-agent': 'okhttp/4.12.0' },
          socket: {},
        },
        res: {},
      } as unknown as Parameters<typeof createTRPCContext>[0]);
      const { fileUrl } = await appRouter
        .createCaller(ctx)
        .user.getUploadUrl({ fileName: 'a.jpg', fileType: 'image/jpeg', fileSize: 1 });
      return signed(fileUrl);
    };

    assert.equal(signed((await inApp(ana)).fileUrl), 'content-length;content-type;host');
    // A web session's token sent as the app sends its own (next-auth makes UUIDs)
    assert.equal(await withBearer(randomUUID()), 'content-length;content-type;host');
    // Released Android apps declare another size and type than they send
    assert.equal(await withBearer(generateOpaqueToken()), 'host');
  });
});
