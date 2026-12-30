import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import { NOTE_LIMIT_MESSAGE } from '~/lib/constants';
import { db } from '~/server/db';
import { RateLimitedError, consumeRateLimit } from '~/server/rateLimit';

import { assertGroupNotArchived } from './groupArchiveGuard';

const NOTE_ADD_RULE = { name: 'expense-note-add:1h', limit: 60, windowSeconds: 60 * 60 };

/** An expense's notes for its details: oldest first, with who wrote each. */
export const notesInclude = {
  orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  include: { createdBy: { select: { id: true, name: true, email: true, image: true } } },
} satisfies Prisma.Expense$expenseNotesArgs;

/**
 * Whether the person can edit the expense, as the edit form's checks decide it: they are in it and,
 * for a group's expense, still in the group.
 */
const isEditor = async (tx: Prisma.TransactionClient, userId: number, expenseId: string) =>
  0 <
  (await tx.expense.count({
    where: {
      id: expenseId,
      expenseParticipants: { some: { userId } },
      OR: [{ groupId: null }, { group: { groupUsers: { some: { userId } } } }],
    },
  }));

/** Whether they can add notes and delete their own. */
export const canAddNote = async (
  userId: number,
  expense: { id: string; deletedAt: Date | null; group: { archivedAt: Date | null } | null },
) => !expense.deletedAt && !expense.group?.archivedAt && (await isEditor(db, userId, expense.id));

/**
 * Only people who can edit the expense change its notes, their own included. The notes of a deleted
 * expense or an archived group stay as they are, like the expense.
 */
const assertCanChangeNotes = async (
  tx: Prisma.TransactionClient,
  userId: number,
  expenseId: string,
) => {
  // The same answer for an expense that doesn't exist, so ids reveal nothing
  if (!(await isEditor(tx, userId, expenseId))) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: "You can't add or delete notes on this expense",
    });
  }
  const expense = await tx.expense.findUniqueOrThrow({ where: { id: expenseId } });
  if (expense.deletedAt) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Deleted expenses cannot be edited' });
  }
  await assertGroupNotArchived(tx, expense.groupId);
};

export const addExpenseNote = async (userId: number, expenseId: string, note: string) => {
  const limit = await consumeRateLimit(NOTE_ADD_RULE, String(userId));
  if (!limit.allowed) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: NOTE_LIMIT_MESSAGE,
      cause: new RateLimitedError(limit.retryAfterSeconds),
    });
  }
  return db.$transaction(async (tx) => {
    await assertCanChangeNotes(tx, userId, expenseId);
    const { id } = await tx.expenseNote.create({ data: { expenseId, note, createdById: userId } });
    return { id };
  });
};

/** Only your own. */
export const deleteExpenseNote = (userId: number, noteId: string) =>
  db.$transaction(async (tx) => {
    const note = await tx.expenseNote.findFirst({ where: { id: noteId, createdById: userId } });
    if (!note) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Note not found' });
    }
    await assertCanChangeNotes(tx, userId, note.expenseId);
    await tx.expenseNote.deleteMany({ where: { id: noteId } });
  });
