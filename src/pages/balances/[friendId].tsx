import { EmptyState } from '~/components/EmptyState';
import { compactMoney } from '~/utils/compactMoney';
import { emptyCopy } from '~/utils/emptyStates';
import { LongList } from '~/components/ui/long-list';
import { RowList } from '~/components/ui/row-list';
import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import { SplitType } from '@prisma/client';
import { api, PREFETCH } from '~/utils/api';
import { UserAvatar } from '~/components/ui/avatar';
import Link from 'next/link';
import { ArrowLeftRight, ChevronDown, ChevronLeftIcon, PlusIcon } from 'lucide-react';
import { Fragment, useCallback, useMemo, useRef, useState } from 'react';
import { Button } from '~/components/ui/button';
import { getSettleableCurrencies } from '~/utils/settleUp';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { describeAmount, SettleUp } from '~/components/Friend/Settleup';
import { translatePayersPaid } from '~/utils/payerText';
import { toSignedUIString, toUIString } from '~/utils/numbers';
import {
  SHARE_TONE_CLASS,
  getNetShareLabel,
  getNetWithFriend,
  hasShareWithFriend,
} from '~/utils/expenseLabels';
import { CategoryIcon } from '~/components/ui/categoryIcons';
import { useRouter } from 'next/router';
import { type NextPageWithUser } from '~/types';
import { motion } from 'framer-motion';
import { DeleteFriend } from '~/components/Friend/DeleteFriend';
import { Export } from '~/components/Friend/Export';
import { DateColumn, MonthHeader } from '~/components/Expense/ExpenseListDate';
import { RepeatIcon } from '~/components/Expense/RepeatIcon';
import { ExpenseSearch, useExpenseSearch } from '~/components/Expense/ExpenseSearch';
import { isNewMonth } from '~/utils/dates';
import { useTranslation } from 'react-i18next';

const floatingControl =
  'rounded-full bg-secondary/90 shadow-sm ring-1 ring-border/50 backdrop-blur-xl';

