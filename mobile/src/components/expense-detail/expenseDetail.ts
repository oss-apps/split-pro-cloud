import { SplitType } from '@prisma/client';

type DetailUser = { id: number; name: string | null; email: string | null; image: string | null };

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
  | { kind: 'share'; user: DetailUser; isYou: boolean; share: number; net: number };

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
    net: participant.amount,
  }));
};

/**
 * How a share looks from the current user's side: `lent` when that person owes them, `owe` when
 * the current user owes the payer, `none` for everything between other people. It follows what
 * the expense moves between the two (balances go through `paidBy`), from that person's net, never
 * from who paid: with several payers someone who isn't `paidBy` can be owed.
 */
export const getShareTone = (
  line: ParticipantLine,
  paidBy: number,
  userId: number,
): 'lent' | 'owe' | 'none' => {
  if ('received' === line.kind || 0 === line.net) {
    return 'none';
  }

  // You are the payer: their net is what they are owed by you (positive) or owe you (negative).
  if (userId === paidBy && !line.isYou) {
    return 0 > line.net ? 'lent' : 'owe';
  }

  // Your own line, someone else paid: your net is what they owe you (positive) or you owe them.
  if (line.isYou && userId !== paidBy) {
    return 0 < line.net ? 'lent' : 'owe';
  }

  return 'none';
};

/** A deleted expense, or one in an archived group, can't be changed. */
export const canEditExpense = (
  expense: Pick<DetailExpense, 'deletedBy'> & { group?: { archivedAt: Date | null } | null },
) => null === expense.deletedBy && !expense.group?.archivedAt;

/** The server only lets people in the expense delete it. */
export const canDeleteExpense = (
  expense: Pick<DetailExpense, 'deletedBy' | 'expenseParticipants'> & {
    group?: { archivedAt: Date | null } | null;
  },
  userId: number,
) =>
  canEditExpense(expense) &&
  expense.expenseParticipants.some((participant) => userId === participant.userId);

/** The public URL of a receipt, or `undefined` when the app doesn't know where receipts live. */
export const getReceiptUrl = (publicUrl: string | null, fileKey: string | null) =>
  publicUrl && fileKey ? `${publicUrl.replace(/\/+$/, '')}/${fileKey}` : undefined;
