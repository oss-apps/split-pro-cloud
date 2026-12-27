import { SplitType } from '@prisma/client';

export type DetailUser = {
  id: number;
  name: string | null;
  email: string | null;
  /** Missing while it isn't known yet whether they have a photo. */
  image?: string | null;
};

type DetailExpense = {
  amount: number;
  paidBy: number;
  splitType: SplitType;
  deletedBy: number | null;
  /** `paid` is what each person paid when several people paid, else null. */
  expenseParticipants: {
    userId: number;
    amount: number;
    paid?: number | null;
    user: DetailUser;
  }[];
};

/**
 * A line under "X paid": who received a settlement, or what each person owes (`share` in cents,
 * negative for a refund they get back). Like the web's ExpensePage.
 */
export type ParticipantLine =
  | { kind: 'received'; user: DetailUser; isYou: boolean; amount: number }
  | { kind: 'share'; user: DetailUser; isYou: boolean; share: number };

export const getParticipantLines = (expense: DetailExpense, userId: number): ParticipantLine[] => {
  if (SplitType.SETTLEMENT === expense.splitType) {
    return expense.expenseParticipants
      .filter((participant) => participant.userId !== expense.paidBy)
      .map((participant) => ({
        kind: 'received',
        user: participant.user,
        isYou: userId === participant.userId,
        amount: expense.amount,
      }));
  }

  return expense.expenseParticipants.map((participant) => ({
    kind: 'share',
    user: participant.user,
    isYou: userId === participant.userId,
    // What they owe: what they paid (all of it for the only payer) minus their amount.
    share:
      (participant.paid ?? (expense.paidBy === participant.userId ? expense.amount : 0)) -
      participant.amount,
  }));
};

/**
 * The server's rule for editing or deleting an expense: only the people in it can, unless it was
 * deleted already or its group is archived.
 */
export const canChangeExpense = (
  expense: {
    deletedBy: number | null;
    expenseParticipants: { userId: number }[];
    group?: { archivedAt: Date | null } | null;
  },
  userId: number,
) =>
  null === expense.deletedBy &&
  !expense.group?.archivedAt &&
  expense.expenseParticipants.some((participant) => userId === participant.userId);

/** The public URL of a receipt, or `undefined` when the app doesn't know where receipts live. */
export const getReceiptUrl = (publicUrl: string | null, fileKey: string | null) =>
  publicUrl && fileKey ? `${publicUrl.replace(/\/+$/, '')}/${fileKey}` : undefined;
