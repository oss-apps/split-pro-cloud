/**
 * Profile photos: people set and remove their own with their own upload, everyone who knows them
 * sees it, and storage keys stay on the server.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { startFakeStorage } from './helpers/fakeStorage';
import { setupPublicApi } from './helpers/publicApi';

const DAY = 24 * 60 * 60_000;
const GOOGLE = 'https://lh3.googleusercontent.com/a/ana';
const REFUSED = { code: 'BAD_REQUEST', message: /Couldn't upload this photo/ };
const FILE = { type: 'image/jpeg', size: 1234 } as const;

void test('profile photos', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  process.env.NEXTAUTH_SECRET ??= 'profile-image-test-secret';
  const storage = await startFakeStorage();
  t.after(storage.stop);
  const api = await setupPublicApi();
  const { db } = api;
  const [{ appRouter }, { authAdapter }, images, deletion, { env }] = await Promise.all([
    import('~/server/api/root'),
    import('~/server/auth'),
    import('~/server/api/services/images'),
    import('~/server/api/services/accountDeletion'),
    import('~/env'),
  ]);
  const ana = await api.makeUser('Ana');
  const bo = await api.makeUser('Bo');
  await db.user.update({ where: { id: ana.id }, data: { image: GOOGLE } });

  const as = (user: typeof ana) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      session: {
        user: { id: user.id, currency: 'USD' },
        expires: new Date(Date.now() + DAY).toISOString(),
      },
    });
  const { id: groupId } = await as(ana).group.create({ name: 'Lisbon' });
  await db.groupUser.create({ data: { groupId, userId: bo.id } });

  const upload = async (user: typeof ana) => {
    const { key, url } = await as(user).user.getImageUploadUrl(FILE);
    await storage.put(url, FILE.size, FILE.type);
    return key;
  };
  /** Uploads a photo and shows it. Returns the key it is kept under. */
  const setPhoto = async (user: typeof ana) => {
    await as(user).user.setImage({ key: await upload(user) });
    const [row] = await db.$queryRaw<{ photo: string }[]>`
      SELECT photo FROM "User" WHERE id = ${user.id}`;
    return row!.photo;
  };
  const pathOf = (url?: string | null) => url && new URL(url).pathname;
  /** Ana as Bo sees her in their group. */
  const seenByBo = async () => {
    const group = await as(bo).group.getGroupDetails({ groupId });
    return group!.groupUsers.find(({ userId }) => ana.id === userId)!.user;
  };

  const reset = async () => {
    await db.receiptUpload.deleteMany({});
    await db.rateLimit.deleteMany({});
  };
  t.beforeEach(reset);
  t.after(reset);

  await t.test('shown instead of the provider picture, which comes back when removed', async () => {
    const first = await setPhoto(ana);
    const seen = await seenByBo();
    assert.equal(pathOf(seen.image), `/receipts/${first}`);
    assert.match(seen.image!, /X-Amz-Signature=/);
    assert.equal(seen.photo, null, 'the key stays on the server');

    const me = await as(ana).user.me();
    assert.deepEqual([me.hasPhoto, me.providerImage], [true, GOOGLE]);
    const selected = await db.user.findUniqueOrThrow({
      where: { id: ana.id },
      select: { image: true },
    });
    assert.deepEqual(Object.entries(selected), [['image', seen.image]]);
    // Where web and app sessions get it
    const session = await authAdapter.getUser!(ana.id as unknown as string);
    assert.equal(session!.image, seen.image);

    const second = await setPhoto(ana);
    assert.deepEqual([storage.files.has(first), storage.files.has(second)], [false, true]);

    await as(ana).user.setImage({ key: null });
    assert.equal(storage.files.has(second), false);
    assert.equal((await seenByBo()).image, GOOGLE);
    assert.equal((await as(ana).user.me()).hasPhoto, false);
  });

  await t.test('people who no longer know you see your previous picture', async () => {
    const [dee, eve] = [await api.makeUser('Dee'), await api.makeUser('Eve')];
    const { id: tripId } = await as(ana).group.create({ name: 'Trip' });
    await db.groupUser.createMany({
      data: [bo, dee, eve].map(({ id: userId }) => ({ groupId: tripId, userId })),
    });
    const keys = [await setPhoto(ana), await setPhoto(dee)];
    const split = {
      paidBy: ana.id,
      category: 'food',
      amount: 9,
      splitType: 'EQUAL',
      currency: 'USD',
    } as const;
    const { id: expenseId } = await as(ana).group.addOrEditExpense({
      ...split,
      groupId: tripId,
      name: 'Dinner',
      participants: [
        { userId: ana.id, amount: 6 },
        { userId: bo.id, amount: -3 },
        { userId: dee.id, amount: -3 },
      ],
    });
    const { id: personalId } = await as(ana).user.addOrEditExpense({
      ...split,
      name: 'Taxi',
      participants: [
        { userId: ana.id, amount: 4 },
        { userId: bo.id, amount: -4 },
      ],
    });

    await as(dee).user.addExpenseNote({ expenseId, note: 'Mine' });

    const range = { period: 'month', timeZone: 'UTC' } as const;
    /** The pictures of Ana, then Dee, everywhere an expense brings them to someone. */
    const seenBy = async (user: typeof ana) => {
      const caller = as(user).user;
      const detail = await caller.getExpenseDetails({ expenseId });
      const personal = await caller.getExpenseDetails({ expenseId: personalId });
      const rows = await caller.getAllExpenses();
      const { circles } = await caller.getStats(range);
      const ofDee = detail.expenseParticipants.find(({ userId }) => dee.id === userId)!.user;
      const answers = JSON.stringify([detail, personal, rows, circles], (_, value: unknown) =>
        'bigint' === typeof value ? String(value) : value,
      );
      return {
        ana: [
          detail.paidByUser,
          detail.addedByUser,
          personal.paidByUser,
          rows.find((row) => expenseId === row.expenseId)!.expense.paidByUser,
          circles.find(({ key }) => `friend:${ana.id}` === key)!.friend!,
        ].map(({ image }) => image),
        dee: ofDee.image,
        hasLink: keys.map((key) => answers.includes(key)),
      };
    };
    const before = await seenBy(bo);
    assert.deepEqual(before.ana.map(pathOf), Array(5).fill(`/receipts/${keys[0]}`));
    assert.equal(pathOf(before.dee), `/receipts/${keys[1]}`);

    // Out of the group, Bo still has a balance with Ana, but nothing with Dee
    await db.groupBalance.updateMany({ where: { groupId: tripId }, data: { amount: 0 } });
    await as(bo).group.leaveGroup({ groupId: tripId });
    await db.groupUser.deleteMany({ where: { groupId, userId: bo.id } });
    const left = await seenBy(bo);
    assert.deepEqual([left.dee, left.hasLink], [null, [true, false]]);
    assert.deepEqual(left.ana, before.ana);

    await db.balance.updateMany({ where: { userId: bo.id }, data: { amount: 0 } });
    await db.balance.updateMany({ where: { friendId: bo.id }, data: { amount: 0 } });
    await as(bo).user.deleteFriend({ friendId: ana.id });
    assert.deepEqual(await seenBy(bo), {
      ana: Array(5).fill(GOOGLE),
      dee: null,
      hasLink: [false, false],
    });

    // The other way around: Bo's photo, for the people still in the group
    await setPhoto(bo);
    await db.expense.update({ where: { id: expenseId }, data: { paidBy: bo.id } });
    const inGroup = as(eve).group;
    const seen = [
      (await inGroup.getExpenseDetails({ groupId: tripId, expenseId })).paidByUser,
      (await inGroup.getExpenses({ groupId: tripId }))[0]!.paidByUser,
      (await inGroup.getStats({ groupId: tripId, ...range })).members.find(
        ({ user }) => bo.id === user.id,
      )!.user,
      (await inGroup.getStats({ groupId: tripId, ...range, period: 'all' })).members.find(
        ({ user }) => bo.id === user.id,
      )!.user,
    ];
    assert.deepEqual(
      seen.map(({ id, image }) => [id, image]),
      Array(4).fill([bo.id, null]),
    );
    await as(bo).user.setImage({ key: null });
    await db.groupUser.create({ data: { groupId, userId: bo.id } });
    await as(ana).user.setImage({ key: null });
  });

  await t.test('takes only your own finished profile photo', async () => {
    const set = (user: typeof ana, key: string) => as(user).user.setImage({ key });
    const key = await upload(ana);
    await assert.rejects(set(bo, key), REFUSED);
    await assert.rejects(as(ana).group.setImage({ groupId, key }), REFUSED);

    const group = await as(ana).group.getImageUploadUrl({ groupId, ...FILE });
    await storage.put(group.url, FILE.size, FILE.type);
    await assert.rejects(set(ana, group.key), REFUSED);

    const missing = await as(ana).user.getImageUploadUrl(FILE);
    await assert.rejects(set(ana, missing.key), REFUSED);
    await assert.rejects(set(ana, GOOGLE), REFUSED);
    await assert.rejects(set(ana, ''), { code: 'BAD_REQUEST' });
    assert.equal((await seenByBo()).image, GOOGLE);
  });

  await t.test('one upload link gives one photo', async () => {
    const { key, url } = await as(ana).user.getImageUploadUrl(FILE);
    await storage.put(url, FILE.size, FILE.type);
    await as(ana).user.setImage({ key });
    const { image } = await seenByBo();
    const files = storage.files.size;

    await storage.put(url, FILE.size, FILE.type);
    await assert.rejects(as(ana).user.setImage({ key }), REFUSED);
    // An empty key must not remove it either
    await assert.rejects(as(ana).user.setImage({ key: '' }), { code: 'BAD_REQUEST' });
    assert.equal((await seenByBo()).image, image);
    assert.equal(storage.files.size, files + 1, 'only the upload itself, for the sweep');
    await as(ana).user.setImage({ key: null });
  });

  await t.test('profile and group photos share the limits', async () => {
    const createdAt = new Date();
    await db.receiptUpload.createMany({
      data: Array.from({ length: images.IMAGE_UPLOAD_LIMITS.user.day - 1 }, () => ({
        kind: 'image',
        userId: ana.id,
        createdAt,
      })),
    });
    await as(ana).group.getImageUploadUrl({ groupId, ...FILE });
    await assert.rejects(as(ana).user.getImageUploadUrl(FILE), { code: 'TOO_MANY_REQUESTS' });
    await as(bo).user.getImageUploadUrl(FILE);
  });

  await t.test('the sweep keeps photos in use', async () => {
    const key = await setPhoto(ana);
    assert.ok(images.isImageKey(key));
    assert.ok((await images.findImageKeys(db)).has(key));
  });

  await t.test('deleting the account deletes the photo', async () => {
    const cy = await api.makeUser('Cy');
    const key = await setPhoto(cy);
    const code = 'ABC234';
    await db.verificationToken.create({
      data: {
        identifier: deletion.deleteCodeIdentifier(cy.id),
        token: deletion.hashDeleteCode(cy.id, code, env.NEXTAUTH_SECRET!),
        expires: new Date(Date.now() + DAY),
      },
    });
    await deletion.deleteAccount(cy.id, { code });
    assert.equal(storage.files.has(key), false);
    assert.equal((await images.findImageKeys(db)).has(key), false);
    // A save that was still on its way can't bring it back
    await assert.rejects(images.setUserPhoto(cy.id, null), { code: 'NOT_FOUND' });
  });
});
