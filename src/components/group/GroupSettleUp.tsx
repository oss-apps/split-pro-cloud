import { EmptyState } from '~/components/EmptyState';
import { emptyCopy, emptyNotice } from '~/utils/emptyStates';
import React from 'react';
import { type GroupBalance, type User, SplitType } from '@prisma/client';
import { type User as NextUser } from 'next-auth';
import { nanoid } from 'nanoid';
import { toast } from 'sonner';
import { Button } from '../ui/button';
import { AppDrawer, DrawerClose } from '../ui/drawer';
import { FriendBalance } from '../Friend/FirendBalance';
import { REOPEN_AFTER_MS, SettleUpPayment } from '../Friend/SettleUpPayment';
import { api } from '~/utils/api';
import { toAmountText } from '~/utils/amountInput';
import { toFixedNumber } from '~/utils/numbers';
import { parseDateInput } from '~/utils/dates';
import { readSettleUpAmount } from '~/utils/settleUp';
import { type DraftKey, keyForDraft } from '~/utils/draftKey';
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
  const [date, setDate] = React.useState('');
  const [open, setOpen] = React.useState(false);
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
  const { value } = readSettleUpAmount(amount, { currency: balanceToSettle?.currency });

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
    setAmount(toAmountText(toFixedNumber(Math.abs(balance.amount))));
  }

  // With a single balance there is nothing to choose, so open straight on the payment.
  function onOpen() {
    // A payment that is being saved, or that failed, is shown again as it was typed. Not once the
    // balance changed: it may have been saved after all, so start from what is owed now.
    if (
      isSaving ||
      (isFailed.current && selection && balanceToSettle?.amount === selection.amount)
    ) {
      return;
    }
    isFailed.current = false;
    isSaved.current = false;
    setDate('');
    if (1 === balances.length && firstBalance && membersById.has(firstBalance.firendId)) {
      onSelectBalance(firstBalance);
    } else {
      setBalanceToSettle(undefined);
    }
  }

  const utils = api.useUtils();
  // Saving the same payment again after an error reuses its key, so it's recorded once
  const draftKey = React.useRef<DraftKey | null>(null);
  // Save stays on screen while the drawer closes: pressing it again must not pay twice
  const isSaved = React.useRef(false);
  const isFailed = React.useRef(false);
  const reopenTimer = React.useRef<ReturnType<typeof setTimeout>>();
  // Here and not in mutate(), which only calls back for the latest payment: a failure is always shown
  const saveOptions = {
    // Offline it fails at once like any lost connection, instead of waiting unseen
    networkMode: 'always' as const,
    onSuccess: () => {
      draftKey.current = null;
      isFailed.current = false;
      setOpen(false);
      utils.group.invalidate().catch(console.error);
      utils.user.invalidate().catch(console.error);
    },
    onError: (error: { message: string }) => {
      isSaved.current = false;
      isFailed.current = true;
      toast.error(error.message || t('settle.save_failed'));
      // If it was closed while saving, open it again. On phones closing takes 300 ms and ends with
      // onOpenChange(false), which would undo it. Does nothing once the page was left (see `key`).
      reopenTimer.current = setTimeout(() => setOpen(true), REOPEN_AFTER_MS);
    },
  };
  const addGroupExpenseMutation = api.group.addOrEditExpense.useMutation(saveOptions);
  const isSaving = addGroupExpenseMutation.isLoading;

  function saveExpense() {
    if (isSaved.current || !balanceToSettle || !friend || 0 >= value) {
      return;
    }
    isSaved.current = true;
    clearTimeout(reopenTimer.current);

    const payment = {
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
    };
    // With the balance the drawer opened on: a refresh while it's open must not turn a retry into
    // a second payment. Opening it again on the new balance makes the same amount a new payment.
    draftKey.current = keyForDraft(
      draftKey.current,
      JSON.stringify([payment, selection?.amount]),
      nanoid,
    );
    addGroupExpenseMutation.mutate({ ...payment, clientKey: draftKey.current.key });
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

  const saveButton = (className: string, variant?: 'ghost') => (
    <Button
      size="sm"
      variant={variant}
      className={className}
      disabled={0 >= value}
      loading={isSaving}
      onClick={() => saveExpense()}
    >
      {t('common.save')}
    </Button>
  );

  return (
    <AppDrawer
      trigger={
        <Button size="sm" className="gap-1 text-sm lg:w-[180px]" variant="secondary">
          {t('settle.settle_up')}
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      onTriggerClick={onOpen}
      leftAction=""
      title=""
      className="h-[70vh]"
      actionTitle=""
      shouldCloseOnAction
    >
      <fieldset disabled={isSaving} className="min-w-0">
        <div className="flex items-center justify-between px-2">
          <div>
            {balanceToSettle && friend ? backButton('text-brand lg:hidden', 'ghost') : null}
          </div>
          <div className="mb-2 mt-4 text-center">
            {balanceToSettle ? t('settle.settle_up') : t('settle.group_title')}
          </div>
          <div>
            {balanceToSettle && friend ? saveButton('text-brand lg:hidden', 'ghost') : null}
          </div>
        </div>
        {!balanceToSettle || !friend ? (
          balances.length ? (
            <div>
              {selectionChanged ? (
                <p className="px-4 py-2 text-sm text-negative">
                  {emptyNotice(t, 'settle-changed')}
                </p>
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
                    <p className="text-xs text-muted-foreground">{t('settle.left_member_hint')}</p>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState id="settle-group">
              <DrawerClose>
                <Button>{emptyCopy(t, 'settle-group').button}</Button>
              </DrawerClose>
            </EmptyState>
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
          {balanceToSettle && friend ? saveButton('') : null}
        </div>
      </fieldset>
    </AppDrawer>
  );
};
