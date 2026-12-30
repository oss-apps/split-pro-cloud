import { Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';

import {
  IMAGE_SIZE_LIMIT,
  IMAGE_TYPES,
  PHOTOS_PAUSED_MESSAGE,
  PHOTO_LIMIT_MESSAGE,
  PHOTO_REFUSED_MESSAGE,
} from '~/lib/constants';
import { db } from '~/server/db';
import { consumeRateLimit } from '~/server/rateLimit';
import { copyFile, deleteFile, findFile, getDocumentUploadUrl } from '~/server/storage';

import { getKnownUserIds } from './accessControl';
import { countUpload } from './uploadLimits';

/** What a photo is for: the folder of its key, so it can't be used as anything else. */
type ImageFolder = 'group-images' | 'profile-images';

/** Every kind of photo together. Receipts have limits of their own. */
export const IMAGE_UPLOAD_LIMITS = {
  user: { day: 20, month: 100 },
  global: { day: 2_000, month: 40_000 },
};

/** Upload links work for 10 minutes, and photos are attached right after the upload. */
const ATTACH_MS = 60 * 60_000;
/** One photo per upload link: it takes new files for a while after the first was attached. */
const ATTACH_ONCE = { name: 'image-attach', limit: 1, windowSeconds: (2 * ATTACH_MS) / 1000 };

/**
 * An upload's key has the time it was issued, a photo in use has none. Only folders `findImageKeys`
 * covers: the sweep deletes any other key that matches.
 */
const IMAGE_KEY =
  /^(?:group|profile)-images\/(\d+)\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:\.(\d{13}))?\.(jpeg|png|webp)$/;
export const isImageKey = (key: string) => IMAGE_KEY.test(key);

export const imageUploadInput = z.object({
  type: z.enum(IMAGE_TYPES),
  size: z.number().int().min(1).max(IMAGE_SIZE_LIMIT),
});

/** Storage only takes the exact size and type declared here, from every client. */
export const issueImageUpload = async (
  userId: number,
  folder: ImageFolder,
  { type, size }: z.infer<typeof imageUploadInput>,
) => {
  const key = `${folder}/${userId}/${randomUUID()}.${Date.now()}.${type.split('/')[1]}`;
  const url = await getDocumentUploadUrl(key, type, size);
  await countUpload(
    {
      kind: 'image',
      limits: IMAGE_UPLOAD_LIMITS,
      messages: {
        day: PHOTO_LIMIT_MESSAGE,
        month: PHOTO_LIMIT_MESSAGE,
        paused: PHOTOS_PAUSED_MESSAGE,
      },
    },
    userId,
  );
  return { key, url };
};

/** Best effort: the daily sweep deletes what this misses. */
export const deleteImage = async (key: string | null) => {
  if (!key) return;
  await deleteFile(key).catch(() => console.error('[images] could not delete a photo'));
};

/**
 * Takes the caller's own recent upload for this use and returns the key to save. That is a new file:
 * the upload link keeps working for a while, and must not change a photo people see. Each upload
 * counts once, so check first that the caller may save it. Call it before the transaction, never in
 * it. The sweep deletes the file if it doesn't get saved.
 */
export const takeImageUpload = async (userId: number, folder: ImageFolder, key: string) => {
  const refused = new TRPCError({ code: 'BAD_REQUEST', message: PHOTO_REFUSED_MESSAGE });
  const [, owner, issued, extension] = IMAGE_KEY.exec(key) ?? [];
  if (
    !issued ||
    Number(owner) !== userId ||
    !key.startsWith(`${folder}/`) ||
    Date.now() - Number(issued) > ATTACH_MS
  ) {
    throw refused;
  }

  const file = await findFile(key).catch(() => {
    console.error('[images] could not check an upload');
    throw refused;
  });
  if (!file?.ETag) throw refused;

  const { ContentLength = 0, ContentType, ETag } = file;
  const isAllowed =
    0 < ContentLength &&
    ContentLength <= IMAGE_SIZE_LIMIT &&
    IMAGE_TYPES.some((type) => type === ContentType);
  if (!isAllowed) {
    await deleteImage(key);
    throw refused;
  }

  // Leaves the file to the sweep: the attempt that counts may still be copying it
  if (!(await consumeRateLimit(ATTACH_ONCE, key)).allowed) throw refused;

  const saved = `${folder}/${userId}/${randomUUID()}.${extension}`;
  await copyFile(key, saved, ETag).catch(() => {
    console.error('[images] could not take an upload');
    throw refused;
  });
  await deleteImage(key);
  return saved;
};

