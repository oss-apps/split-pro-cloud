import { Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';

type TransactionClient = Prisma.TransactionClient;

export const UNRESTORABLE_SETTLEMENT_MESSAGE =
  "This payment settled a group that was deleted, archived, or that one of you left, so it can't be deleted or its amount changed.";

const getCandidateFriendIds = (userId: number, friendIds: number[]) => [
  ...new Set(friendIds.filter((friendId) => friendId !== userId)),
];

export const captureSettlementAllocations = async (
  tx: TransactionClient,
  settlementExpenseId: string,
  userId: number,
  friendIds: number[],
  currency: string,
) => {
  const candidateFriendIds = getCandidateFriendIds(userId, friendIds);
  if (!candidateFriendIds.length) {
    return;
  }

  const balances = await tx.balance.findMany({
    where: {
      currency,
      OR: [
        { userId, friendId: { in: candidateFriendIds } },
        { userId: { in: candidateFriendIds }, friendId: userId },
      ],
    },
  });
  const balanceAmounts = new Map(
    balances.map((balance) => [`${balance.userId}:${balance.friendId}`, balance.amount]),
  );
  const settledFriendIds = candidateFriendIds.filter(
    (friendId) =>
      0 === balanceAmounts.get(`${userId}:${friendId}`) &&
      0 === balanceAmounts.get(`${friendId}:${userId}`),
  );

  if (!settledFriendIds.length) {
    return;
  }

  const groupBalances = await tx.groupBalance.findMany({
    where: {
      amount: { not: 0 },
      // Archived groups never change (and are settled when archived)
      group: { archivedAt: null },
      currency,
      OR: [
        { userId, firendId: { in: settledFriendIds } },
        { userId: { in: settledFriendIds }, firendId: userId },
      ],
    },
  });

  if (!groupBalances.length) {
    return;
  }

  await tx.settlementAllocation.createMany({
    data: groupBalances.map((balance) => ({
      settlementExpenseId,
      groupId: balance.groupId,
      currency: balance.currency,
      userId: balance.userId,
      friendId: balance.firendId,
      amount: balance.amount,
    })),
  });

  await Promise.all(
    groupBalances.map((balance) =>
      tx.groupBalance.update({
        where: {
          groupId_currency_firendId_userId: {
            groupId: balance.groupId,
            currency: balance.currency,
            userId: balance.userId,
            firendId: balance.firendId,
          },
        },
        data: { amount: 0 },
      }),
    ),
  );
};

export const restoreSettlementAllocations = async (
  tx: TransactionClient,
  settlementExpenseId: string,
) => {
  const allocations = await tx.settlementAllocation.findMany({
    where: { settlementExpenseId },
  });

  if (!allocations.length) {
    return;
  }

  const requiredMemberships = new Map<string, { groupId: number; userId: number }>();
  allocations.forEach((allocation) => {
    requiredMemberships.set(`${allocation.groupId}:${allocation.userId}`, {
      groupId: allocation.groupId,
      userId: allocation.userId,
    });
    requiredMemberships.set(`${allocation.groupId}:${allocation.friendId}`, {
      groupId: allocation.groupId,
      userId: allocation.friendId,
    });
  });
  const groupIds = [...new Set(allocations.map((allocation) => allocation.groupId))].sort(
    (a, b) => a - b,
  );
  // Locked, so a group can't be archived while this puts balances back into it, or the other way
  // round. Archived groups never change, like deleted ones.
  const groups = await tx.$queryRaw<{ id: number; archived: boolean }[]>`
    SELECT id, "archivedAt" IS NOT NULL AS archived FROM "Group"
    WHERE id IN (${Prisma.join(groupIds)}) ORDER BY id FOR SHARE`;
  const groupUsers = await tx.groupUser.findMany({
    where: { OR: [...requiredMemberships.values()] },
  });
  const currentMemberships = new Set(
    groupUsers.map((groupUser) => `${groupUser.groupId}:${groupUser.userId}`),
  );
  const existingGroupIds = new Set(groups.map((group) => group.id));
  const archivedGroupIds = new Set(groups.filter((group) => group.archived).map((g) => g.id));
  const restorableAllocations = allocations.filter(
    (allocation) =>
      !archivedGroupIds.has(allocation.groupId) &&
      currentMemberships.has(`${allocation.groupId}:${allocation.userId}`) &&
      currentMemberships.has(`${allocation.groupId}:${allocation.friendId}`),
  );
  const skippedAllocations = allocations.filter(
    (allocation) => !restorableAllocations.includes(allocation),
  );

  // What it set aside can't be put back: undoing it would leave a friend balance (group deleted)
  // or a group balance (member left) that no expense explains, or change an archived group.
  // Renames don't get here.
  if (skippedAllocations.length) {
    console.warn('Refusing to undo a settlement whose allocations cannot be restored', {
      settlementExpenseId,
      allocations: skippedAllocations.map((allocation) => ({
        groupId: allocation.groupId,
        currency: allocation.currency,
        userId: allocation.userId,
        friendId: allocation.friendId,
        amount: allocation.amount,
        reason: archivedGroupIds.has(allocation.groupId)
          ? 'group archived'
          : existingGroupIds.has(allocation.groupId)
            ? 'member left group'
            : 'group deleted',
      })),
    });
    throw new TRPCError({ code: 'BAD_REQUEST', message: UNRESTORABLE_SETTLEMENT_MESSAGE });
  }

  await Promise.all(
    allocations.map((allocation) =>
      tx.groupBalance.upsert({
        where: {
          groupId_currency_firendId_userId: {
            groupId: allocation.groupId,
            currency: allocation.currency,
            userId: allocation.userId,
            firendId: allocation.friendId,
          },
        },
        create: {
          groupId: allocation.groupId,
          currency: allocation.currency,
          userId: allocation.userId,
          firendId: allocation.friendId,
          amount: allocation.amount,
        },
        update: { amount: { increment: allocation.amount } },
      }),
    ),
  );
  await tx.settlementAllocation.deleteMany({ where: { settlementExpenseId } });
};
