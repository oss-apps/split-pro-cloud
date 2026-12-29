import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  type HeadObjectCommandOutput,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { randomUUID } from 'crypto';

import { env } from '~/env';
import { FILE_SIZE_LIMIT } from '~/lib/constants';

let S3: S3Client | null = null;

/** How long signed upload and receipt URLs work. */
export const SIGNED_URL_SECONDS = 600;

export const isStorageConfigured = () =>
  env.R2_URL && env.R2_ACCESS_KEY && env.R2_SECRET_KEY && env.R2_BUCKET;

// Released apps join storagePublicUrl + "/" + fileKey, including when opening the viewer.
export const receiptBaseUrl = () =>
  isStorageConfigured() ? `${env.R2_URL!.replace(/\/+$/, '')}/${env.R2_BUCKET}` : null;

const getClient = () => {
  if (!S3 && env.R2_URL && env.R2_ACCESS_KEY && env.R2_SECRET_KEY && env.R2_BUCKET) {
    S3 = new S3Client({
      region: 'auto',
      endpoint: env.R2_URL,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY,
        secretAccessKey: env.R2_SECRET_KEY,
      },
      forcePathStyle: true, // needed for minio
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  }

  return S3;
};

/** Always a new object: the server picks the key, under the uploader's own prefix. */
export const newReceiptKey = (userId: number, fileName: string) => {
  const extension = /\.([a-z0-9]{1,12})$/i.exec(fileName)?.[1] ?? 'img';
  return `${userId}/${randomUUID()}.${Date.now()}.${extension}`;
};

/** With `exactSize`, storage refuses an upload of any other size or content type. */
export const getDocumentUploadUrl = async (key: string, fileType: string, exactSize?: number) => {
  const s3Client = getClient();

  if (!s3Client) {
    throw new Error('R2 is not configured');
  }

  const url = await getSignedUrl(
    s3Client,
    new PutObjectCommand({
      Bucket: env.R2_BUCKET,
      Key: key,
      ContentType: fileType,
      ContentLength: exactSize,
    }),
    {
      expiresIn: SIGNED_URL_SECONDS,
      // The presigner leaves the content type unsigned unless asked. Browsers send none when they
      // don't know it.
      ...(undefined !== exactSize && fileType
        ? { signableHeaders: new Set(['content-type']) }
        : {}),
    },
  );

  return url;
};

// Older uploads used fileName.split('.').pop(): an extensionless photo put its entire
// filename after the UUID. Only the uploader/UUID prefix has a predictable shape.
const uploadKey = /^\d+\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:\.[^/\\]*)?$/i;
export const RECEIPT_MISSING_MESSAGE = "The receipt didn't finish uploading. Upload it again.";
export const RECEIPT_REFUSED_MESSAGE =
  "This receipt can't be used. Upload a photo of up to 5 MB instead.";
export const RECEIPT_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

export const receiptKey = (value: string | null) => {
  if (!value) return null;
  try {
    // Decode before separating the uploader and filename: even the slash can be escaped.
    const url = /^https?:\/\//i.test(value);
    const path = decodeURIComponent(url ? new URL(value).pathname : value);
    const key = url ? path.split('/').slice(-2).join('/') : path;
    return uploadKey.test(key) ? key : null;
  } catch {
    return null;
  }
};

/** A key issued to this user, young enough to attach. */
const isAttachable = (userId: number, input: string) => {
  // A new reference must be younger than the sweep cutoff, even if the save races the
  // delete batch. The issue time is part of the actual PUT key: changing it names a
  // different object. Allow an hour for clock skew and in-flight transactions.
  const issued = /\.(\d{13})\.[a-z0-9]{1,12}$/i.exec(input)?.[1];
  return (
    !!issued &&
    Date.now() - Number(issued) < RECEIPT_GRACE_MS - 60 * 60 * 1000 &&
    input.startsWith(`${userId}/`) &&
    uploadKey.test(input) &&
    !/[?#%]/.test(input)
  );
};

/** Clients echo the signed path on edit. It can only keep the same attachment, never grant access. */
export const receiptForSave = (userId: number, input?: string, stored: string | null = null) => {
  if (undefined === input || input === stored) return stored;
  if ('' === input) return null;
  const previous = receiptKey(stored);
  if (previous && receiptKey(input.split('?')[0]!) === previous) return stored;

  if (!isAttachable(userId, input)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid receipt' });
  }
  return input;
};

/** `null` when there is no such file. Throws when storage doesn't answer. */
export const findFile = async (Key: string): Promise<HeadObjectCommandOutput | null> => {
  const client = getClient();
  if (!client) throw new Error('R2 is not configured');
  try {
    return await client.send(new HeadObjectCommand({ Bucket: env.R2_BUCKET, Key }), {
      abortSignal: AbortSignal.timeout(5_000),
    });
  } catch (error) {
    if (error instanceof S3ServiceException && 404 === error.$metadata.httpStatusCode) return null;
    throw error;
  }
};

/** Copies a file, unless it changed since `ETag` was read. */
export const copyFile = async (from: string, Key: string, ETag: string) => {
  const client = getClient();
  if (!client) throw new Error('R2 is not configured');
  await client.send(
    new CopyObjectCommand({
      Bucket: env.R2_BUCKET,
      Key,
      CopySource: `${env.R2_BUCKET}/${from}`,
      CopySourceIfMatch: ETag,
    }),
    { abortSignal: AbortSignal.timeout(5_000) },
  );
};

export const deleteFile = async (Key: string) => {
  await getClient()?.send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET, Key }), {
    abortSignal: AbortSignal.timeout(5_000),
  });
};

