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

  const expenseQuery = api.user.getExpenseDetails.useQuery({ expenseId });

  return (
    <>
      <Head>
        <title>{t('balances.page_title')}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout
        title={
          <div className="flex items-center gap-2">
            <Link href={`/activity`}>
              <ChevronLeftIcon className="mr-1 h-6 w-6" />
            </Link>
            <p className="text-[16px] font-normal">{t('expense.details_title')}</p>
          </div>
        }
        actions={
          <div className="flex items-center gap-1">
            {!expenseQuery.data?.deletedBy && !expenseQuery.data?.group?.archivedAt ? (
              <div className="flex items-center gap-1">
                <DeleteExpense expenseId={expenseId} />
                <Link href={`/add?expenseId=${expenseId}`}>
                  <Button variant="ghost">
                    <PencilIcon className="mr-1 h-4 w-4" />
                  </Button>
                </Link>
              </div>
            ) : null}
          </div>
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
