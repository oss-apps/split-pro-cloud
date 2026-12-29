import {
  RECEIPTS_PAUSED_MESSAGE,
  RECEIPT_DAY_LIMIT_MESSAGE,
  RECEIPT_MONTH_LIMIT_MESSAGE,
} from '~/lib/constants';
import { getDocumentUploadUrl, newReceiptKey } from '~/server/storage';

import { countUpload } from './uploadLimits';

/** From the app, the web, the API and MCP together. */
export const RECEIPT_UPLOAD_LIMITS = {
  user: { day: 100, month: 500 },
  global: { day: 2_000, month: 40_000 },
};

/**
 * The only way to get a receipt upload link, for the app, the web, the API and MCP, so they share
 * the limits. Counted when issued: the upload itself goes straight to storage.
 */
export const issueReceiptUpload = async (
  userId: number,
  file: { name: string; type: string; size: number },
  { exactFile = true } = {},
) => {
  const key = newReceiptKey(userId, file.name);
  const url = await getDocumentUploadUrl(key, file.type, exactFile ? file.size : undefined);
  await countUpload(
    {
      kind: 'receipt',
      limits: RECEIPT_UPLOAD_LIMITS,
      messages: {
        day: RECEIPT_DAY_LIMIT_MESSAGE,
        month: RECEIPT_MONTH_LIMIT_MESSAGE,
        paused: RECEIPTS_PAUSED_MESSAGE,
      },
    },
    userId,
  );
  return { key, url };
};
