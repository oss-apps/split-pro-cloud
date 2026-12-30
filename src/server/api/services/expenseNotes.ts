import { type Prisma } from '@prisma/client';
import { TRPCError } from '@trpc/server';

import { db } from '~/server/db';

import { assertGroupNotArchived } from './groupArchiveGuard';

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

export const canAddNote = async (
  userId: number,
  expense: { id: string; deletedAt: Date | null; group: { archivedAt: Date | null } | null },
) => !expense.deletedAt && !expense.group?.archivedAt && (await isEditor(db, userId, expense.id));

/** The notes of a deleted expense or an archived group stay as they are, like the expense. */
const assertNotesOpen = async (
  tx: Prisma.TransactionClient,
  expense: { deletedAt: Date | null; groupId: number | null },
) => {
  if (expense.deletedAt) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Deleted expenses cannot be edited' });
  }
  await assertGroupNotArchived(tx, expense.groupId);
};

export const addExpenseNote = (userId: number, expenseId: string, note: string) =>
  db.$transaction(async (tx) => {
    // The same answer for an expense that doesn't exist, so ids reveal nothing
    if (!(await isEditor(tx, userId, expenseId))) {
      throw new TRPCError({ code: 'FORBIDDEN', message: "You can't add notes to this expense" });
    }
    await assertNotesOpen(tx, await tx.expense.findUniqueOrThrow({ where: { id: expenseId } }));
    const { id } = await tx.expenseNote.create({ data: { expenseId, note, createdById: userId } });
    return { id };
  });

/** Only your own. */
export const deleteExpenseNote = (userId: number, noteId: string) =>
  db.$transaction(async (tx) => {
    const note = await tx.expenseNote.findFirst({
      where: { id: noteId, createdById: userId },
      include: { expense: true },
    });
    if (!note) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Note not found' });
    }
    await assertNotesOpen(tx, note.expense);
    await tx.expenseNote.deleteMany({ where: { id: noteId } });
  });
