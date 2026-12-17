import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';

import { createGroupWithArt, type matchArt } from '~/server/groupArt';
import { assertKnownUsers } from './accessControl';
import { assertGroupNotArchived } from './groupArchiveGuard';

type Contact = { email: string; name?: string };

/** The caller decides whether to send an invitation after commit. Never rename an existing user. */
export const addFriendsByEmail = async (
  tx: Prisma.TransactionClient,
  userId: number,
  contacts: Contact[],
) => {
  const emails = [...new Set(contacts.map(({ email }) => email))];
  const existing = await tx.user.findMany({ where: { email: { in: emails } } });
  const known = new Set(existing.map((user) => user.email));
  const missing = contacts
    .filter(({ email }) => !known.has(email))
    .sort((a, b) => a.email.localeCompare(b.email));

  // A concurrent invite may win. Count only rows we inserted, then read the winning ids.
  const { count } = await tx.user.createMany({
    data: missing.map(({ email, name }) => ({ email, name: name ?? email.split('@')[0] })),
    skipDuplicates: true,
  });
  const friends = missing.length
    ? await tx.user.findMany({ where: { email: { in: emails } } })
    : existing;
  if (friends.length !== emails.length) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: "That account doesn't exist anymore" });
  }
  await tx.friendship.createMany({
    data: friends
      .map(({ id }) => id)
      .filter((id) => id !== userId)
      .sort((a, b) => a - b)
      .flatMap((friendId) => [
        { userId, friendId },
        { userId: friendId, friendId: userId },
      ]),
    skipDuplicates: true,
  });
  return { friends, newPeople: count };
};

export const createGroupIn = (
  tx: Prisma.TransactionClient,
  userId: number,
  input: { name: string; currency?: string },
  art: Awaited<ReturnType<typeof matchArt>>,
) =>
  createGroupWithArt(
    tx,
    {
      name: input.name,
      publicId: nanoid(),
      userId,
      defaultCurrency: input.currency ?? 'USD',
      groupUsers: { create: { userId } },
    },
    art,
  );

export const addMembersIn = async (
  tx: Prisma.TransactionClient,
  callerId: number,
  groupId: number,
  ids: number[],
  contacts: Contact[] = [],
) => {
  // Keep membership valid through commit, even if the caller leaves at the same time.
  const [member] = await tx.$queryRaw<{ userId: number }[]>`
    SELECT "userId" FROM "GroupUser" WHERE "groupId" = ${groupId} AND "userId" = ${callerId} FOR SHARE`;
  if (!member) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found among your groups.' });
  }
  await assertGroupNotArchived(tx, groupId);
  const userIds = new Set(ids);
  await assertKnownUsers(callerId, ids, tx);
  if (
    ids.length &&
    (await tx.user.count({ where: { id: { in: ids }, deletedAt: { not: null } } }))
  ) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: "That account doesn't exist anymore" });
  }

  let newPeople = 0;
  if (contacts.length) {
    // Adding a member again by email shouldn't even create a new friendship.
    const members = await tx.user.findMany({
      where: {
        email: { in: contacts.map((c) => c.email) },
        associatedGroups: { some: { groupId } },
      },
      select: { email: true },
    });
    const present = new Set(members.map((m) => m.email));
    const result = await addFriendsByEmail(
      tx,
      callerId,
      contacts.filter((c) => !present.has(c.email)),
    );
    result.friends.forEach(({ id }) => userIds.add(id));
    newPeople = result.newPeople;
  }
  const { count } = await tx.groupUser.createMany({
    data: [...userIds].sort((a, b) => a - b).map((userId) => ({ groupId, userId })),
    skipDuplicates: true,
  });
  return { count, newPeople };
};
