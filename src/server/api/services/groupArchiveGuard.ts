import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';

export const ARCHIVED_GROUP_MESSAGE = 'This group is archived. Unarchive it to make changes.';

/**
 * Archived groups are read-only: no expense in them is added, changed or deleted, and their
 * members, default split and repeating expenses stay as they are. Call it in the transaction that
 * makes the change: it locks the group row (FOR SHARE) until that commits, so an archive (which
 * takes it FOR UPDATE) either waits for the change or is seen by it, never slips in between.
 */
export const assertGroupNotArchived = async (
  tx: Prisma.TransactionClient,
  groupId: number | null,
) => {
  if (null === groupId) {
    return;
  }
  const [group] = await tx.$queryRaw<{ archived: boolean }[]>`
    SELECT "archivedAt" IS NOT NULL AS archived FROM "Group" WHERE id = ${groupId} FOR SHARE`;
  if (group?.archived) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: ARCHIVED_GROUP_MESSAGE });
  }
};
