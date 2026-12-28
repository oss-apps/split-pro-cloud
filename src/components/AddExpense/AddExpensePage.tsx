import { EmptyState } from '~/components/EmptyState';
import { SplitType } from '@prisma/client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React from 'react';
import { nanoid } from 'nanoid';
import { toast } from 'sonner';
import {
  getExpenseToSave,
  hasNoPayer,
  getRecurrenceToSave,
  getSaveKey,
  hasUnreadableSplit,
  hasUnresolvedInvite,
  isSplitWaitingForInvite,
  useAddExpenseStore,
} from '~/store/addStore';
import { useAppConfig } from '~/hooks/useAppConfig';
import { api } from '~/utils/api';
import { UserInput } from './UserInput';
import { SelectUserOrGroup } from './SelectUserOrGroup';
import { AppDrawer, DrawerClose } from '../ui/drawer';
import { Button } from '../ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem } from '../ui/command';
import { Banknote, CalendarIcon, Check, HeartHandshakeIcon } from 'lucide-react';
import { Input } from '../ui/input';
import { SplitTypeSection } from './SplitTypeSection';
import { RepeatInput, getDeviceTimeZone } from './RepeatInput';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { cn } from '~/lib/utils';
import { format, isSameDay } from 'date-fns';
import { Calendar } from '../ui/calendar';
import UploadFile from './UploadFile';
import { CategoryIcons } from '../ui/categoryIcons';
import Link from 'next/link';
import { CURRENCIES } from '~/lib/currency';
import { env } from '~/env';
import { enterAmount, isUnreadableAmount, leaveAmountText } from '~/utils/amountInput';
import { AMOUNT_TOO_LARGE_MESSAGE, isAmountWithinLimit } from '~/utils/numbers';
import {
  InvalidExpenseError,
  NO_OTHER_PERSON_MESSAGE,
  SETTLEMENT_PARTIES_MESSAGE,
  isMissingOtherPerson,
  isSettlementBetweenTwo,
} from '~/utils/splits';
import { getPayersDifference } from '~/utils/payerDraft';
import { toInteger } from '~/utils/numbers';
import { PayersMismatch } from './PaidBySection';
import { AdSlot } from '../Ads/AdSlot';
import { useRecentCurrencies } from '~/hooks/useRecentCurrencies';
import { SPLIT_WAITING_MESSAGE } from '~/utils/defaultSplit';
import { DEFAULT_CURRENCY_SAVE, updateWaitingSave } from '~/utils/waitingSave';
import { translateDefaultSplitNote, translateMessage } from '~/utils/i18nMessages';
import { useCurrencyName } from '~/hooks/useCurrencyName';
import { useTranslation } from 'react-i18next';
import { CATEGORIES } from '~/lib/categories';
import { useCategorySuggestion } from '~/hooks/useCategorySuggestion';

