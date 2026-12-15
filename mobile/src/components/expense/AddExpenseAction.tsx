import { router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { Fab, type HeaderAction, HeaderActions, icons } from '@/components/ui';

export interface AddExpenseActionProps {
  /** Other header buttons for the screen, shown before the add button. */
  actions?: HeaderAction[];
}

/**
 * Android's extended FAB. On iOS the shared dock owns the expense action.
 */
export const AddExpenseAction: React.FC<AddExpenseActionProps> = ({ actions = [] }) => {
  const { t } = useTranslation();
  const addExpense = () => router.push('/add');

  if ('ios' === Platform.OS) {
    return actions.length ? <HeaderActions actions={actions} /> : null;
  }

  return (
    <>
      {actions.length ? <HeaderActions actions={actions} /> : null}
      <Fab icon={icons.add} label={t('balances.add_expense')} onPress={addExpense} />
    </>
  );
};
