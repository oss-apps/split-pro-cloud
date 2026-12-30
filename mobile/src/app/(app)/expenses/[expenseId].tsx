import { useIsPreview, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
} from 'react-native';

import { useCurrentUser } from '@/components/expense';
import { ExpenseDetails } from '@/components/expense-detail/ExpenseDetails';
import { usePaneInsets } from '@/components/twoPane/paneInsets';
import { usePaneNavigation } from '@/components/twoPane/paneNavigation';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { PaneTitle } from '@/components/twoPane/paneToolbar';
import { FoldedPlaceholder, useFoldIntoPane } from '@/components/twoPane/TwoPaneSync';
import { canChangeExpense } from '@/components/expense-detail/expenseDetail';
import { inShownOrder } from '@/components/expense-detail/listedExpense';
import { useListedExpense } from '@/components/expense-detail/useListedExpense';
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
  const headerHeight = useHeaderHeight();
  // Only for a pull, not for a refetch in the background (e.g. after adding a note).
  const [pulled, setPulled] = useState(false);
  // The note field is at the end and grows as you type: keep all of it above the keyboard.
  const scrollRef = useRef<ScrollViewInstance>(null);
  const isTypingNote = useRef(false);
  const showNoteField = useCallback(() => {
    if (isTypingNote.current) {
      scrollRef.current?.scrollToEnd();
    }
  }, []);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', showNoteField);
    return () => shown.remove();
  }, [showNoteField]);
  const utils = api.useUtils();
  const userId = useCurrentUser()?.id;
  const expenseQuery = api.user.getExpenseDetails.useQuery({ expenseId });
  const deleteMutation = api.user.deleteExpense.useMutation();

  const expense = expenseQuery.data;
  // Only to look at while the details load: anything that acts on the expense uses `expense`.
  const listed = useListedExpense(expenseId);
  const shown = expense
    ? {
        ...expense,
        expenseParticipants: inShownOrder(expense.expenseParticipants, listed?.expenseParticipants),
      }
    : expenseQuery.isLoading
      ? listed
      : undefined;
  const canChange = !!expense && undefined !== userId && canChangeExpense(expense, userId);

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
    ...(canChange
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
    ...(canChange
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
    if (shown && undefined !== userId) {
      return (
        <ExpenseDetails
          expense={shown}
          userId={userId}
          onTypingNote={(isTyping) => {
            isTypingNote.current = isTyping;
          }}
        />
      );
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

  const screen = (
    // Scrolls under the transparent header (overrides the layout's opaque header)
    <ScrollView
      ref={scrollRef}
      onLayout={showNoteField}
      onContentSizeChange={showNoteField}
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        pane.inPane ? { paddingTop: paneInsets.top, paddingBottom: paneInsets.bottom } : null,
        // iPad: a readable column, centered.
        isPad ? styles.readable : null,
      ]}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentInsetAdjustmentBehavior={pane.inPane ? 'never' : 'automatic'}
      refreshControl={
        <RefreshControl
          refreshing={pulled}
          onRefresh={() => {
            setPulled(true);
            void expenseQuery.refetch().finally(() => setPulled(false));
          }}
        />
      }
    >
      {content}
    </ScrollView>
  );

  return (
    <>
      {'android' === Platform.OS ? (
        // Edge to edge, the window doesn't resize for the keyboard. iOS insets the scroll view.
        <KeyboardAvoidingView
          style={styles.fill}
          behavior="padding"
          keyboardVerticalOffset={headerHeight}
        >
          {screen}
        </KeyboardAvoidingView>
      ) : (
        screen
      )}
      {!isPreview && actions.length ? <HeaderActions actions={actions} /> : null}
      <PaneTitle label={t('screens.expense')} />
    </>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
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
