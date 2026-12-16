import { PaidStamp } from '../Friend/PaidStamp';
import { type PaidReceipt } from '~/utils/explanation';
import React from 'react';
import { type GroupBalance, type User, SplitType } from '@prisma/client';
import { type User as NextUser } from 'next-auth';
import { toast } from 'sonner';
import { Button } from '../ui/button';
import { AppDrawer, DrawerClose } from '../ui/drawer';
import { FriendBalance } from '../Friend/FirendBalance';
import { SettleUpPayment } from '../Friend/SettleUpPayment';
import { api } from '~/utils/api';
import { toInteger, toFixedNumber } from '~/utils/numbers';
import { parseDateInput } from '~/utils/dates';
import { useTranslation } from 'react-i18next';

/**
 * Records a payment between the current user and one member, inside this group only.
 */
export const GroupSettleUp: React.FC<{
  groupId: number;
  currentUser: NextUser;
  groupBalances: GroupBalance[];
  members: User[];
}> = ({ groupId, currentUser, groupBalances, members }) => {
  const { t } = useTranslation();
  const membersById = new Map(members.map((member) => [member.id, member]));
  const balances = groupBalances
    .filter((b) => b.userId === currentUser.id && 0 !== b.amount)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const [firstBalance] = balances;

  // Keep only what was picked, so what is shown and paid always comes from the latest balances.
  const [selection, setSelection] = React.useState<
    Pick<GroupBalance, 'firendId' | 'currency' | 'amount'> | undefined
  >();
  const [amount, setAmount] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [receipt, setReceipt] = React.useState<PaidReceipt>();
  const [date, setDate] = React.useState('');
  const [selectionChanged, setSelectionChanged] = React.useState(false);

  const currentBalance = selection
    ? balances.find((b) => b.firendId === selection.firendId && b.currency === selection.currency)
    : undefined;
  // A balance that is gone or now goes the other way is never paid with the old direction.
  const isStale =
    !!selection &&
    (!currentBalance || Math.sign(currentBalance.amount) !== Math.sign(selection.amount));
  const balanceToSettle = isStale ? undefined : currentBalance;
  const friend = balanceToSettle ? membersById.get(balanceToSettle.firendId) : undefined;
  const isCurrentUserPaying = (balanceToSettle?.amount ?? 0) < 0;

  React.useEffect(() => {
    if (isStale) {
      setSelection(undefined);
      setAmount('');
      setSelectionChanged(true);
    }
  }, [isStale]);

  function setBalanceToSettle(balance: GroupBalance | undefined) {
    setSelection(balance);
    setSelectionChanged(false);
  }

  function onSelectBalance(balance: GroupBalance) {
    setBalanceToSettle(balance);
    setAmount(toFixedNumber(Math.abs(balance.amount)).toString());
  }

  // With a single balance there is nothing to choose, so open straight on the payment.
  function onOpen() {
    setReceipt(undefined);
    setDate('');
    if (1 === balances.length && firstBalance && membersById.has(firstBalance.firendId)) {
      onSelectBalance(firstBalance);
    } else {
      setBalanceToSettle(undefined);
    }
  }

  const addGroupExpenseMutation = api.group.addOrEditExpense.useMutation();
  const utils = api.useUtils();

  function saveExpense() {
    if (
      !balanceToSettle ||
      !friend ||
      !amount ||
      !(parseFloat(amount) > 0) ||
      addGroupExpenseMutation.isLoading
    ) {
      return;
    }

    const value = parseFloat(amount);
    addGroupExpenseMutation.mutate(
      {
        groupId,
        name: 'Settle up',
        currency: balanceToSettle.currency,
        amount: value,
        splitType: SplitType.SETTLEMENT,
        participants: [
          { userId: currentUser.id, amount: isCurrentUserPaying ? value : -value },
          { userId: friend.id, amount: isCurrentUserPaying ? -value : value },
        ],
        paidBy: isCurrentUserPaying ? currentUser.id : friend.id,
        category: 'general',
        expenseDate: parseDateInput(date),
      },
      {
        onSuccess: () => {
          setReceipt({
            name: friend.name ?? friend.email ?? t('explanation.deleted'),
            cents: toInteger(value),
            paying: isCurrentUserPaying,
            currency: balanceToSettle.currency,
          });
          utils.group.invalidate().catch(console.error);
          utils.user.invalidate().catch(console.error);
        },
        onError: (error) => {
          toast.error(error.message || t('settle.save_failed'));
        },
      },
    );
  }

  const backButton = (className: string, variant: 'ghost' | 'secondary') =>
    1 < balances.length ? (
      <Button
        size="sm"
        variant={variant}
        className={className}
        onClick={() => setBalanceToSettle(undefined)}
      >
        {t('common.back')}
      </Button>
    ) : (
      <DrawerClose>
        <Button size="sm" variant={variant} className={className}>
          {t('common.back')}
        </Button>
      </DrawerClose>
    );

  return (
    <AppDrawer
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" className="gap-1 text-sm lg:w-[180px]" variant="secondary">
          {t('settle.settle_up')}
        </Button>
      }
      onTriggerClick={onOpen}
      leftAction=""
      title=""
      className="h-[70vh]"
      actionTitle=""
      shouldCloseOnAction
    >
      {receipt ? (
        <PaidStamp receipt={receipt} done={() => setOpen(false)} />
      ) : (
        <div>
          <div className="flex items-center justify-between px-2">
            <div>
              {balanceToSettle && friend ? backButton('text-brand lg:hidden', 'ghost') : null}
            </div>
            <div className="mb-2 mt-4 text-center">
              {balanceToSettle ? t('settle.settle_up') : t('settle.group_title')}
            </div>
            {balanceToSettle && friend ? (
              <Button
                size="sm"
                variant="ghost"
                className=" mx-auto text-brand lg:hidden"
                disabled={addGroupExpenseMutation.isLoading}
                onClick={saveExpense}
              >
                {t('common.save')}
              </Button>
            ) : (
              <div></div>
            )}
          </div>
          {!balanceToSettle || !friend ? (
            balances.length ? (
              <div>
                {selectionChanged ? (
                  <p className="px-4 py-2 text-sm text-negative">{t('settle.changed_member')}</p>
                ) : null}
                {balances.map((b) => {
                  const member = membersById.get(b.firendId);

                  return member ? (
                    <div
                      key={`${b.firendId}-${b.currency}`}
                      onClick={() => onSelectBalance(b)}
                      className="cursor-pointer px-4 py-2"
                    >
                      <FriendBalance user={member} balance={b} />
                    </div>
                  ) : (
                    <div key={`${b.firendId}-${b.currency}`} className="px-4 py-2 opacity-50">
                      <p className="text-sm">{t('settle.left_member')}</p>
                      <p className="text-xs text-muted-foreground">
                        {t('settle.left_member_hint')}
                      </p>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-10 text-center text-muted-foreground">{t('settle.group_settled')}</p>
            )
          ) : (
            <div className="mt-10">
              <SettleUpPayment
                currentUser={currentUser}
                friend={friend}
                isCurrentUserPaying={isCurrentUserPaying}
                currency={balanceToSettle.currency}
                amount={amount}
                onAmountChange={setAmount}
                date={date}
                onDateChange={setDate}
              />
            </div>
          )}
          <div className="mt-8 hidden items-center justify-center gap-4 px-2 lg:flex">
            <div>{balanceToSettle && friend ? backButton('', 'secondary') : null}</div>
            {balanceToSettle && friend ? (
              <Button
                size="sm"
                className=" mx-auto "
                disabled={addGroupExpenseMutation.isLoading}
                onClick={saveExpense}
              >
                {t('common.save')}
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </AppDrawer>
  );
};
