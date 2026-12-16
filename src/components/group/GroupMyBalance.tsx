import { ChevronRight } from 'lucide-react';
import { BalanceExplanation } from '../Friend/BalanceExplanation';
import { type GroupBalance, type User } from '@prisma/client';
import React from 'react';
import { toUIString } from '~/utils/numbers';
import { useTranslation } from 'react-i18next';

type GroupMyBalanceProps = {
  groupId: number;
  userId: number;
  groupBalances: GroupBalance[];
  users: User[];
};

const GroupMyBalance: React.FC<GroupMyBalanceProps> = ({
  groupId,
  userId,
  groupBalances,
  users,
}) => {
  const { t } = useTranslation();
  const mine = groupBalances.filter((row) => row.userId === userId && row.amount !== 0);
  const totals = new Map<string, bigint>();
  for (const row of mine)
    totals.set(row.currency, (totals.get(row.currency) ?? 0n) + BigInt(row.amount));
  if (!mine.length) return null;
  return (
    <div className="space-y-2">
      {[...totals].map(([currency, amount]) => (
        <BalanceExplanation
          key={currency}
          groupId={groupId}
          currency={currency}
          className="flex w-full !justify-between rounded-2xl bg-muted/50 p-4"
        >
          <span className="text-left">
            {t(
              amount < 0n ? 'balances.you_owe' : amount > 0n ? 'balances.you_get' : 'nav.balances',
            )}
            <span
              className={`block text-2xl font-semibold ${amount < 0n ? 'text-negative' : amount > 0n ? 'text-positive' : ''}`}
            >
              {currency} {toUIString(Number(amount))}
            </span>
          </span>
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </BalanceExplanation>
      ))}
      {mine.map(({ firendId, currency, amount }) => {
        const member = users.find((user) => user.id === firendId);
        return (
          <BalanceExplanation
            key={`${firendId}-${currency}`}
            groupId={groupId}
            friendId={firendId}
            currency={currency}
            className="flex min-h-11 w-full !justify-start px-4"
          >
            <span className="flex-1 text-left">
              {member?.name ?? member?.email ?? t('explanation.deleted')}
            </span>
            <span className={amount < 0 ? 'text-negative' : 'text-positive'}>
              {amount < 0 ? '−' : '+'}
              {currency} {toUIString(amount)}
            </span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </BalanceExplanation>
        );
      })}
    </div>
  );
};
export default GroupMyBalance;
