import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { isSameDay, isToday, isYesterday } from 'date-fns';
import { Stack, router, useIsPreview } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Platform,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getNetForUser } from '~/utils/expenseLabels';

import { ReviewCard } from '@/components/ReviewCard';
import { ExpenseListItem, useCurrentUser } from '@/components/expense';
import { canChangeExpense } from '@/components/expense-detail/expenseDetail';
import { ArchivedNotice } from '@/components/group/ArchivedNotice';
import { GroupBalances, GroupSummary } from '@/components/group/GroupSummary';
import { InviteQrSheet } from '@/components/group/InviteQrSheet';
import { NoMembers } from '@/components/group/NoMembers';
import { shareInviteLink } from '@/components/group/invite';
import {
  retryGroupQuery,
  useGroupDetails,
  useGroupIdParam,
} from '@/components/group/useGroupDetails';
import { usePaneInsets } from '@/components/twoPane/paneInsets';
import { usePaneNavigation } from '@/components/twoPane/paneNavigation';
import { FoldedPlaceholder, useFoldIntoPane } from '@/components/twoPane/TwoPaneSync';
import { useGroupExit } from '@/components/group/useGroupExit';
import { useSideInsets } from '@/components/ui/ScreenInsets';
import {
  AndroidHeaderBack,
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
import { isPad, useLayoutMode } from '@/lib/twoPane';
import { PHONE_COLUMN, READABLE_COLUMN } from '@/lib/twoPaneRule';
import { colors, layout, spacing } from '@/theme/tokens';

type Expense = RouterOutputs['group']['getExpenses'][number];

/**
 * A group's balances and expenses, like the web's src/pages/groups/[groupId].tsx: the route, or
 * what the right pane shows (two panes).
 */
export const GroupDetail: React.FC<{ groupId: number }> = ({ groupId }) => {
  const { t } = useTranslation();
  const pane = usePaneNavigation();
  const paneInsets = usePaneInsets();
  // iPad in portrait: a readable column, the cover a card in it under the bar.
  const layoutMode = useLayoutMode();
  const { width } = useWindowDimensions();
  const headerHeight = useHeaderHeight();
  const column = isPad && 'column' === layoutMode && !pane.inPane;
  const columnPad = column ? Math.max(0, (width - READABLE_COLUMN) / 2) : 0;
  const user = useCurrentUser();
  const [segment, setSegment] = useState(0);
  const insets = useSafeAreaInsets();
  const side = useSideInsets();
  const [refreshing, setRefreshing] = useState(false);
  const [showingQr, setShowingQr] = useState(false);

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
  const addExpense = () => pane.open({ kind: 'add', params });

  // The art suits the bar's colors in light and dark; a photo can be anything. iOS buttons have a
  // surface of their own.
  const onPhoto = 'android' === Platform.OS && !!group?.image;

  const header = isPreview ? null : (
    <>
      {pane.inPane ? null : (
        <Stack.Screen
          options={{
            title: '',
            headerTransparent: true,
            headerShadowVisible: false,
            headerBackVisible: onPhoto ? false : undefined,
            headerLeft: onPhoto ? () => <AndroidHeaderBack /> : undefined,
          }}
        />
      )}
      {group ? (
        <HeaderActions
          grouped={onPhoto}
          actions={[
            // iPad: Stats one tap away in the pane's row, like the mockups.
            ...(pane.row
              ? [
                  {
                    label: t('groups.stats'),
                    icon: icons.stats,
                    onPress: () => router.push({ pathname: '/groups/[groupId]/stats', params }),
                  },
                ]
              : []),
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
                  onPress: () => router.push({ pathname: '/groups/[groupId]/stats', params }),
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
                      {
                        label: t('groups.show_qr'),
                        icon: icons.qrCode,
                        onPress: () => setShowingQr(true),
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
          id={notFound ? 'group-missing' : 'group-error'}
          error={groupQuery.error}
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
    expensesQuery.isSuccess &&
    !expenses.length;

  const summary = (inset?: boolean) => (
    <GroupSummary
      group={group}
      userId={user.id}
      groupBalances={group.groupBalances}
      members={members}
      showClear={0 === segment && !!expenses.length && !exit.isArchived}
      onInfo={() => router.push({ pathname: '/groups/[groupId]/info', params })}
      inset={inset}
    />
  );
  const quickActions = exit.isArchived ? (
    !expenses.length && expensesQuery.isSuccess ? null : (
      <ArchivedNotice onUnarchive={exit.unarchive} loading={exit.unarchiving} />
    )
  ) : (
    <View style={styles.actions}>
      <QuickActions
        actions={[
          {
            label: t('groups.add_expense'),
            icon: icons.add,
            onPress: addExpense,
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
  );
  // Nothing to switch between until someone joins.
  const segmentControl = hasNoMembers ? null : (
    <View style={styles.actions}>
      <SegmentedControl
        values={[t('balances.expenses'), t('tabs.balances')]}
        selectedIndex={segment}
        tintColor={colors.tintContainer as string}
        onChange={({ nativeEvent }) => setSegment(nativeEvent.selectedSegmentIndex)}
      />
    </View>
  );
  const noMembers = hasNoMembers ? (
    <NoMembers group={group} onShowQr={() => setShowingQr(true)} />
  ) : null;
  const balancesList =
    1 === segment &&
    !hasNoMembers &&
    (!!expenses.length || group.groupBalances.some((b) => b.amount)) ? (
      <GroupBalances userId={user.id} groupBalances={group.groupBalances} members={members} />
    ) : null;

  // iPad pane: the cover, balance and buttons in a phone-wide column; the list beside it.
  const listHeader = pane.wide ? (
    <View style={styles.header}>
      {segmentControl}
      {balancesList}
    </View>
  ) : (
    <View style={styles.header}>
      {summary(column || pane.row)}
      {quickActions}
      {isPreview ? null : <ReviewCard />}
      {segmentControl}
      {noMembers}
      {balancesList}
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
          id="group-expenses-error"
          error={expensesQuery.error}
          onAction={() => void expensesQuery.refetch()}
        />
      );
    }

    return (
      <EmptyState
        id={exit.isArchived ? 'group-archived-empty' : 'group-new'}
        loading={exit.unarchiving}
        onAction={exit.isArchived ? exit.unarchive : addExpense}
      />
    );
  })();

  const list = (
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
            canEdit={canChangeExpense({ ...item, group }, user.id)}
            receiver={
              'SETTLEMENT' === item.splitType
                ? item.expenseParticipants.find((participant) => participant.userId !== item.paidBy)
                    ?.user
                : undefined
            }
            net={getNetForUser(item, user.id)}
          />
        </SectionCell>
      )}
      ListHeaderComponent={listHeader}
      ListEmptyComponent={
        0 === segment || (!expenses.length && !group.groupBalances.some((b) => b.amount))
          ? (empty ?? undefined)
          : undefined
      }
      // This screen isn't padded by `ScreenInsets`: the cover runs under the bars, the rest doesn't.
      contentContainerStyle={[
        styles.content,
        { paddingLeft: side.left + columnPad, paddingRight: side.right + columnPad },
        column ? { paddingTop: headerHeight + spacing[2] } : null,
        pane.inPane ? { paddingBottom: paneInsets.bottom } : null,
        pane.row ? { paddingTop: paneInsets.top } : null,
      ]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          progressViewOffset={insets.top}
        />
      }
    />
  );

  return (
    <>
      {header}
      {pane.wide ? (
        <View style={styles.columns}>
          <ScrollView
            style={styles.summaryColumn}
            contentContainerStyle={[
              styles.header,
              { paddingTop: paneInsets.top, paddingBottom: paneInsets.bottom },
            ]}
          >
            {summary(true)}
            {quickActions}
            {noMembers}
          </ScrollView>
          {list}
        </View>
      ) : (
        list
      )}
      <InviteQrSheet group={group} visible={showingQr} onClose={() => setShowingQr(false)} />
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
  columns: { flex: 1, flexDirection: 'row' },
  summaryColumn: { width: PHONE_COLUMN + 2 * layout.sectionMargin, flexGrow: 0 },
  actions: {
    paddingHorizontal: layout.sectionMargin,
  },
  loading: {
    paddingVertical: spacing[8],
    alignItems: 'center',
  },
});

const GroupRoute = () => {
  const groupId = useGroupIdParam();
  const folded = useFoldIntoPane(
    Number.isInteger(groupId) ? { kind: 'group', groupId } : undefined,
  );
  return folded ? <FoldedPlaceholder /> : <GroupDetail groupId={groupId} />;
};

export default GroupRoute;
