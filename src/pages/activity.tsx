import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import { SplitType } from '@prisma/client';
import { api } from '~/utils/api';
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
import { Trans, useTranslation } from 'react-i18next';
import { dateLocale } from '~/utils/i18nMessages';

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
      <div className={`${user.id === paidBy ? ' text-emerald-500' : 'text-orange-500'} text-sm`}>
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
      <MainLayout title={t('nav.activity')}>
        <div className=" h-full px-4">
          <div className="flex flex-col gap-4">
            {expensesQuery.isLoading ? (
              showProgress ? (
                <div className="mt-10 flex justify-center">
                  <LoadingSpinner className="text-primary" />
                </div>
              ) : null
            ) : (
              <>
                {!expensesQuery.data?.length ? (
                  <div className="mt-[30vh] text-center text-gray-400">{t('activity.empty')}</div>
                ) : null}
                {expensesQuery.data?.map((e, index, expenses) => (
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
                          <p className="text-red-500 opacity-70">
                            <Trans
                              t={t}
                              i18nKey="activity.deleted_expense"
                              components={{
                                name: (
                                  <span className="  font-semibold ">
                                    {e.expense.deletedBy === user.id
                                      ? t('activity.you')
                                      : e.expense.deletedByUser.name ??
                                        e.expense.deletedByUser.email}
                                  </span>
                                ),
                                expense: <span className=" font-semibold ">{e.expense.name}</span>,
                              }}
                            />
                          </p>
                        ) : (
                          <p className="text-gray-300">
                            <Trans
                              t={t}
                              i18nKey={
                                e.expense.splitType === SplitType.SETTLEMENT
                                  ? e.expense.group
                                    ? 'activity.settled_up_in'
                                    : 'activity.settled_up'
                                  : 'activity.paid_for'
                              }
                              components={{
                                name: (
                                  <span className="  font-semibold text-gray-300">
                                    {e.expense.paidBy === user.id
                                      ? t('activity.you')
                                      : e.expense.paidByUser.name ?? e.expense.paidByUser.email}
                                  </span>
                                ),
                                group: (
                                  <span className=" font-semibold text-gray-300">
                                    {e.expense.group?.name}
                                  </span>
                                ),
                                expense: (
                                  <span className=" font-semibold text-gray-300">
                                    {e.expense.name}
                                  </span>
                                ),
                              }}
                            />
                            {e.expense.splitType !== SplitType.SETTLEMENT &&
                            e.expense.recurringId ? (
                              <RepeatIcon className="ml-1 inline align-[-1px]" />
                            ) : null}
                          </p>
                        )}

                        <div>
                          {getPaymentString(
                            t,
                            user,
                            e.expense.amount,
                            e.expense.paidBy,
                            e.amount,
                            e.expense.splitType === SplitType.SETTLEMENT,
                            e.expense.currency,
                            !!e.expense.deletedBy,
                          )}
                        </div>
                        <p className="text-xs text-gray-500">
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
                ))}
              </>
            )}
          </div>
          <div className="h-28"></div>
        </div>
      </MainLayout>
    </>
  );
};

ActivityPage.auth = true;

export default ActivityPage;
