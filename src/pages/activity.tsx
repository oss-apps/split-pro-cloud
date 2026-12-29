import { EmptyState } from '~/components/EmptyState';
import Router from 'next/router';
import { LongList } from '~/components/ui/long-list';
import { RowList } from '~/components/ui/row-list';
import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import { SplitType } from '@prisma/client';
import { api, PREFETCH } from '~/utils/api';
import { formatShortDate } from '~/utils/dates';
import { UserAvatar } from '~/components/ui/avatar';
import { toUIString } from '~/utils/numbers';
import { SHARE_TONE_CLASS, getNetShareLabel } from '~/utils/expenseLabels';
import Link from 'next/link';
import { type NextPageWithUser } from '~/types';
import { type User } from 'next-auth';
import { BalanceSkeleton } from '~/components/ui/skeleton';
import useEnableAfter from '~/hooks/useEnableAfter';
import { LoadingSpinner } from '~/components/ui/spinner';
import { RepeatIcon } from '~/components/Expense/RepeatIcon';
import { Fragment } from 'react';
import { AdSlot, isFeedAdPosition } from '~/components/Ads/AdSlot';
import { type TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ActivitySentence } from '~/components/Activity/ActivitySentence';
import { BarChartHorizontal } from 'lucide-react';
import { dateLocale, translateScheduleDate } from '~/utils/i18nMessages';
import { fromDbDate } from '~/utils/recurrence';

function getPaymentString(
  t: TFunction,
  user: User,
  amount: number,
  paidBy: number,
  expenseUserAmt: number,
  isSettlement: boolean,
  currency: string,
  isDeleted?: boolean,
) {
  if (isDeleted) {
    return null;
  } else if (isSettlement) {
    return (
      <div className={`${user.id === paidBy ? ' text-positive' : 'text-negative'} text-sm`}>
        {t(user.id === paidBy ? 'activity.you_paid' : 'activity.you_received', {
          amount: `${currency} ${toUIString(amount)}`,
        })}
      </div>
    );
  } else {
    const yourShare = getNetShareLabel(expenseUserAmt);
    return (
      <div className={`${SHARE_TONE_CLASS[yourShare.tone]} text-sm`}>
        {t(`share.${yourShare.kind}`)} {currency} {toUIString(yourShare.amount)}
      </div>
    );
  }
}

const ActivityPage: NextPageWithUser = ({ user }) => {
  const { t, i18n } = useTranslation();
  const expensesQuery = api.user.getAllExpenses.useQuery();
  const showProgress = useEnableAfter(350);

  return (
    <>
      <Head>
        <title>{t('nav.activity')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout
        title={t('nav.activity')}
        actions={
          <Link href="/activity/stats" aria-label={t('activity.your_share')}>
            <BarChartHorizontal className="h-6 w-6" />
          </Link>
        }
      >
        <div className=" h-full px-4">
          <RowList>
            {expensesQuery.isLoading && !expensesQuery.isPaused ? (
              showProgress ? (
                <div className="mt-10 flex justify-center">
                  <LoadingSpinner className="text-primary" />
                </div>
              ) : null
            ) : (
              <>
                {!expensesQuery.data && (expensesQuery.isError || expensesQuery.isPaused) ? (
                  <EmptyState
                    id={expensesQuery.isPaused ? 'offline' : 'activity-error'}
                    onAction={() => void expensesQuery.refetch()}
                  />
                ) : !expensesQuery.data?.length ? (
                  <EmptyState id="activity-new" onAction={() => void Router.push('/add')} />
                ) : null}
                <LongList items={expensesQuery.data ?? []}>
                  {(e, index, expenses) => (
                    <Fragment key={e.expenseId}>
                      <Link
                        href={`${e.expense.groupId ? `/groups/${e.expense.groupId}/` : '/'}expenses/${e.expenseId}`}
                        className="flex  gap-2"
                      >
                        <div className="mt-1">
                          <UserAvatar user={e.expense.paidByUser} size={30} />
                        </div>
                        <div>
                          {e.expense.deletedByUser ? (
                            <p className="text-destructive opacity-70">
                              <ActivitySentence expense={e.expense} userId={user.id} />
                            </p>
                          ) : (
                            <p className="text-foreground">
                              <ActivitySentence expense={e.expense} userId={user.id} />
                              {e.expense.splitType !== SplitType.SETTLEMENT &&
                              e.expense.recurringId ? (
                                <RepeatIcon className="ml-1 inline align-[-1px]" />
                              ) : null}
                            </p>
                          )}

                          <div>
                            {e.expense.scheduled &&
                            e.expense.occurrenceDate &&
                            !e.expense.deletedBy ? (
                              <p className="text-sm text-muted-foreground">
                                {t('recurrence.next_on', {
                                  date: translateScheduleDate(
                                    i18n.language,
                                    fromDbDate(e.expense.occurrenceDate),
                                  ),
                                })}
                              </p>
                            ) : (
                              getPaymentString(
                                t,
                                user,
                                e.expense.amount,
                                e.expense.paidBy,
                                e.amount,
                                e.expense.splitType === SplitType.SETTLEMENT,
                                e.expense.currency,
                                !!e.expense.deletedBy,
                              )
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {formatShortDate(
                              e.expense.expenseDate,
                              undefined,
                              dateLocale(i18n.language),
                            )}
                          </p>
                        </div>
                      </Link>
                      {isFeedAdPosition(index, expenses.length, true) ? (
                        <AdSlot listGap="gap-4" index={index} />
                      ) : null}
                    </Fragment>
                  )}
                </LongList>
              </>
            )}
          </RowList>
          <div className="h-28"></div>
        </div>
      </MainLayout>
    </>
  );
};

ActivityPage.auth = true;

ActivityPage.prefetch = (utils) => void utils.user.getAllExpenses.prefetch(undefined, PREFETCH);

export default ActivityPage;