export const AddOrEditExpensePage: React.FC<{
  isStorageConfigured: boolean;
  enableSendingInvites: boolean;
  expenseId?: string;
}> = ({ isStorageConfigured, enableSendingInvites, expenseId }) => {
  const { t, i18n } = useTranslation();
  const currencyName = useCurrencyName();
  const [search, setSearch] = React.useState('');
  const [open, setOpen] = React.useState(false);

  const showFriends = useAddExpenseStore((s) => s.showFriends);
  const amount = useAddExpenseStore((s) => s.amount);
  const participants = useAddExpenseStore((s) => s.participants);
  const group = useAddExpenseStore((s) => s.group);
  const currency = useAddExpenseStore((s) => s.currency);
  const category = useAddExpenseStore((s) => s.category);
  const description = useAddExpenseStore((s) => s.description);
  const isFileUploading = useAddExpenseStore((s) => s.isFileUploading);
  const amtStr = useAddExpenseStore((s) => s.amountStr);
  const expenseDate = useAddExpenseStore((s) => s.expenseDate);
  const defaultSplitHint = useAddExpenseStore((s) => s.defaultSplitHint);
  const splitType = useAddExpenseStore((s) => s.splitType);
  const categoryTouched = useAddExpenseStore((s) => s.categoryTouched);
  const config = useAppConfig();
  const suggestion = api.user.suggestCategory.useMutation({
    retry: false,
    networkMode: 'online',
  });
  useCategorySuggestion(
    !expenseId && !!config.data?.categorySuggestions && splitType !== SplitType.SETTLEMENT,
    suggestion.mutateAsync,
  );
  const hasSeveralPayers = useAddExpenseStore((s) => !!s.payers);

  const {
    setCurrency,
    setPreferredCurrency,
    setCategory,
    setDescription,
    setAmount,
    setAmountStr,
    resetState,
    setSplitScreenOpen,
    setPayersScreenOpen,
    setExpenseDate,
  } = useAddExpenseStore((s) => s.actions);

  const addExpenseMutation = api.user.addOrEditExpense.useMutation();
  const addGroupExpenseMutation = api.group.addOrEditExpense.useMutation();
  const queryClient = useQueryClient();
  const updateProfile = api.user.updateUserDetail.useMutation({
    networkMode: 'online',
    meta: DEFAULT_CURRENCY_SAVE,
  });
  const { recent: recentCurrencyCodes, remember: rememberCurrency } = useRecentCurrencies();

  const router = useRouter();

  const defaultSplitNote = defaultSplitHint
    ? translateDefaultSplitNote(
        t,
        i18n.language,
        defaultSplitHint,
        participants
          .filter((p) => defaultSplitHint.addedIds.includes(p.id))
          .map((p) => p.name ?? p.email ?? ''),
        defaultSplitHint.outdated,
      ) ?? t('add.default_split_used')
    : undefined;
  const isAmountTooLarge = !isAmountWithinLimit(amount);
  const isAmountInvalid = isAmountTooLarge || isUnreadableAmount(amtStr, { currency });
  const hasPendingInvite = useAddExpenseStore(hasUnresolvedInvite);
  const isWaitingForInvite = useAddExpenseStore(isSplitWaitingForInvite);
  // The payer left the expense and nobody was chosen since: never save with someone picked silently.
  const hasNoPayerChosen = useAddExpenseStore(hasNoPayer);
  const isSaveDisabled =
    hasNoPayerChosen ||
    addExpenseMutation.isLoading ||
    addGroupExpenseMutation.isLoading ||
    !amount ||
    isAmountTooLarge ||
    hasPendingInvite ||
    description === '' ||
    isFileUploading;

  function onUpdateAmount(amt: string) {
    const entered = enterAmount(amt, { currency });
    setAmountStr(entered.amountStr);
    setAmount(entered.amount);
  }

  function onCancel() {
    if (!expenseId) {
      resetState();
      router.replace('/add', undefined, { shallow: true }).catch(console.error);
      return;
    }

    // Leave the edit. Staying on its URL would turn a "new" expense into an overwrite of this one.
    // The page resets the form when it unmounts.
    if (1 < window.history.length) {
      router.back();
      return;
    }

    const expensePath = group
      ? `/groups/${group.id}/expenses/${expenseId}`
      : `/expenses/${expenseId}`;
    router.replace(expensePath).catch(console.error);
  }

  function addExpense() {
    const { group, paidBy, payers, splitType, fileKey, canSplitScreenClosed } =
      useAddExpenseStore.getState();
    if (!paidBy || isSaveDisabled || hasUnresolvedInvite(useAddExpenseStore.getState())) {
      return;
    }

    if (isMissingOtherPerson(group?.id, participants)) {
      toast.error(translateMessage(t, NO_OTHER_PERSON_MESSAGE, i18n.language));
      return;
    }

    // A payment edited to include more people can't be saved: say why, as the server would.
    if (
      SplitType.SETTLEMENT === splitType &&
      !isSettlementBetweenTwo(
        paidBy.id,
        useAddExpenseStore.getState().participants.map((p) => p.id),
      )
    ) {
      toast.error(translateMessage(t, SETTLEMENT_PARTIES_MESSAGE, i18n.language));
      return;
    }

    // A split value that can't be read counts as 0, which can still add up: fix it first.
    if (!canSplitScreenClosed || hasUnreadableSplit(useAddExpenseStore.getState())) {
      setSplitScreenOpen(true);
      return;
    }

    // What several people paid must add up to the amount, e.g. after changing it: fix it first.
    if (0 !== getPayersDifference(toInteger(amount), payers)) {
      setPayersScreenOpen(true);
      return;
    }

    let toSave: ReturnType<typeof getExpenseToSave>;
    try {
      toSave = getExpenseToSave(useAddExpenseStore.getState());
    } catch (error) {
      if (error instanceof InvalidExpenseError) {
        toast.error(translateMessage(t, error.message, i18n.language));
        return;
      }
      throw error;
    }

    rememberCurrency(currency);

    const recurrence = getRecurrenceToSave(useAddExpenseStore.getState(), getDeviceTimeZone());

    const draft = {
      expenseId,
      name: description,
      currency,
      amount,
      splitType,
      participants: toSave.participants,
      paidBy: toSave.paidBy,
      payers: toSave.payers,
      category,
      fileKey,
      expenseDate,
      recurrence,
    };
    // Saving again after an error (e.g. the reply was lost) saves a new expense once.
    const input = {
      ...draft,
      clientKey: expenseId ? undefined : getSaveKey({ ...draft, groupId: group?.id }, nanoid),
    };

    if (group) {
      addGroupExpenseMutation.mutate(
        { ...input, groupId: group.id },
        {
          onSuccess: (d) => {
            if (d) {
              router
                .push(`/groups/${group.id}/expenses/${d?.id ?? expenseId}`)
                .then(() => resetState())
                .catch(console.error);
            }
          },
          onError: (error) => {
            toast.error(error.message);
          },
        },
      );
    } else {
      addExpenseMutation.mutate(input, {
        onSuccess: (d) => {
          if (participants[1] && d) {
            router
              .push(`expenses/${d?.id ?? expenseId}`)
              .then(() => resetState())
              .catch(console.error);
          }
        },
        onError: (error) => {
          toast.error(error.message);
        },
      });
    }
  }

  const CategoryIcon = CategoryIcons[category] ?? Banknote;

  const recentCurrencies = recentCurrencyCodes.flatMap((code) =>
    CURRENCIES.filter((c) => c.code === code),
  );
  const otherCurrencies = CURRENCIES.filter((c) => !recentCurrencyCodes.includes(c.code));

  const renderCurrencyItem = (framework: (typeof CURRENCIES)[number]) => (
    <CommandItem
      key={`${framework.code}-${framework.name}`}
      // The code comes first: selecting reads it back. Both names make it searchable.
      value={`${framework.code}-${framework.name}-${currencyName(framework.code, framework.name)}`}
      onSelect={(currentValue) => {
        const _currency = currentValue.split('-')[0]?.toUpperCase() ?? 'USD';
        if (!updateWaitingSave(queryClient, DEFAULT_CURRENCY_SAVE, { currency: _currency })) {
          updateProfile.mutate({ currency: _currency });
        }

        setCurrency(_currency);
        setPreferredCurrency(_currency);
        rememberCurrency(_currency);
        setOpen(false);
      }}
    >
      <Check
        className={cn(
          'mr-2 h-4 w-4',
          `${framework.code}-${framework.name.toLowerCase()}`.startsWith(currency)
            ? 'opacity-100'
            : 'opacity-0',
        )}
      />
      <div className="flex gap-2">
        <p>{currencyName(framework.code, framework.name)}</p>
        <p className=" text-muted-foreground">{framework.code}</p>
      </div>
    </CommandItem>
  );

  return (
    <>
      <div className="flex flex-col gap-4 px-4 py-2">
        <div className="flex items-center justify-between">
          {participants.length === 1 && !expenseId ? (
            <Link href="/balances">
              <Button variant="ghost" className=" px-0 text-primary">
                {t('common.cancel')}
              </Button>
            </Link>
          ) : (
            <Button variant="ghost" className=" px-0 text-primary" onClick={onCancel}>
              {t('common.cancel')}
            </Button>
          )}
          <div className="text-center">
            {expenseId ? t('add.edit_expense') : t('add.add_new_expense')}
          </div>
          <Button
            variant="ghost"
            className=" px-0 text-primary"
            disabled={isSaveDisabled}
            onClick={addExpense}
          >
            {t('common.save')}
          </Button>{' '}
        </div>
        <UserInput isEditing={!!expenseId} />
        {showFriends || (participants.length === 1 && !group) ? (
          <SelectUserOrGroup enableSendingInvites={enableSendingInvites} />
        ) : (
          <>
            <div className="mt-10 flex gap-2">
              <AppDrawer
                trigger={
                  <button
                    type="button"
                    aria-label={t('add.categories')}
                    className="flex w-[70px] justify-center rounded-lg border py-2"
                  >
                    <CategoryIcon size={20} />
                  </button>
                }
                title={t('add.categories')}
                className="h-[70vh]"
                shouldCloseOnAction
              >
                <div className="">
                  <DrawerClose asChild>
                    <Button
                      variant="ghost"
                      className="mb-4 gap-2"
                      onClick={() => setCategory('general')}
                    >
                      <Banknote />
                      {t('categories.general')}
                    </Button>
                  </DrawerClose>
                  {Object.entries(CATEGORIES).map(([categoryName, items]) => {
                    return (
                      <div key={categoryName} className="mb-8">
                        <h3 className="mb-4 text-lg font-semibold">
                          {t(`categories.${categoryName}`)}
                        </h3>
                        <div className="flex flex-wrap justify-between gap-2">
                          {items.map((key) => {
                            const Icon =
                              CategoryIcons[key] ?? CategoryIcons[categoryName] ?? Banknote;
                            return (
                              <DrawerClose key={key} asChild>
                                <Button
                                  variant="ghost"
                                  className="flex w-[75px] flex-col gap-1 py-8 text-center"
                                  onClick={() => {
                                    setCategory(key === 'other' ? categoryName : key);
                                  }}
                                >
                                  <span className="block text-2xl">
                                    <Icon />
                                  </span>
                                  <span className="block text-xs capitalize">
                                    {t(`categories.${'other' === key ? categoryName : key}`)}
                                  </span>
                                </Button>
                              </DrawerClose>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </AppDrawer>
              <Input
                placeholder={t('add.description_placeholder')}
                value={description}
                onChange={(e) => setDescription(e.target.value.toString() ?? '')}
                className="text-lg placeholder:text-sm"
              />
            </div>
            {!categoryTouched && category !== 'general' && (
              <p role="status" className="text-xs text-muted-foreground">
                {t('add.suggested_category', { category: t(`categories.${category}`) })}
              </p>
            )}
            <div className="flex gap-2">
              <AppDrawer
                trigger={
                  <div className="flex w-[70px] justify-center rounded-lg border py-2  text-center text-base">
                    {currency ?? 'USD'}
                  </div>
                }
                onTriggerClick={() => setOpen(true)}
                title={t('add.select_currency')}
                className="h-[70vh]"
                shouldCloseOnAction
                open={open}
                onOpenChange={(openVal) => {
                  if (!openVal) setSearch('');
                  if (openVal !== open) setOpen(openVal);
                }}
              >
                <div className="">
                  <Command className="h-[50vh]">
                    <CommandInput
                      value={search}
                      onValueChange={setSearch}
                      className="text-lg"
                      placeholder={t('add.search_currency')}
                    />
                    <CommandEmpty>
                      <EmptyState compact id="currency-search" onAction={() => setSearch('')} />
                    </CommandEmpty>
                    <div className="h-full overflow-auto">
                      {recentCurrencies.length ? (
                        <CommandGroup heading={t('add.recent')}>
                          {recentCurrencies.map(renderCurrencyItem)}
                        </CommandGroup>
                      ) : null}
                      <CommandGroup
                        heading={recentCurrencies.length ? t('add.all_currencies') : undefined}
                      >
                        {otherCurrencies.map(renderCurrencyItem)}
                      </CommandGroup>
                    </div>
                  </Command>
                </div>
              </AppDrawer>

              <Input
                placeholder={t('add.amount_placeholder')}
                className={cn(
                  'text-lg placeholder:text-sm',
                  isAmountInvalid ? 'border-destructive' : '',
                )}
                type="text"
                inputMode="decimal"
                value={amtStr}
                onChange={(e) => onUpdateAmount(e.target.value)}
                // Shows how the amount was read, e.g. "1,500" as 1500
                onBlur={() => setAmountStr(leaveAmountText(amtStr, { currency }))}
                aria-invalid={isAmountInvalid}
              />
            </div>
            {isAmountTooLarge ? (
              <p className="-mt-2 text-sm text-destructive">
                {translateMessage(t, AMOUNT_TOO_LARGE_MESSAGE, i18n.language)}
              </p>
            ) : null}
            {!amount || description === '' ? (
              <div className="h-[180px]"></div>
            ) : (
              <div className="h-[180px]">
                <SplitTypeSection />
                <PayersMismatch />
                {isWaitingForInvite ? (
                  <p className="mt-1 text-center text-xs text-muted-foreground">
                    {translateMessage(t, SPLIT_WAITING_MESSAGE, i18n.language)}
                  </p>
                ) : defaultSplitNote ? (
                  <p className="mt-1 text-center text-xs text-muted-foreground">
                    {defaultSplitNote}
                  </p>
                ) : null}

                <div className="mt-4 flex  items-center justify-between">
                  <div className="flex items-center gap-4">
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="ghost"
                          className=" justify-start px-0 text-left font-normal"
                        >
                          <CalendarIcon className="mr-2 h-6 w-6 text-brand" />
                          {/* Without a date the expense is saved for today. */}
                          {!expenseDate || isSameDay(expenseDate, new Date())
                            ? t('add.today')
                            : 'en' === i18n.language
                              ? format(expenseDate, 'MMM dd')
                              : new Intl.DateTimeFormat(i18n.language, {
                                  month: 'short',
                                  day: '2-digit',
                                }).format(expenseDate)}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0">
                        <Calendar
                          mode="single"
                          selected={expenseDate}
                          onSelect={setExpenseDate}
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                    {/* Repeating expenses have one payer for now. */}
                    {SplitType.SETTLEMENT !== splitType && !hasSeveralPayers ? (
                      <RepeatInput />
                    ) : null}
                  </div>
                  <div className="flex items-center gap-4">
                    {isStorageConfigured ? <UploadFile /> : null}

                    <Button
                      className=" min-w-[100px]"
                      size="sm"
                      loading={
                        addExpenseMutation.isLoading ||
                        addGroupExpenseMutation.isLoading ||
                        isFileUploading
                      }
                      disabled={isSaveDisabled}
                      onClick={() => addExpense()}
                    >
                      {t('common.submit')}
                    </Button>
                  </div>
                </div>
              </div>
            )}
            <AdSlot listGap="gap-4" index={1} className="mt-6" />
            <div className=" flex w-full justify-center">
              <Link
                href="https://github.com/sponsors/KMKoushik"
                target="_blank"
                className="mx-auto"
              >
                <Button
                  variant="outline"
                  className="text-md  justify-between rounded-full border-pink-500 hover:text-foreground/80"
                >
                  <div className="flex items-center gap-4">
                    <HeartHandshakeIcon className="h-5 w-5 text-pink-500" />
                    {t('account.sponsor')}
                  </div>
                </Button>
              </Link>
            </div>
          </>
        )}
      </div>
    </>
  );
};
