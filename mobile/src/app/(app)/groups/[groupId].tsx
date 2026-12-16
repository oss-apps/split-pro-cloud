import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { isSameDay, isToday, isYesterday } from 'date-fns';
import { Stack, router, useIsPreview } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getNetForUser } from '~/utils/expenseLabels';

import { ExpenseListItem, useCurrentUser } from '@/components/expense';
import { ArchivedNotice } from '@/components/group/ArchivedNotice';
import { SpendingSheet } from '@/components/expense/SpendingSheet';
import { GroupBalances, GroupSummary } from '@/components/group/GroupSummary';
import { NoMembers } from '@/components/group/NoMembers';
import { shareInviteLink } from '@/components/group/invite';
import {
  retryGroupQuery,
  useGroupDetails,
  useGroupIdParam,
} from '@/components/group/useGroupDetails';
import { useGroupExit } from '@/components/group/useGroupExit';
import {
  EmptyState,
  FullScreenSpinner,
  HeaderActions,
  QuickActions,
  SectionHeader,
  Screen,
  SectionCell,
  Spinner,
  icons,
} from '@/components/ui';
import { type RouterOutputs, api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { colors, layout, spacing } from '@/theme/tokens';

type Expense = RouterOutputs['group']['getExpenses'][number];

/** A group's balances and expenses, like the web's src/pages/groups/[groupId].tsx. */
const GroupDetail = () => {
  const { t } = useTranslation();
  const groupId = useGroupIdParam();
  const user = useCurrentUser();
  const [statsOpen, setStatsOpen] = useState(false);
  const [segment, setSegment] = useState(0);
  const insets = useSafeAreaInsets();
  const [refreshing, setRefreshing] = useState(false);

  const { query: groupQuery, group, notFound } = useGroupDetails(groupId);
  const expensesQuery = api.group.getExpenses.useQuery(
    { groupId },
    { enabled: Number.isInteger(groupId), retry: retryGroupQuery },
  );
  const exit = useGroupExit(group, user?.id);
  // A long-pressed row in the Groups tab shows this screen as a preview, which has no header.
  const isPreview = useIsPreview();

  const expenses = useMemo(() => expensesQuery.data ?? [], [expensesQuery.data]);
  // The server returns expenses newest first.
  const sections = useMemo(
    () =>
      expenses.reduce<{ key: string; date: Date; data: Expense[] }[]>((result, expense, index) => {
        const previous = expenses[index - 1];
        const last = result[result.length - 1];

        if (!last || !previous || !isSameDay(expense.expenseDate, previous.expenseDate)) {
          result.push({ key: expense.id, date: expense.expenseDate, data: [expense] });
        } else {
          last.data.push(expense);
        }

        return result;
      }, []),
    [expenses],
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    Promise.all([groupQuery.refetch(), expensesQuery.refetch()]).finally(() =>
      setRefreshing(false),
    );
  }, [groupQuery, expensesQuery]);

  const params = { groupId: String(groupId) };

  const header = isPreview ? null : (
    <>
      <Stack.Screen options={{ title: '', headerTransparent: true, headerShadowVisible: false }} />
      {group ? (
        <HeaderActions
          actions={[
            {
              label: t('common.more'),
              icon: icons.more,
              loading: exit.loading,
              menu: [
                {
                  label: t('groups.info'),
                  icon: icons.infoOutline,
                  onPress: () => router.push({ pathname: '/groups/[groupId]/info', params }),
                },
                {
                  label: t('groups.stats'),
                  icon: icons.stats,
                  onPress: () => setStatsOpen(true),
                },
                // An archived group is read-only
                ...(exit.isArchived
                  ? []
                  : [
                      {
                        label: t('groups.add_members'),
                        icon: icons.groupAdd,
                        onPress: () =>
                          router.push({ pathname: '/groups/[groupId]/add-members', params }),
                      },
                      {
                        label: t('groups.share_invite_link'),
                        icon: icons.share,
                        onPress: () => void shareInviteLink(group, t),
                      },
                    ]),
                ...exit.actions.map((action) => ({
                  label: action.label,
                  icon: action.icon,
                  destructive: action.destructive,
                  onPress: action.onPress,
                })),
              ],
            },
          ]}
        />
      ) : null}
    </>
  );

  if (notFound || (!group && groupQuery.isError)) {
    return (
      <Screen edges={[]} background="grouped">
        {header}
        <EmptyState
          icon={notFound ? icons.groups : icons.error}
          title={notFound ? t('groups.not_found') : t('groups.group_load_error')}
          description={notFound ? t('groups.not_found_description') : groupQuery.error?.message}
          actionLabel={notFound ? undefined : t('common.retry')}
          onAction={notFound ? undefined : onRefresh}
        />
      </Screen>
    );
  }

  if (!group || !user) {
    return (
      <>
        {header}
        <FullScreenSpinner grouped />
      </>
    );
  }

  const members = group.groupUsers.map((groupUser) => groupUser.user);
  const hasNoMembers =
    !exit.isArchived &&
    1 === group.groupUsers.length &&
    !expensesQuery.isLoading &&
    !expenses.length;

  const listHeader = (
    <View style={styles.header}>
      <GroupSummary
        group={group}
        userId={user.id}
        groupBalances={group.groupBalances}
        members={members}
        onInfo={() => router.push({ pathname: '/groups/[groupId]/info', params })}
      />
      {exit.isArchived ? (
        <ArchivedNotice onUnarchive={exit.unarchive} loading={exit.unarchiving} />
      ) : (
        <View style={styles.actions}>
          <QuickActions
            actions={[
              {
                label: t('groups.add_expense'),
                icon: icons.add,
                onPress: () => router.push({ pathname: '/add', params }),
              },
              {
                label: t('groups.settle_up'),
                icon: icons.settle,
                onPress: () => router.push({ pathname: '/settle-up', params }),
              },
              {
                label: t('groups.invite'),
                icon: icons.share,
                onPress: () => void shareInviteLink(group, t),
              },
            ]}
          />
        </View>
      )}
      <View style={styles.actions}>
        <SegmentedControl
          values={[t('balances.expenses'), t('tabs.balances')]}
          selectedIndex={segment}
          tintColor={colors.tintContainer as string}
          onChange={({ nativeEvent }) => setSegment(nativeEvent.selectedSegmentIndex)}
        />
      </View>
      {hasNoMembers ? <NoMembers group={group} /> : null}
      {1 === segment ? (
        <GroupBalances
          groupId={group.id}
          userId={user.id}
          groupBalances={group.groupBalances}
          members={members}
        />
      ) : null}
    </View>
  );

  const empty = (() => {
    if (hasNoMembers) {
      return null;
    }

    if (expensesQuery.isLoading) {
      return (
        <View style={styles.loading}>
          <Spinner />
        </View>
      );
    }

    if (expensesQuery.isError) {
      return (
        <EmptyState
          icon={icons.error}
          title={t('groups.group_load_error')}
          description={expensesQuery.error.message}
          actionLabel={t('common.retry')}
          onAction={() => void expensesQuery.refetch()}
        />
      );
    }

    return (
      <EmptyState
        icon={icons.receipt}
        title={t('groups.no_expenses')}
        description={exit.isArchived ? undefined : t('groups.no_expenses_description')}
        actionLabel={exit.isArchived ? undefined : t('groups.add_expense')}
        onAction={exit.isArchived ? undefined : () => router.push({ pathname: '/add', params })}
      />
    );
  })();

  return (
    <>
      {header}
      <SectionList
        style={styles.list}
        sections={0 === segment ? sections : []}
        keyExtractor={(expense) => expense.id}
        // Scrolls under the transparent header.
        contentInsetAdjustmentBehavior="never"
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section: { date } }) => (
          <SectionHeader
            large
            title={
              isToday(date)
                ? t('activity.today')
                : isYesterday(date)
                  ? t('activity.yesterday')
                  : formatDate(date)
            }
          />
        )}
        renderItem={({ item, index, section }) => (
          <SectionCell
            list
            dividerInset={58}
            first={0 === index}
            last={index === section.data.length - 1}
          >
            <ExpenseListItem
              groupedByDay
              expense={item}
              currentUserId={user.id}
              paidBy={item.paidByUser}
              payers={item.expenseParticipants}
              receiver={
                'SETTLEMENT' === item.splitType
                  ? item.expenseParticipants.find(
                      (participant) => participant.userId !== item.paidBy,
                    )?.user
                  : undefined
              }
              net={getNetForUser(item, user.id)}
            />
          </SectionCell>
        )}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={0 === segment ? (empty ?? undefined) : undefined}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            progressViewOffset={insets.top}
          />
        }
      />
      <SpendingSheet
        groupId={groupId}
        firstExpenseAt={expenses[expenses.length - 1]?.createdAt}
        visible={statsOpen}
        onClose={() => setStatsOpen(false)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  list: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    flexGrow: 1,
    paddingBottom: spacing[12],
  },
  header: {
    gap: spacing[4],
    paddingBottom: spacing[2],
  },
  actions: {
    paddingHorizontal: layout.sectionMargin,
  },
  loading: {
    paddingVertical: spacing[8],
    alignItems: 'center',
  },
});

export default GroupDetail;
