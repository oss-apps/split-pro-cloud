import { EmptyState } from '~/components/EmptyState';
import { emptyCopy, emptyNotice } from '~/utils/emptyStates';
import React from 'react';
import { ArrowLeftRight } from 'lucide-react';
import clsx from 'clsx';
import { nanoid } from 'nanoid';
import { Button } from '../ui/button';
import { AppDrawer, DrawerClose } from '../ui/drawer';
import { type User } from '@prisma/client';
import { type User as NextUser } from 'next-auth';
import { FriendBalance } from './FirendBalance';
import { REOPEN_AFTER_MS, SettleUpPayment } from './SettleUpPayment';
import { api } from '~/utils/api';
import { toast } from 'sonner';
import { toFixedNumber, toUIString } from '~/utils/numbers';
import {
  type SettleUpDestination,
  type SettleUpSelection,
  buildSettleUpPayment,
  getDefaultSelection,
  getSettleUpDestinations,
  getSettleableCurrencies,
  readSettleUpAmount,
  resolveSelection,
} from '~/utils/settleUp';
import { toAmountText } from '~/utils/amountInput';
import { parseDateInput } from '~/utils/dates';
import { type DraftKey, keyForDraft } from '~/utils/draftKey';
import { type TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { translateMessage } from '~/utils/i18nMessages';

export const describeAmount = (t: TFunction, amount: number, currency: string) =>
  0 === amount
    ? t('settle.settled')
    : t(0 < amount ? 'settle.you_get_amount' : 'settle.you_owe_amount', {
        amount: `${currency} ${toUIString(amount)}`,
      });

export const SettleUp: React.FC<{
  friend: User;
  currentUser: NextUser;
  triggerRef: React.Ref<HTMLButtonElement>;
}> = ({ friend, currentUser, triggerRef }) => {
  const { t, i18n } = useTranslation();
  const breakdownQuery = api.user.getBalanceBreakdownWithFriend.useQuery({ friendId: friend.id });
  const currencies = getSettleableCurrencies(breakdownQuery.data ?? []);

  // Keep only ids, so what is shown and paid always comes from the latest balances.
  const [currency, setCurrency] = React.useState<string | undefined>();
  const [selection, setSelection] = React.useState<SettleUpSelection | undefined>();
  const [amount, setAmount] = React.useState('');
  const [date, setDate] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [selectionChanged, setSelectionChanged] = React.useState(false);

  const breakdown = currencies.find((b) => b.currency === currency);
  const destinations = breakdown ? getSettleUpDestinations(breakdown) : [];
  const resolved = resolveSelection(destinations, selection);
  const selectedDestination = 'ok' === resolved.status ? resolved.destination : undefined;
  // With only "All balances" there is nothing to choose, unless that choice was dropped.
  const showDestinations = destinations.some((d) => 'all' !== d.id) || !selectedDestination;
  const { value } = readSettleUpAmount(amount, { currency });
  const canSave = !!breakdown && !!selectedDestination && 0 < value;

  // Balances can change while the drawer is open. Never pay a different destination than the one
  // that was picked: drop the choice and ask again.
  React.useEffect(() => {
    if ('stale' === resolved.status) {
      setSelection(undefined);
      setAmount('');
      setSelectionChanged(true);
    }
  }, [resolved.status]);

  function selectDestination(destination: SettleUpDestination | SettleUpSelection | undefined) {
    setSelection(destination ? { id: destination.id, amount: destination.amount } : undefined);
    setAmount(destination ? toAmountText(toFixedNumber(Math.abs(destination.amount))) : '');
    setSelectionChanged(false);
  }

  function onSelectCurrency(currencyBreakdown: (typeof currencies)[number]) {
    setCurrency(currencyBreakdown.currency);
    selectDestination(getDefaultSelection(getSettleUpDestinations(currencyBreakdown)));
  }

  function clearCurrency() {
    setCurrency(undefined);
    selectDestination(undefined);
  }

  // The drawer stays mounted, so start every visit from the latest balances.
  function onOpen() {
    // A payment that is being saved, or that failed, is shown again as it was typed. Not once the
    // balance changed: it may have been saved after all, so start from what is owed now.
    if (
      isSaving ||
      (isFailed.current && selection && selectedDestination?.amount === selection.amount)
    ) {
      return;
    }
    isFailed.current = false;
    isSaved.current = false;
    setDate('');
    const [onlyCurrency] = currencies;
    if (1 === currencies.length && onlyCurrency) {
      onSelectCurrency(onlyCurrency);
    } else {
      clearCurrency();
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
      utils.user.invalidate().catch(console.error);
      utils.group.invalidate().catch(console.error);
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
  const addExpenseMutation = api.user.addOrEditExpense.useMutation(saveOptions);
  const addGroupExpenseMutation = api.group.addOrEditExpense.useMutation(saveOptions);
  const isSaving = addExpenseMutation.isLoading || addGroupExpenseMutation.isLoading;

  function saveExpense() {
    if (isSaved.current || !canSave || !breakdown || !selectedDestination) {
      return;
    }
    isSaved.current = true;
    clearTimeout(reopenTimer.current);

    // All balances is a personal payment. Paying the whole total also clears every group, which
    // the server records so the payment can be undone.
    const settlement = buildSettleUpPayment({
      destination: selectedDestination,
      currency: breakdown.currency,
      value,
      currentUserId: currentUser.id,
      friendId: friend.id,
      expenseDate: parseDateInput(date),
    });
    // With the balance the drawer opened on: a refresh while it's open must not turn a retry into
    // a second payment. Opening it again on the new balance makes the same amount a new payment.
    draftKey.current = keyForDraft(
      draftKey.current,
      JSON.stringify([settlement, selection?.amount]),
      nanoid,
    );
    const clientKey = draftKey.current.key;
    if ('group' === settlement.kind) {
      addGroupExpenseMutation.mutate({ ...settlement.payment, clientKey });
    } else {
      addExpenseMutation.mutate({ ...settlement.payment, clientKey });
    }
  }

  const backButton = (className: string, variant: 'ghost' | 'secondary') =>
    1 < currencies.length ? (
      <Button size="sm" variant={variant} className={className} onClick={clearCurrency}>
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
      disabled={!canSave}
      loading={isSaving}
      onClick={() => saveExpense()}
    >
      {t('common.save')}
    </Button>
  );

  return (
    <>
      <AppDrawer
        trigger={
          <Button
            ref={triggerRef}
            size="icon"
            variant="ghost"
            className="h-11 w-11 rounded-full hover:bg-accent"
            aria-label={t('settle.settle_up')}
            title={t('settle.settle_up')}
            disabled={!currencies.length}
          >
            <ArrowLeftRight size={20} />
          </Button>
        }
        open={open}
        onOpenChange={setOpen}
        disableTrigger={!currencies.length}
        onTriggerClick={onOpen}
        leftAction={''}
        leftActionOnClick={clearCurrency}
        title=""
        className="h-[70vh]"
        actionTitle=""
        shouldCloseOnAction
      >
        <fieldset disabled={isSaving} className="min-w-0">
          <div className="flex items-center justify-between px-2">
            <div>{breakdown ? backButton(' text-brand lg:hidden', 'ghost') : <div></div>}</div>
            <div className="mb-2 mt-4 text-center">
              {breakdown ? t('settle.settle_up') : t('add.select_currency')}
            </div>
            <div>{breakdown ? saveButton('text-brand lg:hidden', 'ghost') : null}</div>
          </div>
          {breakdownQuery.isError && !breakdownQuery.data ? (
            <EmptyState id="settle-error" onAction={() => void breakdownQuery.refetch()} />
          ) : !currencies.length && breakdownQuery.data ? (
            <EmptyState id="settle-friend" values={{ name: friend.name ?? friend.email ?? '' }}>
              <DrawerClose>
                <Button>{emptyCopy(t, 'settle-friend').button}</Button>
              </DrawerClose>
            </EmptyState>
          ) : !breakdown ? (
            <div>
              {selectionChanged ? (
                <p className="px-4 py-2 text-sm text-negative">
                  {emptyNotice(t, 'settle-changed')}
                </p>
              ) : null}
              {currencies.map((b) => (
                <div
                  key={b.currency}
                  onClick={() => onSelectCurrency(b)}
                  className="cursor-pointer px-4 py-2"
                >
                  {0 === b.total ? (
                    <div className="flex items-center justify-between">
                      <p className="text-foreground">{b.currency}</p>
                      <p className="text-right text-xs text-muted-foreground">
                        {emptyNotice(t, 'settle-offset')}
                      </p>
                    </div>
                  ) : (
                    <FriendBalance
                      user={friend}
                      balance={{ amount: b.total, currency: b.currency }}
                    />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div
              className={clsx(
                'flex flex-col items-center gap-6',
                showDestinations ? 'mt-6' : 'mt-10',
              )}
            >
              {showDestinations ? (
                <div className="w-full px-2">
                  <p className="mb-2 text-sm text-muted-foreground">
                    {t('settle.destination_title')}
                  </p>
                  <div className="flex flex-col gap-2">
                    {destinations.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        disabled={d.disabled}
                        onClick={() => selectDestination(d)}
                        className={clsx(
                          'flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-left',
                          selectedDestination?.id === d.id ? 'border-primary' : 'border-border',
                          d.disabled && 'opacity-50',
                        )}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm">
                            {translateMessage(t, d.label, i18n.language)}
                          </p>
                          {d.hint ? (
                            <p className="text-xs text-muted-foreground">
                              {d.disabled
                                ? emptyNotice(t, 'settle-disabled')
                                : translateMessage(t, d.hint, i18n.language)}
                            </p>
                          ) : null}
                        </div>
                        <div
                          className={clsx(
                            'shrink-0 text-right text-sm',
                            0 < d.amount ? 'text-positive' : 'text-negative',
                          )}
                        >
                          {describeAmount(t, d.amount, breakdown.currency)}
                        </div>
                      </button>
                    ))}
                  </div>
                  {0 !== breakdown.nonGroup ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {t('settle.outside_groups', {
                        amount: describeAmount(t, breakdown.nonGroup, breakdown.currency),
                      })}
                    </p>
                  ) : null}
                  {selectionChanged ? (
                    <p className="mt-2 text-sm text-negative">{emptyNotice(t, 'settle-changed')}</p>
                  ) : null}
                </div>
              ) : null}
              {selectedDestination ? (
                <SettleUpPayment
                  currentUser={currentUser}
                  friend={friend}
                  isCurrentUserPaying={0 > selectedDestination.amount}
                  currency={breakdown.currency}
                  amount={amount}
                  onAmountChange={setAmount}
                  date={date}
                  onDateChange={setDate}
                />
              ) : null}
            </div>
          )}
          <div className="mt-8 hidden items-center justify-center gap-4 px-2 lg:flex">
            <div>{breakdown ? backButton('', 'secondary') : <div></div>}</div>
            {breakdown ? saveButton('') : <div></div>}
          </div>
        </fieldset>
      </AppDrawer>
    </>
  );
};