/** Phones and browsers that don't know a photo's type send none, or this one. */
const isReceiptType = (type = '') => /^(image\/|(application|binary)\/octet-stream|$)/i.test(type);

/**
 * Refuses to attach an upload that isn't there, is too large or isn't an image, and deletes it.
 * Only new references are looked at; receiptForSave decides about the rest. Call it before the
 * transaction, never in it. When storage doesn't answer, the expense still saves: the sweep
 * deletes files that are too large.
 */
export const checkReceiptFile = async (userId: number, input?: string) => {
  if (!getClient() || !input || !isAttachable(userId, input)) return;

  let file: HeadObjectCommandOutput | null;
  try {
    file = await findFile(input);
  } catch (error) {
    console.error('[receipts] could not check an upload', error instanceof Error && error.name);
    return;
  }
  if (!file) throw new TRPCError({ code: 'BAD_REQUEST', message: RECEIPT_MISSING_MESSAGE });
  if ((file.ContentLength ?? 0) <= FILE_SIZE_LIMIT && isReceiptType(file.ContentType)) return;

  await deleteFile(input).catch(() =>
    console.error('[receipts] could not delete a refused upload'),
  );
  throw new TRPCError({ code: 'BAD_REQUEST', message: RECEIPT_REFUSED_MESSAGE });
};

/** Only call after the expense detail access check. Lists and exports don't need a signed URL. */
export const withSignedReceipt = async <
  T extends { fileKey: string | null; deletedAt: Date | null },
>(
  expense: T,
) => {
  const key = !expense.deletedAt && receiptKey(expense.fileKey);
  if (!key) return { ...expense, fileKey: null };
  const base = receiptBaseUrl();
  const client = getClient();
  if (!base || !client) return { ...expense, fileKey: null };

  const url = await getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: env.R2_BUCKET,
      Key: key,
      ResponseCacheControl: 'private, no-store',
    }),
    { expiresIn: SIGNED_URL_SECONDS },
  );
  return { ...expense, fileKey: url.startsWith(`${base}/`) ? url.slice(base.length + 1) : null };
};

/** Only detach private references. Storage cleanup belongs exclusively to the daily sweep. */
export const detachPrivateReceipts = async (tx: Prisma.TransactionClient, userId: number) => {
  const prefix = `${userId}/`;
  const receipts = await tx.expense.findMany({
    where: { deletedAt: null, fileKey: { not: null } },
    select: { id: true, fileKey: true },
  });
  const own = receipts.filter(({ fileKey }) => receiptKey(fileKey)?.startsWith(prefix));
  if (0 === own.length) return;

  const ids = own.map(({ id }) => id);
  const other = { id: { not: userId }, deletedAt: null };
  await tx.expense.updateMany({
    where: {
      id: { in: ids },
      fileKey: { in: own.map(({ fileKey }) => fileKey!) },
      deletedAt: null,
      NOT: { paidByUser: other },
      // Prisma turns `none` into NOT IN (every match in the table). Without the ids that is every
      // participant there is, read again for each receipt: deleting an account took minutes.
      expenseParticipants: { none: { expenseId: { in: ids }, user: other } },
      // Explicitly include personal expenses: NULL groupId never matches a NOT IN subquery.
      OR: [{ groupId: null }, { group: { groupUsers: { none: { user: other } } } }],
    },
    data: { fileKey: null },
  });
};

export const receiptBucket = () => {
  const client = getClient();
  if (!client) return null;
  const Bucket = env.R2_BUCKET;
  return {
    list: (ContinuationToken?: string) =>
      client.send(new ListObjectsV2Command({ Bucket, ContinuationToken, MaxKeys: 1000 }), {
        abortSignal: AbortSignal.timeout(30_000),
      }),
    remove: async (keys: string[]) => {
      const { Errors } = await client.send(
        new DeleteObjectsCommand({
          Bucket,
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
        }),
        { abortSignal: AbortSignal.timeout(30_000) },
      );
      return Errors?.length ?? 0;
    },
  };
};
