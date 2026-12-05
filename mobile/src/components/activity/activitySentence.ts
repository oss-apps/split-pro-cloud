export interface ActivitySentenceExpense {
  splitType: string;
  paidBy: number;
  deletedBy: number | null;
  group: { name: string } | null;
}

/**
 * The message for an activity line. When the current user did it, the line is its own "you"
 * sentence: most languages conjugate the verb for it ("Tu pagaste", not "Tu pagou").
 */
export const activitySentenceKey = (expense: ActivitySentenceExpense, currentUserId: number) => {
  if (null !== expense.deletedBy) {
    return expense.deletedBy === currentUserId ? 'activity.you_deleted' : 'activity.deleted';
  }

  const you = expense.paidBy === currentUserId;
  if ('SETTLEMENT' !== expense.splitType) {
    return you ? 'activity.you_paid_for' : 'activity.paid_for';
  }

  if (expense.group) {
    return you ? 'activity.you_settled_up_in' : 'activity.settled_up_in';
  }

  return you ? 'activity.you_settled_up' : 'activity.settled_up';
};
