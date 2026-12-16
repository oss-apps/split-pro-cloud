import { EmptyState } from '~/components/EmptyState';
import Router from 'next/router';
import { type NextPage } from 'next';
import React from 'react';
import MainLayout from '~/components/Layout/MainLayout';
import { useTranslation } from 'react-i18next';

const ExpensesPage: NextPage = () => {
  const { t } = useTranslation();
  return (
    <MainLayout>
      <div className="container mx-auto px-4">
        <h1 className="text-2xl font-semibold">{t('expense.list_title')}</h1>
        <EmptyState id="expenses-index" onAction={() => void Router.push('/add')} />
      </div>
    </MainLayout>
  );
};

export default ExpensesPage;