/** Whether the person is in the group now: only then may they see its photo. */
export const callerMembership = (userId: number) => ({
  groupUsers: { where: { userId }, select: { userId: true } },
});

/**
 * People keep seeing the expenses of a group they left, but not its photo. Load the group with
 * `callerMembership` wherever the caller may have left it.
 */
export const withMemberImage = <T extends { image: string | null; groupUsers: unknown[] }>({
  groupUsers,
  ...group
}: T) => ({ ...group, image: groupUsers.length ? group.image : null });

type Pictured = { id: number; image: string | null } | null;

/**
 * Old expenses still name people the caller no longer knows, such as members of a group they left.
 * Returns a function that gives those people the picture they had before their own photo. Use it
 * wherever a user is loaded from an expense.
 */
export const knownPhotosFor = async (callerId: number, users: Pictured[]) => {
  const ids = [...new Set(users.flatMap((user) => (user ? [user.id] : [])))];
  // Raw, because `db` reads `image` as the photo. Few people have one, so this mostly ends here.
  const withPhoto = ids.length
    ? await db.$queryRaw<{ id: number; image: string | null }[]>`
        SELECT id, image FROM "User" WHERE id IN (${Prisma.join(ids)}) AND photo IS NOT NULL`
    : [];
  const known = await getKnownUserIds(
    callerId,
    withPhoto.map(({ id }) => id),
  );
  const hidden = new Map(
    withPhoto.filter(({ id }) => !known.has(id)).map(({ id, image }) => [id, image]),
  );
  return <T extends Pictured>(user: T): T =>
    user && hidden.has(user.id) ? { ...user, image: hidden.get(user.id) ?? null } : user;
};

/** `knownPhotosFor` for everyone in an expense's details. */
export const withKnownPhotos = async <
  T extends {
    expenseParticipants: { user: NonNullable<Pictured> }[];
    addedByUser: Pictured;
    paidByUser: Pictured;
    deletedByUser: Pictured;
    updatedByUser: Pictured;
    expenseNotes: { createdBy: NonNullable<Pictured> }[];
  },
>(
  callerId: number,
  expense: T,
): Promise<T> => {
  const { expenseParticipants, expenseNotes } = expense;
  const { addedByUser, paidByUser, deletedByUser, updatedByUser } = expense;
  const show = await knownPhotosFor(callerId, [
    ...expenseParticipants.map(({ user }) => user),
    ...expenseNotes.map(({ createdBy }) => createdBy),
    addedByUser,
    paidByUser,
    deletedByUser,
    updatedByUser,
  ]);
  return {
    ...expense,
    expenseParticipants: expenseParticipants.map((row) => ({ ...row, user: show(row.user) })),
    expenseNotes: expenseNotes.map((note) => ({ ...note, createdBy: show(note.createdBy) })),
    addedByUser: show(addedByUser),
    paidByUser: show(paidByUser),
    deletedByUser: show(deletedByUser),
    updatedByUser: show(updatedByUser),
  };
};

/** Keys in use. Raw, because `db` reads them as links. */
export const findImageKeys = async (client: Prisma.TransactionClient) => {
  const rows = await client.$queryRaw<{ key: string }[]>`
    SELECT image AS key FROM "Group" WHERE image IS NOT NULL
    UNION ALL SELECT photo FROM "User" WHERE photo IS NOT NULL`;
  return new Set(rows.map(({ key }) => key));
};

/** The person's own picture. Returns the key of the photo it replaces: delete it after the commit. */
export const setUserPhotoIn = async (
  tx: Prisma.TransactionClient,
  userId: number,
  photo: string | null,
) => {
  const [current] = await tx.$queryRaw<{ photo: string | null }[]>`
    SELECT photo FROM "User" WHERE id = ${userId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!current) throw new TRPCError({ code: 'NOT_FOUND', message: 'User not found' });
  await tx.user.update({ where: { id: userId }, data: { photo } });
  return current.photo === photo ? null : current.photo;
};

/** Shows the person's uploaded photo, or goes back to the picture they had before (`null`). */
export const setUserPhoto = async (userId: number, key: string | null) => {
  const photo = null === key ? null : await takeImageUpload(userId, 'profile-images', key);
  await deleteImage(await db.$transaction((tx) => setUserPhotoIn(tx, userId, photo)));
};

/** An account being deleted takes its photos off groups nobody else is in. The sweep deletes them. */
export const detachPrivateImages = (tx: Prisma.TransactionClient, userId: number) =>
  tx.group.updateMany({
    where: {
      image: { startsWith: `group-images/${userId}/` },
      groupUsers: { none: { user: { id: { not: userId }, deletedAt: null } } },
    },
    data: { image: null },
  });
