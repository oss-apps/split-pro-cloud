import { type User } from '@prisma/client';
import { UserAvatar } from '../ui/avatar';
import clsx from 'clsx';
import { toUIString } from '~/utils/numbers';
import { useTranslation } from 'react-i18next';

export const FriendBalance: React.FC<{
  user: User;
  balance: { amount: number; currency: string };
}> = ({ user, balance }) => {
  const { t } = useTranslation();
  const isPositive = balance.amount > 0;

  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-3">
        <UserAvatar user={user} size={30} />
        <div className=" text-foreground">{user.name}</div>
      </div>
      <div>
        <div
          className={clsx('text-right text-xs', isPositive ? 'text-green-500' : 'text-orange-600')}
        >
          {isPositive ? t('balances.you_get_short') : t('balances.you_owe_short')}
        </div>
        <div className={`${isPositive ? 'text-green-500' : 'text-orange-600'} flex text-right`}>
          {balance.currency} {toUIString(balance.amount)}
        </div>
      </div>
    </div>
  );
};
