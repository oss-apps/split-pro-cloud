import { type Prisma } from '@prisma/client';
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
import { deleteFile, findFile, getDocumentUploadUrl } from '~/server/storage';

import { countUpload } from './uploadLimits';

/** What a photo is for: the folder of its key, so it can't be used as anything else. */
type ImageFolder = 'group-images';

/** Every kind of photo together. Receipts have limits of their own. */
export const IMAGE_UPLOAD_LIMITS = {
  user: { day: 20, month: 100 },
  global: { day: 2_000, month: 40_000 },
};

/** Upload links work for 10 minutes, and photos are attached right after the upload. */
const ATTACH_MS = 60 * 60_000;

/** Only folders `findImageKeys` covers: the sweep deletes any other key that matches. */
const IMAGE_KEY =
  /^group-images\/(\d+)\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(\d{13})\.(?:jpeg|png|webp)$/;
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
 * Refuses to attach anything but the caller's own recent upload for this use, and deletes a file
 * that shouldn't be there. Call it before the transaction, never in it.
 */
export const checkImageUpload = async (userId: number, folder: ImageFolder, key: string) => {
  const refused = new TRPCError({ code: 'BAD_REQUEST', message: PHOTO_REFUSED_MESSAGE });
  const [, owner, issued] = IMAGE_KEY.exec(key) ?? [];
  if (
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
  if (!file) throw refused;

  const { ContentLength = 0, ContentType } = file;
  const isAllowed =
    0 < ContentLength &&
    ContentLength <= IMAGE_SIZE_LIMIT &&
    IMAGE_TYPES.some((type) => type === ContentType);
  if (!isAllowed) {
    await deleteImage(key);
    throw refused;
  }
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

/** Keys in use. Raw, because `db` reads them as links. */
export const findImageKeys = async (client: Prisma.TransactionClient) => {
  const rows = await client.$queryRaw<{ key: string }[]>`
    SELECT image AS key FROM "Group" WHERE image IS NOT NULL`;
  return new Set(rows.map(({ key }) => key));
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
