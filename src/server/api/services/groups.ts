import { type Prisma, type User } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';

import { PHOTO_REFUSED_MESSAGE } from '~/lib/constants';
import { db } from '~/server/db';
import { tryNormalizeEmail } from '~/server/emailIdentifier';
import { createGroupWithArt, liveLookup, matchArt, seededArt } from '~/server/groupArt';
import { assertKnownUsers } from './accessControl';
import { assertGroupNotArchived } from './groupArchiveGuard';
import { deleteImage } from './images';

/** Both the app and public API normalize contact emails with tryNormalizeEmail on input. */
type Contact = { email: string; name?: string };

// Older invites can have mixed case. Prefer the sign-in address if legacy rows differ only
// in case, and never put two ids for the same email on a bill.
const findByEmail = async (tx: Prisma.TransactionClient, emails: string[]) => {
  const users = await tx.user.findMany({
    where: { email: { in: emails, mode: 'insensitive' }, deletedAt: null },
    orderBy: { id: 'asc' },
  });
  const matches = new Map<string, User>();
  for (const user of users) {
    const email = tryNormalizeEmail(user.email);
    if (email && (!matches.has(email) || user.email === email)) matches.set(email, user);
  }
  return matches;
};

/** The caller decides whether to send an invitation after commit. Never rename an existing user. */
export const addFriendsByEmail = async (
  tx: Prisma.TransactionClient,
  userId: number,
  contacts: Contact[],
) => {
  const unique = new Map(contacts.map((contact) => [contact.email, contact]));
  const emails = [...unique.keys()];
  const existing = await findByEmail(tx, emails);
  const missing = [...unique.values()]
    .filter(({ email }) => !existing.has(email))
    .sort((a, b) => a.email.localeCompare(b.email));

  // A concurrent invite may win. Count only rows we inserted, then read the winning ids.
  const { count } = await tx.user.createMany({
    data: missing.map(({ email, name }) => ({ email, name: name ?? email.split('@')[0] })),
    skipDuplicates: true,
  });
  const resolved = missing.length ? await findByEmail(tx, emails) : existing;
  const friends = [...resolved.values()];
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

const lockMembership = async (tx: Prisma.TransactionClient, callerId: number, groupId: number) => {
  // Keep membership valid through commit, even if the caller leaves at the same time.
  const [member] = await tx.$queryRaw<{ userId: number }[]>`
    SELECT "userId" FROM "GroupUser" WHERE "groupId" = ${groupId} AND "userId" = ${callerId} FOR SHARE`;
  if (!member) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found among your groups.' });
  }
};

type GroupChanges = {
  name?: string;
  artKey?: string;
  artSource?: string;
  /** The storage key of a photo shown instead of the art, or `null` to go back to the art. */
  image?: string | null;
};

/** Resolve automatic artwork before taking locks. An explicit picture always wins. */
export const prepareGroupUpdate = async (
  client: Prisma.TransactionClient,
  callerId: number,
  { groupId, name, artKey }: { groupId: number; name?: string; artKey?: string },
): Promise<GroupChanges> => {
  if (artKey) return { name, artKey, artSource: 'user', image: null };
  const group = await client.group.findFirst({
    where: { id: groupId, groupUsers: { some: { userId: callerId } } },
    select: { name: true, artSource: true, archivedAt: true },
  });
  if (!group) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found among your groups.' });
  }
  if (!name || name === group.name || group.artSource === 'user' || group.archivedAt) {
    return { name };
  }
  const art = await matchArt(name, liveLookup(callerId));
  return { name, ...(art ?? seededArt(groupId)) };
};

/** `replacedImage` is the key of a photo the group no longer shows: delete it after the commit. */
export const updateGroupIn = async (
  tx: Prisma.TransactionClient,
  callerId: number,
  groupId: number,
  changes: GroupChanges,
) => {
  await lockMembership(tx, callerId, groupId);
  // A member may have chosen a picture while the automatic lookup was running.
  const [current] = await tx.$queryRaw<
    { name: string; artSource: string | null; image: string | null }[]
  >`SELECT name, "artSource", image FROM "Group" WHERE id = ${groupId} FOR UPDATE`;
  await assertGroupNotArchived(tx, groupId);
  const where = { id: groupId };
  if (changes.artSource !== 'user' && current?.name === changes.name) {
    return { group: await tx.group.findUniqueOrThrow({ where }), replacedImage: null };
  }
  const { name, image } = changes;
  if (image && (await tx.group.count({ where: { image, id: { not: groupId } } }))) {
    // Deleting it from one group would break the other
    throw new TRPCError({ code: 'BAD_REQUEST', message: PHOTO_REFUSED_MESSAGE });
  }
  const group = await tx.group.update({
    where,
    data: changes.artSource !== 'user' && current?.artSource === 'user' ? { name, image } : changes,
  });
  const isReplaced = undefined !== image && current?.image !== image;
  return { group, replacedImage: isReplaced ? current?.image ?? null : null };
};

/** Changes the group's name or picture, for the app and the web. */
export const updateGroup = async (callerId: number, groupId: number, changes: GroupChanges) => {
  const { group, replacedImage } = await db.$transaction((tx) =>
    updateGroupIn(tx, callerId, groupId, changes),
  );
  await deleteImage(replacedImage);
  return group;
};

export const addMembersIn = async (
  tx: Prisma.TransactionClient,
  callerId: number,
  groupId: number,
  ids: number[],
  contacts: Contact[] = [],
) => {
  await lockMembership(tx, callerId, groupId);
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
        email: { in: contacts.map((c) => c.email), mode: 'insensitive' },
        associatedGroups: { some: { groupId } },
      },
      select: { email: true },
    });
    const present = new Set(members.map((m) => tryNormalizeEmail(m.email)));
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
