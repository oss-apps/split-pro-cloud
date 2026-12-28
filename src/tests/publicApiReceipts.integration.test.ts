/**
 * Receipts through the public API: create_receipt_upload checks the file and signs an upload to a
 * new key of the caller's own; create_expense and edit_expense attach only the caller's uploads;
 * get_expense gives a signed link to people who can see the expense. A file that is missing, too
 * large or not an image can't be attached, from the API or the app.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { startFakeStorage } from './helpers/fakeStorage';
import { setupPublicApi } from './helpers/publicApi';

type Upload = {
  upload_url: string;
  method: string;
  headers: Record<string, string>;
  expires_in: number;
  receipt_key: string;
};
type Expense = {
  expense: { id: string; name: string; receipt: { url: string; expires_in: number } | null };
};
type Failure = { error: { code: string; message: string } };

const FILE = { file_name: 'dinner.jpg', content_type: 'image/jpeg', size_bytes: 1234 };

void test('receipts', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const storage = await startFakeStorage();
  t.after(storage.stop);
  const api = await setupPublicApi();
  const { db, callRest } = api;
  const ana = await api.makeUser('Ana');
  const bo = await api.makeUser('Bo');
  const outsider = await api.makeUser('Olga');
  await api.befriend(ana.id, bo.id);
  const { key } = await api.makeKey(ana.id);
  const { key: boKey } = await api.makeKey(bo.id);
  const { key: outsiderKey } = await api.makeKey(outsider.id);

  // The 30 writes a minute are not what is tested here
  t.beforeEach(() => db.rateLimit.deleteMany({}));

  const upload = async (
    as = key,
    file: { size: number; type?: string } | null = { size: 1234, type: 'image/jpeg' },
  ) => {
    const response = await callRest(as, 'POST', '/receipts', FILE);
    assert.equal(response.status, 201);
    const issued = response.body as Upload;
    if (file) await storage.put(issued.upload_url, file.size, file.type);
    return issued;
  };
  const dinner = (receiptKey?: string) => ({
    name: 'Dinner',
    amount: '10.00',
    currency: 'USD',
    split: { type: 'equal', participants: [{ user_id: ana.id }, { user_id: bo.id }] },
    ...(receiptKey ? { receipt_key: receiptKey } : {}),
  });
  const create = async (receiptKey?: string) => {
    const response = await callRest(key, 'POST', '/expenses', dinner(receiptKey));
    assert.equal(response.status, 201);
    return (response.body as Expense).expense.id;
  };
  const storedKey = async (id: string) =>
    (await db.expense.findUniqueOrThrow({ where: { id } })).fileKey;

  await t.test('gives a signed link to upload that exact file to a new key', async () => {
    const [first, second] = [await upload(), await upload()];
    assert.match(first.receipt_key, new RegExp(`^${ana.id}/[0-9a-f-]{36}\\.\\d{13}\\.jpg$`));
    assert.notEqual(first.receipt_key, second.receipt_key);
    assert.equal(first.method, 'PUT');
    assert.deepEqual(first.headers, { 'Content-Type': 'image/jpeg' });
    assert.equal(first.expires_in, 600);

    const url = new URL(first.upload_url);
    assert.equal(url.pathname, `/receipts/${first.receipt_key}`);
    assert.equal(url.searchParams.get('X-Amz-Expires'), '600');
    // Storage refuses another type or size
    assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host');
  });

  await t.test('refuses files the app cannot take, and read-only keys', async () => {
    const refuse = async (change: Partial<typeof FILE>, field: string) => {
      const { status, body } = await callRest(key, 'POST', '/receipts', { ...FILE, ...change });
      assert.equal(status, 400);
      assert.match((body as Failure).error.message, new RegExp(field));
    };
    await refuse({ size_bytes: 5 * 1024 * 1024 + 1 }, 'size_bytes');
    await refuse({ size_bytes: 0 }, 'size_bytes');
    await refuse({ content_type: 'application/pdf' }, 'content_type');
    await refuse({ content_type: 'image/svg+xml' }, 'content_type');

    const readOnly = await api.makeKey(ana.id, 'READ');
    const { status, body } = await callRest(readOnly.key, 'POST', '/receipts', FILE);
    assert.equal(status, 403);
    assert.equal((body as Failure).error.code, 'insufficient_scope');
  });

  await t.test('creates an expense with a receipt only its people can open', async () => {
    const { receipt_key } = await upload();
    const id = await create(receipt_key);
    assert.equal(await storedKey(id), receipt_key);

    const seen = await callRest(boKey, 'GET', `/expenses/${id}`);
    const { receipt } = (seen.body as Expense).expense;
    const url = new URL(receipt!.url);
    assert.equal(url.pathname, `/receipts/${receipt_key}`);
    assert.ok(url.searchParams.has('X-Amz-Signature'));
    assert.equal(receipt!.expires_in, 600);

    assert.equal((await callRest(outsiderKey, 'GET', `/expenses/${id}`)).status, 404);

    const without = await callRest(key, 'GET', `/expenses/${await create()}`);
    assert.equal((without.body as Expense).expense.receipt, null);
  });

  await t.test("refuses someone else's, made-up and old keys, saving nothing", async () => {
    const theirs = (await upload(boKey)).receipt_key;
    const own = (await upload()).receipt_key;
    const old = own.replace(/\.\d{13}\./, `.${Date.now() - 7 * 86_400_000}.`);
    const id = await create(own);
    const before = await db.expense.count({ where: { addedBy: ana.id } });

    for (const bad of [theirs, `${ana.id}/receipt.jpg`, old]) {
      for (const [method, path, body] of [
        ['POST', '/expenses', dinner(bad)],
        ['POST', '/expenses/preview', dinner(bad)],
        ['PATCH', `/expenses/${id}`, { receipt_key: bad }],
      ] as const) {
        const { status, body: failure } = await callRest(key, method, path, body);
        assert.equal(status, 400, `${method} ${path} ${bad}`);
        assert.match((failure as Failure).error.message, /^receipt_key: /);
      }
    }
    assert.equal(await db.expense.count({ where: { addedBy: ana.id } }), before);
    assert.equal(await storedKey(id), own);
  });

  await t.test(
    'refuses files that are missing, too large or not images, and deletes them',
    async () => {
      const LIMIT = 5 * 1024 * 1024;
      const { appRouter } = await import('~/server/api/root');
      const app = appRouter.createCaller({
        db,
        ip: 'test',
        session: {
          user: { id: ana.id, currency: 'USD' },
          expires: new Date(Date.now() + 60_000).toISOString(),
        },
      });
      const inApp = (fileKey: string, expenseId?: string) =>
        app.user.addOrEditExpense({
          name: 'Dinner',
          category: 'general',
          amount: 10,
          currency: 'USD',
          splitType: 'EQUAL',
          paidBy: ana.id,
          participants: [
            { userId: ana.id, amount: 5 },
            { userId: bo.id, amount: -5 },
          ],
          fileKey,
          expenseId,
        });
      const id = await create();
      const before = await db.expense.count({ where: { addedBy: ana.id } });

      for (const [file, message] of [
        [null, /didn't finish uploading/],
        [{ size: LIMIT + 1, type: 'image/jpeg' }, /can't be used/],
        [{ size: 10, type: 'text/html' }, /can't be used/],
      ] as const) {
        const bad = async () => (await upload(key, file)).receipt_key;
        const refusedByApi = async (method: string, path: string, body: unknown) => {
          const response = await callRest(key, method, path, body);
          assert.equal(response.status, 400);
          assert.match((response.body as Failure).error.message, message);
        };
        await refusedByApi('POST', '/expenses', dinner(await bad()));
        await refusedByApi('PATCH', `/expenses/${id}`, { receipt_key: await bad() });
        await refusedByApi('PATCH', `/expenses/${id}`, {
          amount: '12.00',
          split: dinner().split,
          receipt_key: await bad(),
        });
        await assert.rejects(inApp(await bad()), { code: 'BAD_REQUEST', message });
        const last = await bad();
        await assert.rejects(inApp(last, id), { code: 'BAD_REQUEST', message });
        assert.equal(storage.files.has(last), false);
      }
      assert.equal(await db.expense.count({ where: { addedBy: ana.id } }), before);
      assert.equal(await storedKey(id), null);

      // At the limit, and photos from phones that don't say what they are
      for (const file of [
        { size: LIMIT, type: 'image/heic' },
        { size: 10, type: 'application/octet-stream' },
        { size: 10 },
      ]) {
        const { receipt_key } = await upload(key, file);
        assert.equal(await storedKey((await inApp(receipt_key)).id), receipt_key);
      }
    },
  );

  await t.test(
    'sending the receipt an expense already has keeps it, whatever the file',
    async () => {
      const { receipt_key } = await upload();
      const id = await create(receipt_key);
      storage.files.set(receipt_key, { size: 6 * 1024 * 1024, type: 'text/html' });

      const { split } = dinner();
      for (const change of [{ name: 'Supper' }, { amount: '12.00', split }]) {
        const body = { ...change, receipt_key };
        assert.equal((await callRest(key, 'PATCH', `/expenses/${id}`, body)).status, 200);
      }
      assert.equal(await storedKey(id), receipt_key);
      assert.ok(storage.files.has(receipt_key));

      // Another expense can't take it
      assert.equal((await callRest(key, 'POST', '/expenses', dinner(receipt_key))).status, 400);
    },
  );

  await t.test('still saves when storage does not answer', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const { receipt_key } = await upload();
    storage.setDown(true);
    const id = await create(receipt_key);
    storage.setDown(false);
    assert.equal(await storedKey(id), receipt_key);
  });

  await t.test('an edit keeps, replaces or removes the receipt', async () => {
    const first = (await upload()).receipt_key;
    const id = await create(first);
    const edit = async (body: Record<string, unknown>, as = key) =>
      assert.equal((await callRest(as, 'PATCH', `/expenses/${id}`, body)).status, 200);
    const newAmount = { amount: '20.00', split: dinner().split };

    await edit({ name: 'Late dinner' });
    assert.equal(await storedKey(id), first);
    await edit(newAmount, boKey);
    assert.equal(await storedKey(id), first, "a friend's edit keeps it too");

    const second = (await upload(boKey)).receipt_key;
    await edit({ receipt_key: second }, boKey);
    assert.equal(await storedKey(id), second);

    const third = (await upload()).receipt_key;
    await edit({ ...newAmount, amount: '30.00', receipt_key: third });
    assert.equal(await storedKey(id), third);

    await edit({ receipt_key: null });
    assert.equal(await storedKey(id), null);

    // Edits at the same moment don't undo each other
    const fourth = (await upload()).receipt_key;
    await Promise.all([edit({ receipt_key: fourth }), edit({ name: 'Supper' }, boKey)]);
    const saved = await db.expense.findUniqueOrThrow({ where: { id } });
    assert.deepEqual([saved.name, saved.fileKey], ['Supper', fourth]);
    await api.assertReconciled([ana.id, bo.id]);
  });

  await t.test('works the same through MCP', async () => {
    const structured = async <T>(name: string, args: Record<string, unknown>) => {
      const { text } = await api.callTool(key, name, args);
      const data = /^data: (.*)$/m.exec(text)?.[1] ?? text;
      return (JSON.parse(data) as { result: { structuredContent: T } }).result.structuredContent;
    };
    const { receipt_key } = await structured<Upload>('create_receipt_upload', FILE);
    storage.files.set(receipt_key, { size: 1234, type: 'image/jpeg' });
    const { expense } = await structured<Expense>('create_expense', dinner(receipt_key));
    assert.equal(await storedKey(expense.id), receipt_key);
    const seen = await structured<Expense>('get_expense', { expense_id: expense.id });
    assert.ok(seen.expense.receipt?.url.includes(receipt_key));
    await structured('edit_expense', { expense_id: expense.id, receipt_key: null });
    assert.equal(await storedKey(expense.id), null);
  });
});
