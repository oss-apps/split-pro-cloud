export type ShareTone = 'lent' | 'owe' | 'none';

/** Which label it is, for translating it. */
export type ShareLabelKind = 'not_involved' | 'lent' | 'owe' | 'no_balance';

export const SHARE_TONE_CLASS: Record<ShareTone, string> = {
  lent: 'text-emerald-500',
  owe: 'text-orange-600',
  none: 'text-gray-500',
};

/**
 * Labels the current user's net amount on an expense: positive means others owe them, negative
 * means they owe. Refunds (negative expenses) flip the sign, so the label must follow the sign
 * rather than who paid. `amount` is always the absolute value. `undefined` means the user is not
 * part of the expense.
 */
export const getNetShareLabel = (net: number | undefined) => {
  if (undefined === net) {
    return {
      label: 'Not involved',
      kind: 'not_involved' as ShareLabelKind,
      tone: 'none' as ShareTone,
      amount: 0,
    };
  }

  if (0 < net) {
    return {
      label: 'You lent',
      kind: 'lent' as ShareLabelKind,
      tone: 'lent' as ShareTone,
      amount: net,
    };
  }

  if (0 > net) {
    return {
      label: 'You owe',
      kind: 'owe' as ShareLabelKind,
      tone: 'owe' as ShareTone,
      amount: -net,
    };
  }

  return {
    label: 'No balance',
    kind: 'no_balance' as ShareLabelKind,
    tone: 'none' as ShareTone,
    amount: 0,
  };
};

/**
 * Labels one participant's share of an expense. `share` is what they owe towards the expense,
 * negative for a refund they get back. `amount` is always the absolute value.
 */
export const getParticipantShareLabel = (share: number, isYou: boolean, name: string) => {
  const verb = 0 > share ? (isYou ? 'get back' : 'gets back') : isYou ? 'owe' : 'owes';

  return { label: `${isYou ? 'You' : name} ${verb}`, amount: Math.abs(share) };
};

type ExpenseWithParticipants = {
  paidBy: number;
  expenseParticipants: { userId: number; amount: number }[];
};

const getParticipantAmount = (expense: ExpenseWithParticipants, userId: number) =>
  expense.expenseParticipants.find((participant) => participant.userId === userId)?.amount ?? 0;

/** The current user's net amount on an expense, or `undefined` when they are not part of it. */
export const getNetForUser = (expense: ExpenseWithParticipants, userId: number) =>
  expense.paidBy === userId ||
  expense.expenseParticipants.some((participant) => participant.userId === userId)
    ? getParticipantAmount(expense, userId)
    : undefined;

/**
 * What an expense moves between the current user and one friend, as their stored balance has it:
 * positive when the friend owes the current user. Balances of an expense go through its payer
 * (`paidBy`, the one who paid the most when several people paid: see ~/utils/multiPayer.ts), so
 * between the two it is the net (participant amount) of whichever of them didn't pay, seen from
 * the current user. When neither of them is that payer, it moves nothing between them.
 *
 * Whether it is lent or owed follows this sign, never who paid: with several payers someone who
 * isn't `paidBy` can be owed (Alice paid 80, Bob 40, 120 split four ways: Alice owes Bob 10).
 */
export const getNetWithFriend = (
  expense: ExpenseWithParticipants,
  userId: number,
  friendId: number,
) => {
  if (expense.paidBy === userId) {
    return 0 - getParticipantAmount(expense, friendId);
  }
  if (expense.paidBy === friendId) {
    return getParticipantAmount(expense, userId);
  }
  return 0;
};

/**
 * Whether the expense moves money between the current user and a friend. The friend page lists
 * only these; its export keeps all.
 */
export const hasShareWithFriend = (
  expense: ExpenseWithParticipants,
  userId: number,
  friendId: number,
) => 0 !== getNetWithFriend(expense, userId, friendId);
