import { EmptyState } from '~/components/EmptyState';
import Router from 'next/router';
import { RowList } from '~/components/ui/row-list';
import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import clsx from 'clsx';
import { Button } from '~/components/ui/button';
import { ArrowUpOnSquareIcon } from '@heroicons/react/24/outline';
import { type User } from '@prisma/client';
import { api, PREFETCH } from '~/utils/api';
import Link from 'next/link';
import { toUIString } from '~/utils/numbers';
import { UserAvatar } from '~/components/ui/avatar';
import { type NextPageWithUser } from '~/types';
import useEnableAfter from '~/hooks/useEnableAfter';
import { LoadingSpinner } from '~/components/ui/spinner';
import { NotificationModal } from '~/components/NotificationModal';
import { GetServerSideProps } from 'next';
import { Fragment } from 'react';
import { AdSlot, isFeedAdPosition } from '~/components/Ads/AdSlot';
import { AppDownloadCard } from '~/components/AppDownload';
import { useTranslation } from 'react-i18next';

const BalancePage: NextPageWithUser = () => {
  const { t } = useTranslation();

  function shareWithFriends() {
    if (navigator.share) {
      navigator
        .share({
          title: 'SplitPro',
          text: t('balances.share_text'),
          url: 'https://splitpro.app',
        })
        .then(() => console.log('Successful share'))
        .catch((error) => console.log('Error sharing', error));
    }
  }

  const balanceQuery = api.user.getBalances.useQuery();
  const checkGroups =
    !!balanceQuery.data?.balances.length && balanceQuery.data.balances.every((b) => !b.amount);
  const groups = api.group.getAllGroupsWithBalances.useQuery(undefined, { enabled: checkGroups });
  const showProgress = useEnableAfter(350);

  return (
    <>
      <Head>
        <title>{t('balances.page_title')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout
        title={t('nav.balances')}
        actions={
          typeof window !== 'undefined' && !!window.navigator?.share ? (
            <Button variant="ghost" onClick={shareWithFriends}>
              <ArrowUpOnSquareIcon className="h-6 w-6 " />
            </Button>
          ) : (
            <div className="h-6 w-10" />
          )
        }
      >
        <NotificationModal />
        <AppDownloadCard className="mx-4 mb-4" />
        <div className="">
          <div className="mx-4 flex items-stretch justify-between gap-4">
            {balanceQuery.data?.youOwe.length ? (
              <div className="w-1/2  rounded-2xl border px-2 py-2">
                {/* <ArrowLeftCircleIcon className=" h-6 w-6 rotate-45 transform text-muted-foreground" /> */}
                <div className="mt-2 px-1">
                  <div className="flex items-center justify-center gap-2 text-center">
                    {/* <ArrowLeftCircleIcon className=" h-6 w-6 rotate-45 transform text-negative" /> */}
                    <p className="text-sm">{t('balances.you_owe')}</p>
                  </div>
                </div>
                <div className="mb-2 mt-4 flex flex-wrap justify-center gap-1">
                  {balanceQuery.data?.youOwe.map((b, index) => (
                    <span key={b.currency} className="flex gap-1">
                      <span className="text-negative">
                        {b.currency.toUpperCase()} {toUIString(b.amount)}
                      </span>
                      {index !== balanceQuery.data.youOwe.length - 1 ? (
                        <span className="">+</span>
                      ) : null}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
            {balanceQuery.data?.youGet.length ? (
              <div className="w-1/2 rounded-2xl border  px-2 py-2 ">
                <div className="mt-2 flex flex-col justify-center bg-opacity-40 px-1">
                  <div className="flex items-center justify-center gap-2">
                    <p className="text-sm">{t('balances.you_get')}</p>
                  </div>
                </div>
                <div className="mb-2 mt-4 flex flex-wrap justify-center gap-1">
                  {balanceQuery.data?.youGet.map((b, index) => (
                    <span key={b.currency} className="flex gap-1">
                      <p className=" text-positive">
                        {b.currency.toUpperCase()} {toUIString(b.amount)}
                      </p>{' '}
                      {index !== balanceQuery.data.youGet.length - 1 ? (
                        <span className="text-muted-foreground">+</span>
                      ) : null}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <RowList className="mt-5 gap-8 px-4 pb-36">
            {checkGroups && groups.data?.every((g) => g.groupBalances.every((b) => !b.amount)) && (
              <EmptyState compact id="balances-clear" />
            )}
            {!balanceQuery.data && (balanceQuery.isPaused || balanceQuery.isError) ? (
              <EmptyState
                id={balanceQuery.isPaused ? 'offline' : 'balances-error'}
                onAction={() => void balanceQuery.refetch()}
              />
            ) : balanceQuery.isLoading ? (
              showProgress ? (
                <div className="flex h-full w-full items-center justify-center">
                  <LoadingSpinner className="text-primary" />
                </div>
              ) : null
            ) : null}

            {balanceQuery.data?.balances.map((b, index, balances) => (
              <Fragment key={b.friend.id}>
                <FriendBalance
                  id={b.friend.id}
                  friend={b.friend}
                  amount={b.amount}
                  isPositive={b.amount > 0}
                  currency={b.currency}
                  hasMore={b.hasMore}
                />
                {isFeedAdPosition(index, balances.length) ? (
                  <AdSlot listGap="gap-8" index={index} />
                ) : null}
              </Fragment>
            ))}

            {balanceQuery.data?.balances.length === 0 ? (
              <EmptyState id="balances-new" onAction={() => void Router.push('/add')} />
            ) : null}
          </RowList>
        </div>
      </MainLayout>
    </>
  );
};

const FriendBalance: React.FC<{
  friend: User;
  amount: number;
  isPositive: boolean;
  currency: string;
  id: number;
  hasMore?: boolean;
}> = ({ friend, amount, isPositive, currency, id, hasMore }) => {
  const { t } = useTranslation();
  return (
    <Link className="flex items-center justify-between" href={`/balances/${id}`}>
      <div className="flex items-center gap-3">
        <UserAvatar user={friend} />
        <div className=" text-foreground">{friend.name ?? friend.email}</div>
      </div>
      {amount === 0 ? (
        <div>
          <p className="text-xs">{t('balances.settled_up')}</p>
        </div>
      ) : (
        <div>
          <div
            className={clsx('text-right text-xs', isPositive ? 'text-positive' : 'text-negative')}
          >
            {isPositive ? t('balances.you_get_short') : t('balances.you_owe_short')}
          </div>
          <div className={`${isPositive ? 'text-positive' : 'text-negative'} flex text-right`}>
            {currency} {toUIString(amount)}
            <span className="mt-0.5 text-xs">{hasMore ? '*' : ''}</span>
          </div>
        </div>
      )}
    </Link>
  );
};

BalancePage.auth = true;

BalancePage.prefetch = (utils) => void utils.user.getBalances.prefetch(undefined, PREFETCH);

// export const getServerSideProps = (async () => {

//   return { props: { webPushKey: env } };
// }) satisfies GetServerSideProps<{ webPushKey: string }>;

export default BalancePage;
