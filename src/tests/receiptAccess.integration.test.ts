import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

const databaseUrl = process.env.TEST_DATABASE_URL;

const setup = async () => {
  assert.match(new URL(databaseUrl!).pathname, /test/i);
  Object.assign(process.env, {
    DATABASE_URL: databaseUrl,
    SKIP_ENV_VALIDATION: '1',
    R2_URL: 'https://storage.example.test',
    R2_BUCKET: 'receipts',
    R2_ACCESS_KEY: 'test',
    R2_SECRET_KEY: 'test',
  });
  const [{ db }, { appRouter }, { runReceiptSweepIfDue }] = await Promise.all([
    import('~/server/db'),
    import('~/server/api/root'),
    import('~/server/api/services/receiptSweep'),
  ]);
  return { db, appRouter, runReceiptSweepIfDue };
};

void test(
  'only expense viewers can obtain a receipt, even if someone else knows its key',
  {
    skip: !databaseUrl,
  },
  async () => {
    const { db, appRouter } = await setup();
    const owner = await db.user.create({ data: { name: 'Owner' } });
    const outsider = await db.user.create({ data: { name: 'Outsider' } });
    const caller = ({ id, currency }: typeof owner) =>
      appRouter.createCaller({
        db,
        ip: 'test',
        session: { user: { id, currency }, expires: new Date(Date.now() + 60_000).toISOString() },
      });
    const key = `${owner.id}/${randomUUID()}.IMG_20261215_092311`;
    try {
      const { id: expenseId } = await db.expense.create({
        data: {
          name: 'Lunch',
          category: 'general',
          amount: 100,
          currency: 'USD',
          paidBy: owner.id,
          addedBy: owner.id,
          fileKey: `https://old.example.test/${encodeURIComponent(key)}`,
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
      await db.friendship.create({ data: { userId: outsider.id, friendId: owner.id } });
      await assert.rejects(other.user.getExpenseDetails({ expenseId }), { code: 'NOT_FOUND' });
      const upload = await viewer.user.getUploadUrl({
        fileName: 'test.jpg',
        fileSize: 1,
        fileType: 'image/jpeg',
      });
      await assert.rejects(
        other.user.addOrEditExpense({
          name: 'Copy',
          category: 'general',
          amount: 1,
          currency: 'USD',
          splitType: 'EQUAL',
          paidBy: outsider.id,
          participants: [
            { userId: outsider.id, amount: 0.5 },
            { userId: owner.id, amount: -0.5 },
          ],
          fileKey: upload.key,
        }),
        { code: 'BAD_REQUEST', message: 'Invalid receipt' },
      );
    } finally {
      await db.user.deleteMany({ where: { id: { in: [owner.id, outsider.id] } } });
      await db.$disconnect();
    }
  },
);

void test(
  'the sweep removes orphans older than seven days, and recent files that are too large',
  { skip: !databaseUrl },
  async () => {
    const { db, runReceiptSweepIfDue } = await setup();
    const owner = await db.user.create({ data: { name: 'Owner' } });
    const key = () => `${owner.id}/${randomUUID()}.jpg`;
    const shared = key();
    const encoded = key();
    const orphan = key();
    const recent = key();
    const large = key();
    const largeAttached = key();
    const largeAttachedBefore = key();
    const tooLarge = new Set([large, largeAttached, largeAttachedBefore]);
    const day = 86_400_000;
    const now = new Date();
    const removed: string[] = [];
    const bucket = {
      list: async (token?: string) => ({
        $metadata: {},
        IsTruncated: !token,
        NextContinuationToken: token ? undefined : 'next',
        Contents: (token
          ? [orphan, recent, large, largeAttached, largeAttachedBefore]
          : [shared, encoded]
        ).map((Key) => ({
          Key,
          Size: 5 * 1024 * 1024 + (tooLarge.has(Key) ? 1 : 0),
          LastModified: new Date(
            now.getTime() - ([recent, large, largeAttached].includes(Key) ? 1 : 9) * day,
          ),
        })),
      }),
      remove: async (keys: string[]) => {
        removed.push(...keys);
        return 0;
      },
    };
    const clearClaim = () =>
      db.appMetadata.deleteMany({ where: { key: 'receipt_sweep:receipts' } });
    try {
      await clearClaim();
      const expense = {
        name: 'Lunch',
        category: 'general',
        amount: 100,
        currency: 'USD',
        paidBy: owner.id,
        addedBy: owner.id,
      };
      await db.expense.createMany({
        data: [
          { ...expense, fileKey: shared, deletedAt: now },
          { ...expense, fileKey: `https://old.example.test/${encodeURIComponent(shared)}` },
          { ...expense, fileKey: encodeURIComponent(encoded) },
          { ...expense, fileKey: orphan, deletedAt: now },
          { ...expense, fileKey: largeAttached },
          { ...expense, fileKey: largeAttachedBefore },
        ],
      });
      await runReceiptSweepIfDue(now, bucket);
      await runReceiptSweepIfDue(now, bucket);
      assert.deepEqual(removed, [], 'first run is a preview, including across replicas');
      await runReceiptSweepIfDue(new Date(now.getTime() + day), bucket);
      assert.deepEqual(removed, [orphan, large, largeAttached]);
    } finally {
      await clearClaim();
      await db.user.delete({ where: { id: owner.id } });
      await db.$disconnect();
    }
  },
);

void test(
  'deleting an account detaches only the receipts nobody else can open',
  { skip: !databaseUrl },
  async () => {
    const { db } = await setup();
    const { detachPrivateReceipts } = await import('~/server/storage');
    const [owner, friend, gone] = [
      await db.user.create({ data: { name: 'Owner' } }),
      await db.user.create({ data: { name: 'Friend' } }),
      await db.user.create({ data: { name: 'Gone', deletedAt: new Date() } }),
    ];
    const group = (memberId: number) =>
      db.group.create({
        data: {
          name: 'Trip',
          publicId: randomUUID(),
          userId: owner.id,
          groupUsers: { create: [{ userId: owner.id }, { userId: memberId }] },
        },
      });
    const [shared, abandoned] = [await group(friend.id), await group(gone.id)];
    const key = () => `${owner.id}/${randomUUID()}.jpg`;
    const add = (
      name: string,
      { fileKey = key(), paidBy = owner.id, people = [owner.id], groupId = null as number | null },
    ) =>
      db.expense.create({
        data: {
          name,
          category: 'general',
          amount: 100,
          currency: 'USD',
          paidBy,
          addedBy: owner.id,
          fileKey,
          groupId,
          expenseParticipants: { create: people.map((userId) => ({ userId, amount: 0 })) },
        },
      });
    const users = { in: [owner.id, friend.id, gone.id] };
    try {
      await add('private', {});
      await add('private, old URL', {
        fileKey: `https://old.example.test/${encodeURIComponent(key())}`,
      });
      await add('with a deleted person', { people: [owner.id, gone.id], groupId: abandoned.id });
      await add('kept: friend in it', { people: [owner.id, friend.id] });
      await add('kept: friend paid', { paidBy: friend.id });
      await add('kept: friend in the group', { groupId: shared.id });
      await add("kept: friend's file", { fileKey: `${friend.id}/${randomUUID()}.jpg` });

      await db.$transaction((tx) => detachPrivateReceipts(tx, owner.id));

      const left = await db.expense.findMany({
        where: { addedBy: owner.id, fileKey: { not: null } },
        select: { name: true },
      });
      assert.deepEqual(left.map(({ name }) => name).sort(), [
        'kept: friend in it',
        'kept: friend in the group',
        'kept: friend paid',
        "kept: friend's file",
      ]);
    } finally {
      await db.group.deleteMany({ where: { userId: owner.id } });
      await db.user.deleteMany({ where: { id: users } });
      await db.$disconnect();
    }
  },
);
