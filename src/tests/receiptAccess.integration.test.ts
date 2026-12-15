import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

void test(
  'only expense viewers can obtain a receipt, even if someone else knows its key',
  {
    skip: !databaseUrl,
  },
  async () => {
    assert.match(new URL(databaseUrl!).pathname, /test/i);
    Object.assign(process.env, {
      DATABASE_URL: databaseUrl,
      SKIP_ENV_VALIDATION: '1',
      R2_URL: 'https://storage.example.test',
      R2_BUCKET: 'receipts',
      R2_ACCESS_KEY: 'test',
      R2_SECRET_KEY: 'test',
    });
    const [{ db }, { appRouter }] = await Promise.all([
      import('~/server/db'),
      import('~/server/api/root'),
    ]);
    const owner = await db.user.create({ data: { name: 'Owner' } });
    const outsider = await db.user.create({ data: { name: 'Outsider' } });
    const caller = ({ id, currency }: typeof owner) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        session: { user: { id, currency }, expires: new Date(Date.now() + 60_000).toISOString() },
      });
    const key = `${owner.id}/${randomUUID()}.jpg`;
    try {
      const { id: expenseId } = await db.expense.create({
        data: {
          name: 'Lunch',
          category: 'general',
          amount: 100,
          currency: 'USD',
          paidBy: owner.id,
          addedBy: owner.id,
          fileKey: `https://old.example.test/${key}`,
        },
      });
      const viewer = caller(owner);
      const { storagePublicUrl } = await viewer.user.getAppConfig();
      const { fileKey } = await viewer.user.getExpenseDetails({ expenseId });
      const url = new URL(`${storagePublicUrl}/${fileKey}`);
      assert.equal(url.pathname, `/receipts/${key}`);
      assert.ok(url.searchParams.has('X-Amz-Signature'));
      assert.equal(url.searchParams.get('X-Amz-Expires'), '600');
      const other = caller(outsider);
      await assert.rejects(other.user.getExpenseDetails({ expenseId }), { code: 'NOT_FOUND' });
      await assert.rejects(
        other.user.addOrEditExpense({
          name: 'Copy',
          category: 'general',
          amount: 1,
          currency: 'USD',
          splitType: 'EQUAL',
          paidBy: outsider.id,
          participants: [{ userId: outsider.id, amount: 0 }],
          fileKey: key,
        }),
        { code: 'BAD_REQUEST', message: 'Invalid receipt' },
      );
    } finally {
      await db.user.deleteMany({ where: { id: { in: [owner.id, outsider.id] } } });
      await db.$disconnect();
    }
  },
);
