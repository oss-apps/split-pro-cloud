import { useIsPreview, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, RefreshControl, ScrollView, StyleSheet } from 'react-native';

import { ExpenseDetails } from '@/components/expense-detail/ExpenseDetails';
import { usePaneInsets } from '@/components/twoPane/paneInsets';
import { usePaneNavigation } from '@/components/twoPane/paneNavigation';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { PaneTitle } from '@/components/twoPane/paneToolbar';
import { FoldedPlaceholder, useFoldIntoPane } from '@/components/twoPane/TwoPaneSync';
import { canDeleteExpense, canEditExpense } from '@/components/expense-detail/expenseDetail';
import {
  EmptyState,
  FullScreenSpinner,
  type HeaderAction,
  HeaderActions,
  icons,
  toast,
} from '@/components/ui';
import { api } from '@/lib/api';
import { confirmAction } from '@/lib/dialogs';
import { haptics } from '@/lib/haptics';
import { isPad } from '@/lib/twoPane';
import { colors } from '@/theme/tokens';

/**
 * Expense details for group and non-group expenses, like the web's /expenses/[expenseId] and
 * /groups/[groupId]/expenses/[expenseId]. `user.getExpenseDetails` lets group members see any
 * expense of their group, so the optional `groupId` param isn't needed to load it.
 */
export const ExpenseDetail: React.FC<{ expenseId: string }> = ({ expenseId }) => {
  const { t } = useTranslation();
  const isPreview = useIsPreview();
  const pane = usePaneNavigation();
  const afterClose = useToastAfterClose();
  const paneInsets = usePaneInsets();
  // In a right pane nothing hides the spinner of a refetch in the background: show it for a pull.
  const [pulled, setPulled] = useState(false);
  const utils = api.useUtils();
  const meQuery = api.user.me.useQuery();
  const expenseQuery = api.user.getExpenseDetails.useQuery({ expenseId });
  const deleteMutation = api.user.deleteExpense.useMutation();

  const expense = expenseQuery.data;
  const userId = meQuery.data?.id;
  const canEdit = !!expense && canEditExpense(expense);
  const canDelete = !!expense && undefined !== userId && canDeleteExpense(expense, userId);

  const onDelete = () => {
    haptics.warning();
    confirmAction({
      destructive: true,
      title: t('expense.detail.delete_title'),
      message: t('expense.detail.delete_message'),
      confirmLabel: t('expense.detail.delete_confirm'),
      cancelLabel: t('common.cancel'),
      onConfirm: () =>
        deleteMutation.mutate(
          { expenseId },
          {
            onSuccess: () => {
              Promise.all([
                utils.user.invalidate(),
                utils.group.invalidate(),
                utils.recurring.invalidate(),
              ]).catch(console.error);
              const message = t('expense.detail.deleted');
              afterClose(() => toast.success(message));
              pane.close();
            },
            onError: (error) => toast.error(error.message || t('expense.detail.delete_failed')),
          },
        ),
    });
  };

  const actions: HeaderAction[] = [
    ...(canEdit
      ? [
          {
            label:
              'ios' === Platform.OS ? t('expense.detail.edit_short') : t('expense.detail.edit'),
            icon: 'ios' === Platform.OS ? undefined : icons.edit,
            sideIcon: icons.edit,
            onPress: () => pane.open({ kind: 'add', params: { expenseId } }),
          },
        ]
      : []),
    ...(canDelete
      ? [
          {
            label: t('common.more'),
            icon: icons.more,
            loading: deleteMutation.isLoading,
            menu: [
              {
                label: t('expense.detail.delete'),
                icon: icons.trash,
                destructive: true,
                onPress: onDelete,
              },
            ],
          },
        ]
      : []),
  ];

  const isNotFound = 'NOT_FOUND' === expenseQuery.error?.data?.code;

  const content = (() => {
    if (expense && undefined !== userId) {
      return <ExpenseDetails expense={expense} userId={userId} />;
    }

    if (expenseQuery.isError) {
      return isNotFound ? (
        <EmptyState id="expense-missing" />
      ) : (
        <EmptyState
          id="expense-error"
          error={expenseQuery.error}
          onAction={() => void expenseQuery.refetch()}
        />
      );
    }

    return <FullScreenSpinner grouped />;
  })();

  return (
    <>
      {/* Scrolls under the transparent header (overrides the layout's opaque header) */}
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          pane.inPane ? { paddingTop: paneInsets.top, paddingBottom: paneInsets.bottom } : null,
          // iPad: a readable column, centered.
          isPad ? styles.readable : null,
        ]}
        contentInsetAdjustmentBehavior={pane.inPane ? 'never' : 'automatic'}
        refreshControl={
          <RefreshControl
            refreshing={pane.inPane ? pulled : expenseQuery.isRefetching}
            onRefresh={() => {
              setPulled(true);
              void expenseQuery.refetch().finally(() => setPulled(false));
            }}
          />
        }
      >
        {content}
      </ScrollView>
      {!isPreview && actions.length ? <HeaderActions actions={actions} /> : null}
      <PaneTitle label={t('screens.expense')} />
    </>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    flexGrow: 1,
  },
  readable: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
});

/** The route: `groupId` may come too (the web's group expense URL), but isn't needed. */
const ExpenseRoute = () => {
  const { expenseId } = useLocalSearchParams<{ expenseId: string; groupId?: string }>();
  const folded = useFoldIntoPane(expenseId ? { kind: 'expense', expenseId } : undefined);
  return folded ? <FoldedPlaceholder /> : <ExpenseDetail expenseId={expenseId} />;
};

export default ExpenseRoute;
