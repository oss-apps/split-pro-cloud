/**
 * Group photos: any member can add, replace or remove one with their own upload, it is checked in
 * storage first, only members read a link to it, and photos have upload limits of their own.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

import { startFakeStorage } from './helpers/fakeStorage';
import { setupPublicApi } from './helpers/publicApi';

const DAY = 24 * 60 * 60_000;
const REFUSED = { code: 'BAD_REQUEST', message: /Couldn't upload this photo/ };
const FILE = { type: 'image/jpeg', size: 1234 } as const;

void test('group photos', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const storage = await startFakeStorage();
  t.after(storage.stop);
  const api = await setupPublicApi();
  const { db } = api;
  const [{ appRouter }, { IMAGE_UPLOAD_LIMITS }, { runReceiptSweepIfDue }] = await Promise.all([
    import('~/server/api/root'),
    import('~/server/api/services/images'),
    import('~/server/api/services/receiptSweep'),
  ]);
  const ana = await api.makeUser('Ana');
  const bo = await api.makeUser('Bo');
  const outsider = await api.makeUser('Olga');

  const as = (user: typeof ana, isAppSession = false) =>
    appRouter.createCaller({
      db,
      ip: 'test',
      isAppSession,
      session: {
        user: { id: user.id, currency: 'USD' },
        expires: new Date(Date.now() + DAY).toISOString(),
      },
    });
  const makeGroup = async (members = [ana, bo]) => {
    const { id } = await as(members[0]!).group.create({ name: 'Lisbon' });
    await db.groupUser.createMany({
      data: members.slice(1).map(({ id: userId }) => ({ groupId: id, userId })),
    });
    return id;
  };
  const upload = async (user: typeof ana, groupId: number, sent: Partial<typeof FILE> = FILE) => {
    const { key, url } = await as(user).group.getImageUploadUrl({ groupId, ...FILE });
    await storage.put(url, sent.size ?? FILE.size, sent.type);
    return key;
  };
  const storedKey = async (groupId: number) => {
    const [row] = await db.$queryRaw<{ image: string | null }[]>`
      SELECT image FROM "Group" WHERE id = ${groupId}`;
    return row!.image;
  };
  /** Uploads a photo and shows it. Returns the key it is kept under. */
  const setPhoto = async (user: typeof ana, groupId: number) => {
    await as(user).group.setImage({ groupId, key: await upload(user, groupId) });
    return (await storedKey(groupId))!;
  };
  const pathOf = (url: string | null) => url && new URL(url).pathname;

  const reset = async () => {
    await db.receiptUpload.deleteMany({});
    await db.rateLimit.deleteMany({});
  };
  t.beforeEach(reset);
  t.after(reset);

  await t.test('a member adds, replaces and removes it, and old files are deleted', async () => {
    const groupId = await makeGroup();
    const uploaded = await upload(ana, groupId);
    assert.match(uploaded, new RegExp(`^group-images/${ana.id}/[0-9a-f-]{36}\\.\\d{13}\\.jpeg$`));
    const added = await as(ana).group.setImage({ groupId, key: uploaded });
    const first = (await storedKey(groupId))!;
    assert.match(first, new RegExp(`^group-images/${ana.id}/[0-9a-f-]{36}\\.jpeg$`));
    assert.equal(pathOf(added.image), `/receipts/${first}`);
    assert.deepEqual([storage.files.has(uploaded), storage.files.has(first)], [false, true]);

    const second = await setPhoto(bo, groupId);
    assert.ok(second.startsWith(`group-images/${bo.id}/`));
    assert.deepEqual([storage.files.has(first), storage.files.has(second)], [false, true]);

    // Renaming keeps the photo; removing it goes back to the art
    await as(ana).group.rename({ groupId, name: 'Pizza night' });
    assert.equal(await storedKey(groupId), second);
    const removed = await as(ana).group.setImage({ groupId, key: null });
    assert.equal(removed.image, null);
    assert.equal(removed.artKey, 'scenes/pizza');
    assert.equal(storage.files.has(second), false);

    const third = await setPhoto(ana, groupId);
    const preset = await as(bo).group.setPicture({ groupId, artKey: 'scenes/beach' });
    assert.deepEqual([preset.image, preset.artKey], [null, 'scenes/beach']);
    assert.equal(storage.files.has(third), false);
  });

  await t.test('choosing a picture through the API removes the photo too', async () => {
    const groupId = await makeGroup();
    const key = await setPhoto(ana, groupId);
    const { key: apiKey } = await api.makeKey(ana.id);
    const { status } = await api.callRest(apiKey, 'PATCH', `/groups/${groupId}`, {
      art_key: 'scenes/beach',
    });
    assert.equal(status, 200);
    assert.equal(await storedKey(groupId), null);
    assert.equal(storage.files.has(key), false);
  });

  await t.test('only members can change it or read its link', async () => {
    const groupId = await makeGroup();
    await setPhoto(ana, groupId);
    const stranger = as(outsider).group;
    const forbidden = { code: 'FORBIDDEN' };
    await assert.rejects(stranger.getImageUploadUrl({ groupId, ...FILE }), forbidden);
    await assert.rejects(stranger.setImage({ groupId, key: null }), forbidden);
    await assert.rejects(stranger.getGroupDetails({ groupId }), forbidden);

    const { group } = as(bo);
    const links = [
      (await group.getGroupDetails({ groupId }))?.image,
      (await group.getAllGroups()).find((row) => row.groupId === groupId)?.group.image,
      (await group.getAllGroupsWithBalances()).find(({ id }) => id === groupId)?.image,
    ];
    const [link] = links;
    assert.deepEqual(links, [link, link, link], 'the same link everywhere, so it is cached');
    const { searchParams } = new URL(link!);
    assert.ok(searchParams.has('X-Amz-Signature'));
    assert.equal(searchParams.get('X-Amz-Expires'), String(7 * 24 * 60 * 60));
  });

  await t.test('someone who left the group no longer gets a link, only the expenses', async () => {
    const groupId = await makeGroup();
    await setPhoto(ana, groupId);
    const { id: expenseId } = await as(ana).group.addOrEditExpense({
      groupId,
      paidBy: ana.id,
      name: 'Dinner',
      category: 'food',
      amount: 10,
      splitType: 'EQUAL',
      currency: 'USD',
      participants: [
        { userId: ana.id, amount: 5 },
        { userId: bo.id, amount: -5 },
      ],
    });
    /** Every way to the group that works without being in it. */
    const seenBy = async (user: typeof ana) => {
      const caller = as(user).user;
      const detail = await caller.getExpenseDetails({ expenseId });
      const { circles } = await caller.getStats({ period: 'month', timeZone: 'UTC' });
      const circle = circles.find(({ key }) => key === `group:${groupId}`);
      const all = await caller.getStats({ period: 'all', timeZone: 'UTC' });
      assert.equal(
        pathOf(all.circles.find(({ key }) => key === `group:${groupId}`)?.group?.image ?? null),
        pathOf(circle?.group?.image ?? null),
      );
      assert.deepEqual([detail.group?.name, circle?.group?.name], ['Lisbon', 'Lisbon']);
      const answers = [
        detail,
        circles,
        await caller.getAllExpenses(),
        await caller.getExpensesWithFriend({ friendId: ana.id }),
        await caller.getBalanceBreakdownWithFriend({ friendId: ana.id }),
        await caller.getBalances(),
        await as(user).group.getAllGroups(),
        await as(user).group.getAllGroupsWithBalances(),
      ];
      return {
        images: [detail.group?.image, circle?.group?.image].map((url) => pathOf(url ?? null)),
        // Bo's other groups have photos too
        hasAnyLink: JSON.stringify(answers, (_, value: unknown) =>
          'bigint' === typeof value ? String(value) : value,
        ).includes((await storedKey(groupId))!),
      };
    };
    const path = `/receipts/${await storedKey(groupId)}`;
    assert.deepEqual(await seenBy(bo), { images: [path, path], hasAnyLink: true });

    await db.groupBalance.updateMany({ where: { groupId }, data: { amount: 0 } });
    await as(bo).group.leaveGroup({ groupId });
    await assert.rejects(as(bo).group.getGroupDetails({ groupId }), { code: 'FORBIDDEN' });
    await assert.rejects(as(bo).group.getStats({ groupId, period: 'all', timeZone: 'UTC' }), {
      code: 'FORBIDDEN',
    });
    await assert.rejects(as(bo).group.getExpenseDetails({ groupId, expenseId }), {
      code: 'FORBIDDEN',
    });
    assert.deepEqual(await seenBy(bo), { images: [null, null], hasAnyLink: false });

    // Nor to a photo added since
    await setPhoto(ana, groupId);
    assert.deepEqual(await seenBy(bo), { images: [null, null], hasAnyLink: false });
    const [seen] = (await seenBy(ana)).images;
    assert.equal(seen, `/receipts/${await storedKey(groupId)}`);
  });

  await t.test("an upload link can't change the photo a group shows", async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const groupId = await makeGroup();
    const { key, url } = await as(bo).group.getImageUploadUrl({ groupId, ...FILE });
    await storage.put(url, FILE.size, FILE.type);
    await as(bo).group.setImage({ groupId, key });
    const shown = (await storedKey(groupId))!;
    const before = storage.files.get(shown);

    await as(bo).group.leaveGroup({ groupId });
    await storage.put(url, FILE.size, FILE.type);
    assert.equal(storage.files.get(shown), before, 'the link still works, but for another file');
    await assert.rejects(as(bo).group.setImage({ groupId, key }), { code: 'FORBIDDEN' });
    assert.equal(await storedKey(groupId), shown);

    // Replaced between the check and the copy
    const swapped = await as(ana).group.getImageUploadUrl({ groupId, ...FILE });
    await storage.put(swapped.url, FILE.size, FILE.type);
    storage.beforeCopy(() => storage.put(swapped.url, FILE.size, FILE.type));
    await assert.rejects(as(ana).group.setImage({ groupId, key: swapped.key }), REFUSED);
    assert.equal(await storedKey(groupId), shown);
  });

  await t.test('one upload link gives one photo, however often it is used', async () => {
    const [groupId, other, archived] = [await makeGroup(), await makeGroup(), await makeGroup()];
    await as(ana).group.archive({ groupId: archived });
    const saved = () =>
      [...storage.files.keys()].filter((name) => /^group-images\/\d+\/[^.]+\.jpeg$/.test(name));
    const before = saved().length;

    const { key, url } = await as(ana).group.getImageUploadUrl({ groupId, ...FILE });
    const send = () => storage.put(url, FILE.size, FILE.type);
    await send();
    // Refused before it is copied, and still usable for a group that isn't archived
    await assert.rejects(as(ana).group.setImage({ groupId: archived, key }), {
      message: /archived/,
    });
    assert.deepEqual([saved().length, storage.files.has(key)], [before, true]);

    const results = await Promise.allSettled(
      [groupId, other, groupId, other].map((id) => as(ana).group.setImage({ groupId: id, key })),
    );
    assert.equal(results.filter(({ status }) => 'fulfilled' === status).length, 1);
    const shown = [await storedKey(groupId), await storedKey(other)];
    assert.equal(shown.filter(Boolean).length, 1);

    for (const id of [groupId, other]) {
      await send();
      await assert.rejects(as(ana).group.setImage({ groupId: id, key }), REFUSED);
    }
    assert.deepEqual([await storedKey(groupId), await storedKey(other)], shown);
    assert.equal(saved().length, before + 1);
  });

  await t.test('takes only your own finished upload for a group', async () => {
    const groupId = await makeGroup();
    const set = (key: string, user = ana) => as(user).group.setImage({ groupId, key });
    const refuses = (key: string, user = ana) => assert.rejects(set(key, user), REFUSED);

    const own = await upload(ana, groupId);
    await refuses(own, bo);
    assert.ok(storage.files.has(own), "someone else's attempt leaves the file");
    await assert.rejects(set(''), { code: 'BAD_REQUEST' });
    await refuses(own.replace('group-images/', ''));
    await refuses(own.replace('group-images/', 'other-images/'));
    await refuses(`https://storage.example.test/${own}`);
    await refuses(`group-images/${ana.id}/../${bo.id}/${own.split('/')[2]}`);
    await refuses(own.replace(/\.\d{13}\./, `.${Date.now() - 2 * 60 * 60_000}.`));
    const { key: neverSent } = await as(ana).group.getImageUploadUrl({ groupId, ...FILE });
    await refuses(neverSent);

    // The fake storage doesn't check signatures, so this is what the check itself catches
    for (const sent of [{ size: 2 * 1024 * 1024 + 1 }, { type: 'image/svg+xml' }, { size: 0 }]) {
      const key = await upload(ana, groupId, { ...FILE, ...sent } as typeof FILE);
      await refuses(key);
      assert.equal(storage.files.has(key), false, 'and deletes the file');
    }

    storage.setDown(true);
    await refuses(own);
    storage.setDown(false);
    await set(own);

    // Neither the same upload again nor a photo in use
    const other = await makeGroup();
    for (const key of [own, (await storedKey(groupId))!]) {
      await assert.rejects(as(ana).group.setImage({ groupId: other, key }), REFUSED);
    }
    assert.ok(storage.files.has((await storedKey(groupId))!));
    // A receipt isn't a photo, nor the other way around
    const receipt = await as(ana).user.getUploadUrl({
      fileName: 'a.jpg',
      fileType: 'image/jpeg',
      fileSize: 1,
    });
    await storage.put(receipt.fileUrl, 1, 'image/jpeg');
    await refuses(receipt.key);
    const { receiptForSave } = await import('~/server/storage');
    assert.throws(() => receiptForSave(ana.id, own), { message: 'Invalid receipt' });
  });

  await t.test('signs the exact size and type, for the app too', async () => {
    const groupId = await makeGroup();
    const signed = async (isAppSession: boolean) => {
      const { url } = await as(ana, isAppSession).group.getImageUploadUrl({ groupId, ...FILE });
      return new URL(url).searchParams.get('X-Amz-SignedHeaders');
    };
    assert.equal(await signed(false), 'content-length;content-type;host');
    assert.equal(await signed(true), 'content-length;content-type;host');

    const ask = (file: { type: string; size: number }) =>
      as(ana).group.getImageUploadUrl({ groupId, ...file } as never);
    for (const type of ['image/svg+xml', 'image/gif', 'image/heic', 'text/html', '']) {
      await assert.rejects(ask({ type, size: 1 }), { code: 'BAD_REQUEST' }, type);
    }
    for (const size of [0, -1, 1.5, 2 * 1024 * 1024 + 1]) {
      await assert.rejects(ask({ type: 'image/png', size }), { code: 'BAD_REQUEST' }, String(size));
    }
    await ask({ type: 'image/webp', size: 2 * 1024 * 1024 });
  });

  await t.test('an archived group keeps its photo', async () => {
    const groupId = await makeGroup();
    const key = await setPhoto(ana, groupId);
    await as(ana).group.archive({ groupId });
    await assert.rejects(as(ana).group.setImage({ groupId, key: null }), { message: /archived/ });
    assert.equal(await storedKey(groupId), key);
    assert.ok(storage.files.has(key));
  });

  await t.test('photos have limits of their own, apart from receipts', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    t.mock.method(console, 'warn', () => undefined);
    assert.deepEqual(IMAGE_UPLOAD_LIMITS, {
      user: { day: 20, month: 100 },
      global: { day: 2_000, month: 40_000 },
    });
    const groupId = await makeGroup();
    const photo = (user = ana) => as(user).group.getImageUploadUrl({ groupId, ...FILE });
    const receipt = () =>
      as(ana).user.getUploadUrl({ fileName: 'a.jpg', fileType: 'image/jpeg', fileSize: 1 });
    const seed = (kind: string, count: number, ago: number, userId?: number) => db.$executeRaw`
      INSERT INTO "ReceiptUpload" ("userId", "kind", "createdAt")
      SELECT COALESCE(${userId ?? null}::int, -i), ${kind}, ${new Date(Date.now() - ago)}
      FROM generate_series(1, ${count}::int) i`;
    const over = { code: 'TOO_MANY_REQUESTS', message: /photo upload limit/ };

    await seed('receipt', 100, DAY / 2, ana.id);
    await seed('image', 15, DAY / 2, ana.id);
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => photo()));
    assert.equal(results.filter(({ status }) => 'fulfilled' === status).length, 5);
    await assert.rejects(photo(), over);
    await photo(bo);
    await assert.rejects(receipt(), { message: /receipt upload limit/ });
    await db.receiptUpload.deleteMany({ where: { kind: 'receipt' } });
    await receipt();

    await reset();
    await seed('image', 100, 2 * DAY, ana.id);
    await assert.rejects(photo(), over);

    await reset();
    await seed('image', 2_000, DAY / 2);
    await assert.rejects(photo(), { code: 'TOO_MANY_REQUESTS', message: /paused/ });
    await receipt();
  });

  await t.test('the sweep deletes photos no group shows', async () => {
    const groupId = await makeGroup();
    const live = await setPhoto(ana, groupId);
    // Copied, but never saved
    const unsaved = `group-images/${ana.id}/${randomUUID()}.jpeg`;
    const key = (folder = 'group-images') =>
      `${folder}/${ana.id}/${randomUUID()}.${Date.now()}.png`;
    const [orphan, recent, unrelated] = [key(), key(), 'group-images/readme.txt'];
    // Like a newer version's photos, after a rollback
    const otherFolder = key('other-images');
    const now = new Date();
    const removed: string[] = [];
    const claim = { key: 'receipt_sweep:receipts' };
    await db.appMetadata.upsert({
      where: claim,
      create: { ...claim, value: 'live', updatedAt: new Date(0) },
      update: { value: 'live', updatedAt: new Date(0) },
    });
    await runReceiptSweepIfDue(now, {
      list: async () => ({
        $metadata: {},
        Contents: [live, orphan, unsaved, recent, unrelated, otherFolder].map((Key) => ({
          Key,
          Size: 1,
          LastModified: new Date(now.getTime() - (recent === Key ? DAY / 2 : 30 * DAY)),
        })),
      }),
      remove: async (keys: string[]) => {
        removed.push(...keys);
        return 0;
      },
    });
    await db.appMetadata.deleteMany({ where: claim });
    assert.deepEqual(removed, [orphan, unsaved]);
  });

  await t.test('deleting an account takes its photo off groups nobody else is in', async () => {
    const { detachPrivateImages } = await import('~/server/api/services/images');
    const [alone, shared] = [await makeGroup([ana]), await makeGroup()];
    for (const groupId of [alone, shared]) {
      await setPhoto(ana, groupId);
    }
    await db.$transaction((tx) => detachPrivateImages(tx, ana.id));
    assert.equal(await storedKey(alone), null);
    assert.ok(await storedKey(shared));
  });
});
