import { type TFunction } from 'i18next';

import { orderPayers } from './multiPayer';

/** A participant row with what they paid (null unless several people paid) and their name. */
export type PayerRow = {
  userId: number;
  /** What they are owed (positive) or owe (negative) on the expense. */
  amount: number;
  paid: number | null;
  user: { name: string | null; email: string | null };
};

export type PayersSummary = {
  /** `you` when the current user is one of the payers: they are named first, as "You". */
  actor: 'you' | 'other';
  /** The first payer named after "You", or the primary payer (who paid the most). */
  name: string;
  /** With two payers: the other one. */
  other: string;
  /** How many payers there are besides the one named first. */
  count: number;
};

const nameOf = (user: PayerRow['user']) => user.name ?? user.email ?? '';

/**
 * How to name the payers of an expense several people paid: "You and Bob", "Alice and Bob" or
 * "Alice and 2 others", the one who paid the most first. Null when one person paid it all.
 */
export const summarizePayers = (
  rows: PayerRow[] | null | undefined,
  currentUserId: number,
): PayersSummary | null => {
  const payers = orderPayers(rows ?? []);
  if (2 > payers.length) {
    return null;
  }

  const isYou = payers.some((payer) => payer.userId === currentUserId);
  const others = payers.filter((payer) => payer.userId !== currentUserId);
  return {
    actor: isYou ? 'you' : 'other',
    name: nameOf(others[0]!.user),
    other: nameOf(others[1]?.user ?? others[0]!.user),
    count: payers.length - 1,
  };
};

/** "Alice and Bob paid USD 120.00", "You and 2 others paid USD 120.00", or null for one payer. */
export const translatePayersPaid = (
  t: TFunction,
  rows: PayerRow[] | null | undefined,
  currentUserId: number,
  amount: string,
) => {
  const summary = summarizePayers(rows, currentUserId);
  if (!summary) {
    return null;
  }
  return 1 === summary.count
    ? t('expense.payers_two', { ...summary, amount })
    : t('expense.payers_many', { ...summary, amount });
};
