import { env } from '~/env';
import { FILE_SIZE_LIMIT } from '~/lib/constants';
import { db } from '~/server/db';
import { RECEIPT_GRACE_MS, receiptBucket, receiptKey } from '~/server/storage';

import { findImageKeys, isImageKey } from './images';

/** Photos are attached within the hour, or not at all. */
const IMAGE_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes receipts and photos nothing points to any more.
 * A single claim across replicas, surviving restarts. Only a completed preview enables deletion.
 */
export const runReceiptSweepIfDue = async (now = new Date(), bucket = receiptBucket()) => {
  if (!bucket) return;
  const key = `receipt_sweep:${env.R2_BUCKET}`;
  const [claim] = await db.$queryRaw<{ value: string }[]>`
    INSERT INTO "AppMetadata" (key, value, "updatedAt") VALUES (${key}, 'preview', ${now})
    ON CONFLICT (key) DO UPDATE SET "updatedAt" = EXCLUDED."updatedAt"
    WHERE "AppMetadata"."updatedAt" <= EXCLUDED."updatedAt" - INTERVAL '1 day'
    RETURNING value`;
  if (!claim) return;

  const dryRun = 'live' !== claim.value;
  const cutoff = now.getTime() - RECEIPT_GRACE_MS;

  // One live reference wins over any number of deleted expenses. New attachments are
  // necessarily newer than the cutoff (receiptForSave), so one snapshot covers all pages.
  const rows = await db.expense.findMany({
    where: { deletedAt: null, fileKey: { not: '' } },
    select: { fileKey: true },
  });
  const live = new Set(rows.map(({ fileKey }) => receiptKey(fileKey)));
  if (live.has(null)) throw new Error('Unrecognized receipt reference; skipping cleanup');

  const liveImages = await findImageKeys(db);

  let candidates = 0;
  let failed = 0;
  let token: string | undefined;
  do {
    const page = await bucket.list(token);
    if (page.IsTruncated && (!page.NextContinuationToken || page.NextContinuationToken === token)) {
      throw new Error('Incomplete receipt listing');
    }
    token = page.NextContinuationToken;

    // Never delete unrelated objects or guess at missing ages. Use the exact listed key for
    // deletion, not a decoded variant which might point at a different object.
    const orphans = (page.Contents ?? []).flatMap(({ Key, LastModified, Size = 0 }) => {
      if (!Key || !LastModified) return [];
      if (isImageKey(Key)) {
        const isOld = LastModified.getTime() < now.getTime() - IMAGE_GRACE_MS;
        return isOld && !liveImages.has(Key) ? [Key] : [];
      }
      if (receiptKey(Key) !== Key) return [];
      const isRecent = LastModified.getTime() >= cutoff;
      // Too large: no grace period, and not even when attached, since an upload link can still
      // replace the file after it was checked. Attached ones from before that check are kept.
      const isTooLarge = Size > FILE_SIZE_LIMIT;
      return (isTooLarge && isRecent) || (!isRecent && !live.has(Key)) ? [Key] : [];
    });
    candidates += orphans.length;
    if (!dryRun && orphans.length) failed += await bucket.remove(orphans);
  } while (token);

  console.info('Receipt sweep', { dryRun, candidates, failed });
  if (dryRun) {
    await db.appMetadata.update({ where: { key }, data: { value: 'live', updatedAt: now } });
  }
};
