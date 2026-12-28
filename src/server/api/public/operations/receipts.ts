import { z } from 'zod/v4';

import { FILE_SIZE_LIMIT } from '~/lib/constants';
import { issueReceiptUpload } from '~/server/api/services/receiptUploads';
import {
  SIGNED_URL_SECONDS,
  receiptBaseUrl,
  receiptForSave,
  withSignedReceipt,
} from '~/server/storage';

import { ApiError } from '../errors';
import { defineOperation } from '../operation';

const LIMIT_MB = FILE_SIZE_LIMIT / 1024 / 1024;

/** The app shows a receipt as an image, so only what every browser and phone can display. */
const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

export const receiptKeySchema = z.string().min(1).max(200);

export const receiptSchema = z
  .object({
    url: z.string().describe('A private link to the photo. Anyone with the link can open it.'),
    expires_in: z
      .number()
      .int()
      .describe('Seconds the link works. Get the expense again for a new one'),
  })
  .nullable()
  .describe('The receipt photo, or null when there is none');

/** Only call after the access check: the link opens the receipt for anyone. */
export const signReceipt = async (expense: { fileKey: string | null; deletedAt: Date | null }) => {
  const { fileKey } = await withSignedReceipt(expense);
  return fileKey ? { url: `${receiptBaseUrl()}/${fileKey}`, expires_in: SIGNED_URL_SECONDS } : null;
};

/**
 * A `receipt_key` as the services take it: undefined keeps the stored receipt, '' removes it.
 * Saving checks the key again; checking here too gives an error that says what to do.
 */
export const toFileKey = (userId: number, key?: string | null, stored: string | null = null) => {
  if (null === key) return '';
  try {
    receiptForSave(userId, key, stored);
  } catch {
    const message =
      'Not a receipt you uploaded in the last few days. Send the receipt_key from create_receipt_upload (POST /receipts) exactly as returned.';
    throw new ApiError('invalid_input', `receipt_key: ${message}`, {
      details: { issues: [{ field: 'receipt_key', message }] },
    });
  }
  return key;
};

export const createReceiptUpload = defineOperation({
  name: 'create_receipt_upload',
  title: 'Upload a receipt photo',
  description: `Gives a link to upload one receipt photo to (JPEG, PNG, WebP or GIF, up to ${LIMIT_MB} MB). Send the file's bytes in an HTTP PUT to upload_url with exactly the returned headers, e.g. \`curl --fail -T receipt.jpg -H "Content-Type: image/jpeg" "<upload_url>"\` (this needs shell or file access), then pass receipt_key to create_expense or edit_expense. Uploads not attached to an expense are deleted after about a week.`,
  scope: 'write',
  destructive: false,
  input: z
    .object({
      file_name: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .describe('The name of the file, e.g. "receipt.jpg"')
        .meta({ examples: ['receipt.jpg'] }),
      content_type: z
        .enum(RECEIPT_TYPES, {
          error: `Use one of: ${RECEIPT_TYPES.join(', ')}. Convert other files, such as HEIC or PDF, to JPEG first`,
        })
        .describe('The type of the file. Convert HEIC and PDF files to JPEG first.'),
      size_bytes: z
        .number()
        .int()
        .positive()
        .max(FILE_SIZE_LIMIT, { error: `The file can be at most ${LIMIT_MB} MB` })
        .describe('The exact size of the file in bytes. An upload of any other size is refused.')
        .meta({ examples: [184320] }),
    })
    .strict(),
  output: z.object({
    upload_url: z.string(),
    method: z.literal('PUT'),
    headers: z
      .object({ 'Content-Type': z.string() })
      .describe('Send these with the upload, unchanged'),
    expires_in: z
      .number()
      .int()
      .describe('Seconds upload_url works. After that, call this again with a new idempotency key'),
    receipt_key: z
      .string()
      .describe('Pass to create_expense or edit_expense once the file is uploaded'),
  }),
  rest: { method: 'POST', path: '/receipts' },
  summarize: (output) =>
    `Now PUT the file to upload_url with the returned headers within ${output.expires_in / 60} minutes, then pass receipt_key to create_expense or edit_expense.`,
  handler: async ({ principal }, input) => {
    const { key, url } = await issueReceiptUpload(principal.user.id, {
      name: input.file_name,
      type: input.content_type,
      size: input.size_bytes,
    });
    return {
      upload_url: url,
      method: 'PUT' as const,
      headers: { 'Content-Type': input.content_type },
      expires_in: SIGNED_URL_SECONDS,
      receipt_key: key,
    };
  },
});