const FriendPage: NextPageWithUser = ({ user }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const { friendId } = router.query;

  const _friendId = parseInt(friendId as string);
  const [menuOpen, setMenuOpen] = useState(false);
  const settleTrigger = useRef<HTMLButtonElement>(null);

  const friendQuery = api.user.getFriend.useQuery(
    { friendId: _friendId },
    { enabled: !!_friendId },
  );

  const expenses = api.user.getExpensesWithFriend.useQuery(
    { friendId: _friendId },
    { enabled: !!_friendId },
  );
  const balances = api.user.getBalancesWithFriend.useQuery(
    { friendId: _friendId },
    { enabled: !!_friendId },
  );

  // The export keeps every expense; the list skips those where neither owes the other anything.
  const listedExpenses = useMemo(
    () => expenses.data?.filter((e) => hasShareWithFriend(e, user.id, _friendId)),
    [expenses.data, user.id, _friendId],
  );
  const friendName = friendQuery.data?.name;
  const getExpenseOtherText = useCallback(
    (e: NonNullable<typeof listedExpenses>[number]) => [
      e.paidBy === user.id ? t('expense_search.you') : friendName,
      e.group?.name,
    ],
    [user.id, t, friendName],
  );
  const breakdown = api.user.getBalanceBreakdownWithFriend.useQuery(
    { friendId: _friendId },
    { enabled: !!_friendId },
  );
  const expenseSearch = useExpenseSearch(listedExpenses, getExpenseOtherText);
  const canSettle = getSettleableCurrencies(breakdown.data ?? []).length > 0;

  const outstanding = balances.data?.filter((b) => b.amount !== 0);
  const grouped = breakdown.data?.filter((b) => b.groups.length) ?? [];
  const settled =
    !!listedExpenses?.length &&
    !expenseSearch.isFiltering &&
    outstanding?.length === 0 &&
    breakdown.data?.every((b) => !b.total && !b.nonGroup && b.groups.every((g) => !g.amount));
  const showSummary = !!outstanding?.length || !!settled || grouped.length > 0;

  const totals = (
    <span className="flex min-w-0 flex-1 flex-col gap-2 text-[15px] leading-5 text-muted-foreground [container-type:inline-size]">
      {!outstanding?.length &&
        (settled
          ? emptyCopy(t, 'friend-clear', { name: friendName ?? '' }).title
          : t('group.page_title'))}
      {outstanding?.map(({ currency, amount }) => {
        const value = compactMoney(amount, currency);
        return (
          <span key={currency}>
            {amount > 0 ? t('balances.you_are_owed') : t('balances.you_owe')}
            <span
              className={`block whitespace-nowrap font-semibold tabular-nums leading-tight ${
                amount > 0 ? 'text-positive' : 'text-negative'
              }`}
              // Budget two thirds of an em per character when a long total needs to shrink.
              style={{ fontSize: `min(1.75rem, ${150 / value.length}cqi)` }}
            >
              {value}
            </span>
          </span>
        );
      })}
    </span>
  );

  return (
    <>
      <Head>
        <title>{t('balances.page_title')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout>
        <header className="pointer-events-none sticky top-0 z-10 flex items-center gap-2 px-4 py-3 [&>*]:pointer-events-auto">
          <Link
            href="/balances"
            aria-label={t('common.back')}
            className={`${floatingControl} flex h-11 w-11 shrink-0 items-center justify-center hover:bg-accent`}
          >
            <ChevronLeftIcon size={22} />
          </Link>
          {friendQuery.data && (
            <>
              <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                <PopoverTrigger
                  className={`${floatingControl} flex h-11 min-w-0 items-center gap-2 pl-1.5 pr-4 font-semibold hover:bg-accent`}
                >
                  <span aria-hidden className="shrink-0">
                    <UserAvatar user={friendQuery.data} size={32} />
                  </span>
                  <span className="truncate">{friendName ?? friendQuery.data.email}</span>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-52 rounded-xl p-1">
                  <Button
                    variant="ghost"
                    className="h-11 w-full justify-start gap-3 px-3 hover:bg-accent"
                    disabled={!canSettle}
                    onClick={() => {
                      setMenuOpen(false);
                      settleTrigger.current?.click();
                    }}
                  >
                    <ArrowLeftRight size={18} /> {t('settle.settle_up')}
                  </Button>
                  <Export
                    expenses={expenses.data ?? []}
                    fileName={`expenses_with_${friendName ?? friendQuery.data.id}`}
                    currentUserId={user.id}
                    friendName={friendName ?? ''}
                    friendId={friendQuery.data.id}
                    disabled={!expenses.data?.length}
                  />
                  <DeleteFriend friendId={_friendId} disabled={outstanding?.length !== 0} />
                </PopoverContent>
              </Popover>
              <div className={`${floatingControl} ml-auto flex shrink-0 items-center`}>
                <SettleUp
                  key={friendQuery.data.id}
                  friend={friendQuery.data}
                  currentUser={user}
                  triggerRef={settleTrigger}
                />
                <Link
                  href={`/add?friendId=${friendQuery.data.id}`}
                  aria-label={t('nav.add_expense')}
                  title={t('nav.add_expense')}
                  className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-accent hover:text-primary"
                >
                  <PlusIcon size={22} />
                </Link>
              </div>
            </>
          )}
        </header>
        {!friendQuery.data &&
        (friendQuery.isSuccess || friendQuery.error?.data?.code === 'NOT_FOUND') ? (
          <EmptyState id="friend-missing" onAction={() => void router.push('/balances')} />
        ) : [friendQuery, expenses, balances].some((q) => !q.data && (q.isPaused || q.isError)) ? (
          <EmptyState
            id={
              [friendQuery, expenses, balances].some((q) => q.isPaused) ? 'offline' : 'friend-error'
            }
            onAction={() => {
              void friendQuery.refetch();
              void expenses.refetch();
              void balances.refetch();
            }}
          />
        ) : balances.isLoading ||
          expenses.isLoading ||
          friendQuery.isLoading ||
          !friendQuery.data ? null : (
          <motion.div className="mb-28" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            {showSummary ? (
              <div className="mx-4 mt-2 rounded-2xl bg-secondary">
                {grouped.length && !settled ? (
                  <details key={_friendId} className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden">
                      {totals}
                      <ChevronDown
                        aria-hidden
                        size={18}
                        className="shrink-0 text-muted-foreground group-open:rotate-180"
                      />
                    </summary>
                    {grouped.map(({ currency, groups, nonGroup }) => (
                      <div
                        key={currency}
                        className="space-y-2 border-t px-4 py-3 text-sm tabular-nums"
                      >
                        {groups.map(({ groupId, name, amount }) => (
                          <div key={groupId} className="flex items-baseline justify-between gap-3">
                            <span className="truncate">{name ?? t('settle.group_you_left')}</span>
                            <span className={amount > 0 ? 'text-positive' : 'text-negative'}>
                              {describeAmount(t, amount, currency)}
                            </span>
                          </div>
                        ))}
                        {nonGroup !== 0 && (
                          <p className="text-muted-foreground">
                            {t('settle.outside_groups', {
                              amount: describeAmount(t, nonGroup, currency),
                            })}
                          </p>
                        )}
                      </div>
                    ))}
                  </details>
                ) : (
                  <div className="p-4">{totals}</div>
                )}
              </div>
            ) : null}
            <RowList className="mx-4 mt-4 gap-3">
              {!expenseSearch.isFiltering && listedExpenses?.length === 0 && (
                <EmptyState
                  id="friend-new"
                  values={{ name: friendName ?? friendQuery.data.email ?? '' }}
                  onAction={() => void router.push(`/add?friendId=${_friendId}`)}
                />
              )}
              {listedExpenses?.length ? (
                <ExpenseSearch
                  key={expenseSearch.resetKey}
                  onChange={expenseSearch.setFilter}
                  options={expenseSearch.options}
                  className="px-2"
                />
              ) : null}
              {expenseSearch.isFiltering && !expenseSearch.filtered?.length ? (
                <EmptyState id="friend-search" onAction={expenseSearch.clear} />
              ) : null}
              <LongList key={expenseSearch.listKey} items={expenseSearch.filtered ?? []}>
                {(e, index, expenseList) => {
                  const youPaid = e.paidBy === user.id;
                  const yourShare = getNetShareLabel(getNetWithFriend(e, user.id, _friendId));
                  const isSettlement = e.splitType === SplitType.SETTLEMENT;

                  return (
                    <Fragment key={e.id}>
                      {isNewMonth(e.expenseDate, expenseList[index - 1]?.expenseDate) ? (
                        <MonthHeader date={e.expenseDate} />
                      ) : null}
                      <Link
                        href={`/balances/${friendQuery.data?.id}/expenses/${e.id}`}
                        className="flex items-start justify-between gap-2 px-2 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-3 px-1">
                          <DateColumn date={e.expenseDate} />
                          <div className="">
                            <CategoryIcon
                              category={e.category}
                              className="h-5 w-5 text-muted-foreground"
                            />
                          </div>
                          <div>
                            {!isSettlement ? (
                              <p className="flex items-center gap-1 text-sm lg:text-base">
                                <span className="max-w-[180px] truncate lg:max-w-md">{e.name}</span>
                                {e.recurringId ? <RepeatIcon /> : null}
                              </p>
                            ) : null}
                            <p
                              className={`flex ${isSettlement ? 'text-sm text-muted-foreground' : 'text-xs text-muted-foreground'}`}
                            >
                              <span className={`text-[8px] ${isSettlement ? 'mr-1' : ''} `}>
                                {isSettlement ? '  🎉 ' : null}
                              </span>
                              <span>
                                {translatePayersPaid(
                                  t,
                                  e.payers,
                                  user.id,
                                  `${e.currency} ${toSignedUIString(e.amount)}`,
                                ) ??
                                  (youPaid
                                    ? t('expense.you_paid', {
                                        amount: `${e.currency} ${toSignedUIString(e.amount)}`,
                                      })
                                    : t('expense.user_paid', {
                                        name: friendQuery.data?.name,
                                        amount: `${e.currency} ${toSignedUIString(e.amount)}`,
                                      }))}
                                {isSettlement && e.group
                                  ? ` ${t('friend.in_group', { group: e.group.name })}`
                                  : ''}{' '}
                              </span>
                            </p>
                          </div>
                        </div>
                        {isSettlement ? null : (
                          <div className="min-w-10 shrink-0">
                            <div
                              className={`text-right text-xs ${SHARE_TONE_CLASS[yourShare.tone]}`}
                            >
                              {t(`share.${yourShare.kind}`)}
                            </div>
                            <div className={`text-right ${SHARE_TONE_CLASS[yourShare.tone]}`}>
                              <span className="font-light ">{e.currency}</span>{' '}
                              {toUIString(yourShare.amount)}
                            </div>
                          </div>
                        )}
                      </Link>
                    </Fragment>
                  );
                }}
              </LongList>
            </RowList>
          </motion.div>
        )}
      </MainLayout>
    </>
  );
};

FriendPage.auth = true;

FriendPage.prefetch = (utils, path) => {
  const friendId = parseInt(path[2]!);
  if (friendId) {
    void utils.user.getFriend.prefetch({ friendId }, PREFETCH);
    void utils.user.getExpensesWithFriend.prefetch({ friendId }, PREFETCH);
    void utils.user.getBalancesWithFriend.prefetch({ friendId }, PREFETCH);
    void utils.user.getBalanceBreakdownWithFriend.prefetch({ friendId }, PREFETCH);
  }
};

export default FriendPage;
