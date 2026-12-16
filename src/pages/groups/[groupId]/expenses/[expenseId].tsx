import { EmptyState } from '~/components/EmptyState';
import Head from 'next/head';
import MainLayout from '~/components/Layout/MainLayout';
import { getServerAuthSessionForSSG } from '~/server/auth';
import { type User } from '@prisma/client';
import { api } from '~/utils/api';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { ChevronLeftIcon, PencilIcon } from 'lucide-react';
import ExpenseDetails from '~/components/Expense/ExpensePage';
import { DeleteExpense } from '~/components/Expense/DeleteExpense';
import { type NextPageWithUser } from '~/types';
import { useTranslation } from 'react-i18next';
import { receiptBaseUrl } from '~/server/storage';
import { Button } from '~/components/ui/button';

const ExpensesPage: NextPageWithUser<{ storagePublicUrl: string | null }> = ({
  user,
  storagePublicUrl,
}) => {
  const { t } = useTranslation();
  const router = useRouter();
  const expenseId = router.query.expenseId as string;
  const groupId = parseInt(router.query.groupId as string);

  const expenseQuery = api.group.getExpenseDetails.useQuery({ expenseId, groupId });

  return (
    <>
      <Head>
        <title>{t('balances.page_title')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout
        title={
          <div className="flex items-center justify-between gap-2">
            <Link href={`/groups/${groupId}`}>
              <ChevronLeftIcon className="mr-1 h-6 w-6" />
            </Link>
            <p className=" w-full text-center text-[16px] font-normal">
              {t('expense.details_title')}
            </p>
            <div></div>
          </div>
        }
        actions={
          // Archived groups are read-only
          expenseQuery.data?.group?.archivedAt ? null : (
            <div className="flex items-center gap-1">
              <DeleteExpense
                expenseId={expenseId}
                groupId={expenseQuery.data?.groupId ?? undefined}
              />
              <Link href={`/add?expenseId=${expenseId}`}>
                <Button variant="ghost">
                  <PencilIcon className="mr-1 h-4 w-4" />
                </Button>
              </Link>
            </div>
          )
        }
      >
        {expenseQuery.data ? (
          <ExpenseDetails
            user={user}
            expense={expenseQuery.data}
            storagePublicUrl={storagePublicUrl ?? undefined}
          />
        ) : expenseQuery.isSuccess || expenseQuery.error?.data?.code === 'NOT_FOUND' ? (
          <EmptyState id="expense-missing" onAction={() => void router.push('/activity')} />
        ) : expenseQuery.isError || expenseQuery.isPaused ? (
          <EmptyState
            id={expenseQuery.isPaused ? 'offline' : 'expense-error'}
            onAction={() => void expenseQuery.refetch()}
          />
        ) : null}
      </MainLayout>
    </>
  );
};

ExpensesPage.auth = true;

export async function getServerSideProps() {
  return {
    props: {
      storagePublicUrl: receiptBaseUrl(),
    },
  };
}

export default ExpensesPage;
