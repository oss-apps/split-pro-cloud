import { getKnownUserIds } from '~/server/api/services/accessControl';
import { canViewExpense } from '~/server/api/services/accessControl';
import { db } from '~/server/db';

import { ApiError } from '../errors';
import { expenseInclude } from '../serialize';

/**
 * The visibility rules of the app, as the API applies them. Anything the caller can't see is
 * "not found", never "forbidden", so ids from other accounts reveal nothing.
 */

/**
 * People the caller knows, as in the app: friends and anyone they have a balance with (the friends
 * list), plus, unless `friendsOnly`, everyone in their groups. Never the caller, never deleted
 * accounts.
 */
export const getKnownPeople = async (userId: number, { friendsOnly = false } = {}) => {
  const [friendships, balances, groupUsers] = await Promise.all([
    db.friendship.findMany({ where: { userId }, select: { friendId: true } }),
    db.balance.findMany({ where: { userId }, select: { friendId: true }, distinct: ['friendId'] }),
    friendsOnly
      ? Promise.resolve([])
      : db.groupUser.findMany({
          where: { group: { groupUsers: { some: { userId } } } },
          select: { userId: true },
        }),
  ]);
  const ids = new Set([
    ...friendships.map((row) => row.friendId),
    ...balances.map((row) => row.friendId),
    ...groupUsers.map((row) => row.userId),
  ]);
  ids.delete(userId);
  return db.user.findMany({
    where: { id: { in: [...ids] }, deletedAt: null },
    select: { id: true, name: true, email: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
};

/** The group, if the caller is a member. */
export const requireGroupMembership = async (userId: number, groupId: number) => {
  const group = await db.group.findFirst({
    where: { id: groupId, groupUsers: { some: { userId } } },
    include: {
      groupUsers: {
        include: { user: { select: { id: true, name: true, email: true, deletedAt: true } } },
      },
    },
  });
  if (!group) {
    throw new ApiError(
      'not_found',
      `No group with id ${groupId} among your groups. list_groups (GET /groups) gives the ids you can use.`,
    );
  }
  return group;
};

/** Throws unless the caller knows this person (a friend, a balance, or a shared group). */
export const requireKnownPerson = async (userId: number, personId: number) => {
  const known = await getKnownUserIds(userId, [personId]);
  if (!known.has(personId) || personId === userId) {
    throw new ApiError(
      'not_found',
      `No person with id ${personId} among the people you know. find_people (GET /people?query=…) gives the ids you can use.`,
    );
  }
};

/** An expense the caller can see (payer, participant or current group member). */
export const requireVisibleExpense = async (userId: number, expenseId: string) => {
  const expense = await db.expense.findUnique({
    where: { id: expenseId },
    include: expenseInclude,
  });
  if (!expense || !(await canViewExpense(userId, expense))) {
    throw new ApiError(
      'not_found',
      `No expense with id "${expenseId}" that you can see. list_expenses (GET /expenses) gives the ids you can use.`,
    );
  }
  return expense;
};

/**
 * An expense the caller may change: like the app, only its participants can. Others who can see
 * it (members of its group) get `forbidden`.
 */
export const requireEditableExpense = async (userId: number, expenseId: string) => {
  const expense = await requireVisibleExpense(userId, expenseId);
  if (!expense.expenseParticipants.some((row) => row.userId === userId)) {
    throw new ApiError(
      'forbidden',
      'Only the people in an expense can change or delete it, and you are not part of this one.',
    );
  }
  return expense;
};
