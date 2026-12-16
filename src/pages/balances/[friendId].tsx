import { EmptyState } from '~/components/EmptyState';
import { emptyCopy } from '~/utils/emptyStates';
import { RowList } from '~/components/ui/row-list';
import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import { SplitType } from '@prisma/client';
import { api } from '~/utils/api';
import { UserAvatar } from '~/components/ui/avatar';
import Link from 'next/link';
import { ChevronLeftIcon, PlusIcon } from 'lucide-react';
import { Fragment, useCallback, useMemo } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { SettleUp } from '~/components/Friend/Settleup';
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

const FriendPage: NextPageWithUser = ({ user }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const { friendId } = router.query;

  const _friendId = parseInt(friendId as string);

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
    {
      enabled:
        !!_friendId &&
        !!listedExpenses?.length &&
        !!balances.data &&
        balances.data.every((b) => !b.amount),
    },
  );
  const expenseSearch = useExpenseSearch(listedExpenses, getExpenseOtherText);

  const youLent = balances.data?.filter((b) => b.amount > 0);
  const youOwe = balances.data?.filter((b) => b.amount < 0);
  const settled =
    !!listedExpenses?.length &&
    !expenseSearch.isFiltering &&
    balances.data?.every((b) => !b.amount) &&
    breakdown.data?.every((b) => !b.total && !b.nonGroup && b.groups.every((g) => !g.amount));

  return (
    <>
      <Head>
        <title>{t('balances.page_title')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout>
        <header className="sticky top-0 z-10 flex items-center gap-2 bg-background/95 px-4 py-3 backdrop-blur">
          <Link
            href="/balances"
            aria-label={t('common.back')}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary hover:bg-accent"
          >
            <ChevronLeftIcon size={22} />
          </Link>
          {friendQuery.data && (
            <>
              <Popover>
                <PopoverTrigger className="flex h-11 min-w-0 items-center gap-2 rounded-full bg-secondary pl-1.5 pr-4 font-semibold hover:bg-accent">
                  <span aria-hidden>
                    <UserAvatar user={friendQuery.data} size={32} />
                  </span>
                  <span className="truncate">{friendName ?? friendQuery.data.email}</span>
                </PopoverTrigger>
                <PopoverContent align="start" className="w-52 rounded-xl p-1">
                  <Export
                    expenses={expenses.data ?? []}
                    fileName={`expenses_with_${friendName ?? friendQuery.data.id}`}
                    currentUserId={user.id}
                    friendName={friendName ?? ''}
                    friendId={friendQuery.data.id}
                    disabled={!expenses.data?.length}
                  />
                  <DeleteFriend
                    friendId={_friendId}
                    disabled={!(youLent?.length === 0 && youOwe?.length === 0)}
                  />
                </PopoverContent>
              </Popover>
              <div className="ml-auto flex shrink-0 items-center rounded-full bg-secondary">
                <SettleUp key={friendQuery.data.id} friend={friendQuery.data} currentUser={user} />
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
            <div className="mx-5 flex flex-wrap gap-x-4 gap-y-1">
              {settled && (
                <p className="text-sm text-muted-foreground">
                  {emptyCopy(t, 'friend-clear', { name: friendName ?? '' }).title}
                </p>
              )}
              <div className="text-negative empty:hidden">
                {(youOwe?.length ?? 0) > 0 && (
                  <>
                    {t('balances.you_owe')}{' '}
                    {youOwe?.map((b, index) => (
                      <span key={b.currency}>
                        <span className=" font-semibold tracking-wide">
                          {b.currency} {toUIString(b.amount)}
                        </span>
                        {youOwe.length - 1 === index ? '' : ' + '}
                      </span>
                    ))}
                  </>
                )}
              </div>
              <div className="text-positive empty:hidden">
                {(youLent?.length ?? 0) > 0 && (
                  <>
                    {t('friend.you_lent')}{' '}
                    {youLent?.map((b, index) => (
                      <span key={b.currency}>
                        <span className=" font-semibold tracking-wide">
                          {b.currency} {toUIString(b.amount)}
                        </span>
                        {youLent.length - 1 === index ? '' : ' + '}
                      </span>
                    ))}
                  </>
                )}
              </div>
            </div>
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
              {expenseSearch.filtered?.map((e, index, expenseList) => {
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
                          <div className={`text-right text-xs ${SHARE_TONE_CLASS[yourShare.tone]}`}>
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
              })}
            </RowList>
          </motion.div>
        )}
      </MainLayout>
    </>
  );
};

FriendPage.auth = true;

export default FriendPage;
