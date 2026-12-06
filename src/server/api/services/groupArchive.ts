import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import { runBalanceTransaction } from './balanceTransaction';
import { sendRecurringStatusPushNotification } from './notificationService';
import { GROUP_ARCHIVED_REASON, lockRulesOfGroup, pauseRulesWith } from './recurringService';

export { ARCHIVED_GROUP_MESSAGE, assertGroupNotArchived } from './groupArchiveGuard';

export const ARCHIVE_UNSETTLED_MESSAGE =
  'Settle up all balances in this group before archiving it.';

/**
 * In the caller's transaction: hides the group from everyone's lists and pickers and makes it
 * read-only, once its balances are settled. Nothing is erased and no balance changes. Its
 * repeating expenses pause, as they could no longer add to it. Returns the paused rules, whose
 * creators should be told, or undefined if it was already archived.
 */
export const archiveGroupIn = async (
  tx: Prisma.TransactionClient,
  groupId: number,
  archivedById: number,
  { requireSettled = true }: { requireSettled?: boolean } = {},
) => {
  // Rules first, then the group, like every write that touches both
  await lockRulesOfGroup(tx, groupId);
  // Every guarded write holds this row FOR SHARE until it commits: this waits for them
  await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${groupId} FOR UPDATE`;
  const group = await tx.group.findUnique({
    where: { id: groupId },
    select: {
      archivedAt: true,
      groupBalances: { where: { amount: { not: 0 } }, take: 1, select: { amount: true } },
    },
  });
  if (!group) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
  }
  // Archiving twice (e.g. an old app's delete tapped twice) changes nothing
  if (group.archivedAt) {
    return undefined;
  }
  if (requireSettled && group.groupBalances.length) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: ARCHIVE_UNSETTLED_MESSAGE });
  }

  const pausedIds = await pauseRulesWith(tx, {
    groupId,
    userIds: [],
    reason: GROUP_ARCHIVED_REASON,
  });
  await tx.group.update({
    where: { id: groupId },
    data: { archivedAt: new Date(), archivedById },
  });
  return pausedIds;
};

/** Archives the group for any member (checked by the caller), and tells whose rules paused. */
export const archiveGroup = async (groupId: number, userId: number) => {
  // Serializable, like balance changes: an expense added meanwhile either commits first, and
  // its balance is seen, or sees the group archived.
  const pausedIds = await runBalanceTransaction((tx) => archiveGroupIn(tx, groupId, userId));
  pausedIds?.forEach((id) => {
    sendRecurringStatusPushNotification(id).catch(console.error);
  });
  return { archived: undefined !== pausedIds };
};

/** Shows the group again and makes it editable. Its paused repeating expenses stay paused. */
export const unarchiveGroup = (groupId: number) =>
  runBalanceTransaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${groupId} FOR UPDATE`;
    await tx.group.update({
      where: { id: groupId },
      data: { archivedAt: null, archivedById: null },
    });
  });
