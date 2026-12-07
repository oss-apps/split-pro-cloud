import { type TFunction } from 'i18next';

import { type PayerRow, summarizePayers } from '~/utils/payerText';

/**
 * "You and Bob paid EUR 120.00", "Alice and Bob paid …" or "Alice and 2 others paid …", who paid
 * the most first, like the web. Null when one person paid it all.
 */
export const formatPayersPaid = (
  t: TFunction,
  rows: PayerRow[] | null | undefined,
  currentUserId: number,
  amount: string,
) => {
  const summary = summarizePayers(rows, currentUserId);
  if (!summary) {
    return null;
  }
  if (1 === summary.count) {
    return 'you' === summary.actor
      ? t('balances.expense.you_and_paid', { name: summary.name, amount })
      : t('balances.expense.two_paid', { name: summary.name, other: summary.other, amount });
  }
  return 'you' === summary.actor
    ? t('balances.expense.you_and_others_paid', { count: summary.count, amount })
    : t('balances.expense.others_paid', { name: summary.name, count: summary.count, amount });
};

/**
 * The activity line for an expense several people paid, as a key and values for `<Trans>`, or
 * null when one person paid it all.
 */
export const payersActivitySentence = (
  rows: PayerRow[] | null | undefined,
  currentUserId: number,
) => {
  const summary = summarizePayers(rows, currentUserId);
  if (!summary) {
    return null;
  }
  const values = { name: summary.name, other: summary.other, count: summary.count };
  if (1 === summary.count) {
    return {
      key: 'you' === summary.actor ? 'activity.you_and_paid_for' : 'activity.two_paid_for',
      values,
    } as const;
  }
  return {
    key: 'you' === summary.actor ? 'activity.you_and_others_paid_for' : 'activity.others_paid_for',
    values,
  } as const;
};
