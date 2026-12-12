import { SplitType } from '@prisma/client';
import React from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { type PayerRow, summarizePayers } from '~/utils/payerText';

interface Person {
  id: number;
  name: string | null;
  email: string | null;
}

export interface ActivitySentenceProps {
  expense: {
    name: string;
    splitType: SplitType;
    paidBy: number;
    deletedBy: number | null;
    paidByUser: Person;
    deletedByUser: Person | null;
    group: { name: string } | null;
    /** Who paid what, when several people paid. */
    payers?: PayerRow[] | null;
  };
  userId: number;
}

/**
 * What happened to an expense, for the activity feed. When the current user did it, the
 * sentence is its own "you" branch: most languages conjugate the verb for it ("Tu pagaste").
 */
export const ActivitySentence: React.FC<ActivitySentenceProps> = ({ expense, userId }) => {
  const { t } = useTranslation();

  if (expense.deletedByUser) {
    return (
      <Trans
        t={t}
        i18nKey="activity.deleted_expense"
        values={{ actor: expense.deletedBy === userId ? 'you' : 'other' }}
        components={{
          name: (
            <span className="  font-semibold ">
              {expense.deletedByUser.name ?? expense.deletedByUser.email}
            </span>
          ),
          expense: <span className=" font-semibold ">{expense.name}</span>,
        }}
      />
    );
  }

  const isSettlement = SplitType.SETTLEMENT === expense.splitType;
  const payers = isSettlement ? null : summarizePayers(expense.payers, userId);
  if (payers) {
    return (
      <Trans
        t={t}
        i18nKey={
          1 === payers.count ? 'activity.payers_two_paid_for' : 'activity.payers_many_paid_for'
        }
        values={{ actor: payers.actor, count: payers.count }}
        components={{
          name: <span className="  font-semibold text-foreground">{payers.name}</span>,
          other: <span className="  font-semibold text-foreground">{payers.other}</span>,
          expense: <span className=" font-semibold text-foreground">{expense.name}</span>,
        }}
      />
    );
  }

  const settledKey = expense.group ? 'activity.settled_up_in' : 'activity.settled_up';

  return (
    <Trans
      t={t}
      i18nKey={isSettlement ? settledKey : 'activity.paid_for'}
      values={{ actor: expense.paidBy === userId ? 'you' : 'other' }}
      components={{
        name: (
          <span className="  font-semibold text-foreground">
            {expense.paidByUser.name ?? expense.paidByUser.email}
          </span>
        ),
        group: <span className=" font-semibold text-foreground">{expense.group?.name}</span>,
        expense: <span className=" font-semibold text-foreground">{expense.name}</span>,
      }}
    />
  );
};
