import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { env } from '~/env';
import { db } from '~/server/db';

let S3: S3Client | null = null;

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

export const getDocumentUploadUrl = async (key: string, fileType: string) => {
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
    }),
    { expiresIn: 600 },
  );

  return url;
};

// Uploads have always been namespaced by uploader, not necessarily the expense creator.
// Accept old public URLs, but never fetch their host or sign arbitrary bucket paths.
const uploadKey = /^\d+\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.[a-z0-9]{1,12}$/i;

export const receiptKey = (value: string | null) => {
  if (!value) return null;
  let key = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      key = decodeURIComponent(new URL(value).pathname).split('/').slice(-2).join('/');
    } catch {
      return null;
    }
  }
  return uploadKey.test(key) ? key : null;
};

/** Clients echo the signed path on edit. It can only keep the same attachment, never grant access. */
export const receiptForSave = (userId: number, input?: string, stored: string | null = null) => {
  if (undefined === input || input === stored) return stored;
  if ('' === input) return null;
  const previous = receiptKey(stored);
  if (previous && input.split('?')[0] === previous) return previous;
  if (!input.startsWith(`${userId}/`) || !uploadKey.test(input)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Invalid receipt' });
  }
  return input;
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
    { expiresIn: 600 },
  );
  return { ...expense, fileKey: url.startsWith(`${base}/`) ? url.slice(base.length + 1) : null };
};

/** Keep uploads for every other viewer (see canViewExpense), including current group members. */
export const detachPrivateReceipts = async (tx: Prisma.TransactionClient, userId: number) => {
  const prefix = `${userId}/`;
  const other = { id: { not: userId }, deletedAt: null };
  const inaccessible = {
    NOT: { paidByUser: other },
    expenseParticipants: { none: { user: other } },
    // Explicitly include personal expenses: NULL groupId never matches a NOT IN subquery.
    OR: [{ groupId: null }, { group: { groupUsers: { none: { user: other } } } }],
  } satisfies Prisma.ExpenseWhereInput;
  const where = {
    AND: [
      { OR: [{ fileKey: { startsWith: prefix } }, { fileKey: { contains: `/${prefix}` } }] },
      { OR: [{ deletedAt: { not: null } }, inaccessible] },
    ],
  };
  const candidates = await tx.expense.findMany({ where, select: { fileKey: true } });
  const files = candidates.flatMap(({ fileKey }) =>
    fileKey && receiptKey(fileKey)?.startsWith(prefix) ? [fileKey] : [],
  );
  if (files.length) {
    await tx.expense.updateMany({
      where: { ...where, fileKey: { in: files } },
      data: { fileKey: null },
    });
  }
  return files;
};

/** Run only after commit: a balance transaction can roll back or retry. */
export const deleteReceipt = async (stored: string | null) => {
  const key = receiptKey(stored);
  if (!key) return;
  try {
    // Older clients could reuse a key across expenses, including as a public URL.
    const remaining = await db.expense.findFirst({
      where: { deletedAt: null, OR: [{ fileKey: key }, { fileKey: { contains: `/${key}` } }] },
      select: { id: true },
    });
    if (remaining) return;
    const client = getClient();
    if (!client) throw new Error('Storage not configured');
    await client.send(new DeleteObjectCommand({ Bucket: env.R2_BUCKET, Key: key }), {
      abortSignal: AbortSignal.timeout(5000),
    });
  } catch {
    console.error('Failed to delete receipt', key);
  }
};
