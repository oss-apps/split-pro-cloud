import { EmptyState } from '~/components/EmptyState';
import { emptyCopy } from '~/utils/emptyStates';
import { RowList } from '~/components/ui/row-list';
import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import clsx from 'clsx';
import { Button } from '~/components/ui/button';
import { PlusIcon } from '@heroicons/react/24/solid';
import { getServerAuthSessionForSSG } from '~/server/auth';
import { type PaperGroup } from '~/utils/paperArt';
import { api, PREFETCH } from '~/utils/api';
import { CreateGroup } from '~/components/group/CreateGroup';
import Link from 'next/link';
import { GroupAvatar } from '~/components/ui/avatar';
import { toUIString } from '~/utils/numbers';
import { type NextPageWithUser } from '~/types';
import { Fragment } from 'react';
import { AdSlot, isFeedAdPosition } from '~/components/Ads/AdSlot';
import { getGroupBalanceSummary } from '~/utils/balances';
import { useTranslation } from 'react-i18next';

const BalancePage: NextPageWithUser = () => {
  const { t } = useTranslation();
  const groupQuery = api.group.getAllGroupsWithBalances.useQuery();
  const archivedQuery = api.group.getAllGroupsWithBalances.useQuery({ archived: true });
  const archivedGroups = archivedQuery.data ?? [];

  return (
    <>
      <Head>
        <title>{t('nav.groups')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout
        title={t('nav.groups')}
        actions={
          <CreateGroup>
            <PlusIcon className="h-6 w-6 text-primary" />
          </CreateGroup>
        }
      >
        <div className="mt-2">
          <RowList className="mt-5 gap-8 px-4 pb-36">
            {!groupQuery.data && (groupQuery.isPaused || groupQuery.isError) ? (
              <EmptyState
                id={groupQuery.isPaused ? 'offline' : 'groups-error'}
                onAction={() => void groupQuery.refetch()}
              />
            ) : groupQuery.isLoading ||
              (!groupQuery.data?.length && archivedQuery.isLoading) ? null : groupQuery.data
                ?.length === 0 ? (
              <EmptyState
                id={archivedGroups.length ? 'groups-archived' : 'groups-new'}
                compact={!!archivedGroups.length}
              >
                <CreateGroup>
                  <Button className="mt-3 rounded-full px-6">
                    {emptyCopy(t, 'groups-new').button}
                  </Button>
                </CreateGroup>
              </EmptyState>
            ) : (
              groupQuery.data?.map((g, index, groups) => {
                const { amount, currency, multiCurrency } = getGroupBalanceSummary(
                  g.balances,
                  g.defaultCurrency,
                );
                return (
                  <Fragment key={g.id}>
                    <GroupBalance
                      group={g}
                      settled={g.groupBalances.every((b) => !b.amount)}
                      amount={amount}
                      isPositive={amount >= 0 ? true : false}
                      currency={currency}
                      multiCurrency={multiCurrency}
                    />
                    {isFeedAdPosition(index, groups.length) ? (
                      <AdSlot listGap="gap-8" index={index} />
                    ) : null}
                  </Fragment>
                );
              })
            )}
            {archivedGroups.length ? (
              <section className="flex flex-col gap-6" aria-labelledby="archived-groups">
                <h2 id="archived-groups" className="text-sm font-semibold text-muted-foreground">
                  {t('groups.archived_groups')}
                </h2>
                {archivedGroups.map((g) => (
                  <Link key={g.id} href={`/groups/${g.id}`} className="opacity-70">
                    <div className="flex items-center gap-3">
                      <GroupAvatar group={g} />
                      <div className="text-foreground">{g.name}</div>
                    </div>
                  </Link>
                ))}
              </section>
            ) : null}
          </RowList>
        </div>
      </MainLayout>
    </>
  );
};

const GroupBalance: React.FC<{
  group: PaperGroup;
  settled: boolean;
  amount: number;
  isPositive: boolean;
  currency: string;
  multiCurrency: boolean;
}> = ({ group, amount, settled, isPositive, currency, multiCurrency }) => {
  const { t } = useTranslation();
  return (
    <Link href={`/groups/${group.id}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <GroupAvatar group={group} />
          <div className=" text-foreground">{group.name}</div>
        </div>
        <div>
          {settled ? (
            <div className="text-right text-sm text-muted-foreground">
              {emptyCopy(t, 'group-clear').title}
            </div>
          ) : amount === 0 ? (
            <div className="text-sm text-muted-foreground">
              {emptyCopy(t, 'settle-offset').title}
            </div>
          ) : (
            <>
              <div
                className={clsx(
                  'text-right text-xs',
                  isPositive ? 'text-positive' : 'text-negative',
                )}
              >
                {isPositive ? t('groups.you_lent') : t('groups.you_owe')}
              </div>
              <div className={`${isPositive ? 'text-positive' : 'text-negative'} text-right`}>
                {currency} {toUIString(amount)}
                {multiCurrency ? '*' : ''}
              </div>
            </>
          )}
        </div>
      </div>
    </Link>
  );
};

BalancePage.auth = true;

BalancePage.prefetch = (utils) => {
  void utils.group.getAllGroupsWithBalances.prefetch(undefined, PREFETCH);
  void utils.group.getAllGroupsWithBalances.prefetch({ archived: true }, PREFETCH);
};

export default BalancePage;
