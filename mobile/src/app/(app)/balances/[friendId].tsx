import { MenuView } from '@expo/ui/community/menu';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  I18nManager,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { isNewMonth } from '~/utils/dates';
import { getNetWithFriend, hasShareWithFriend } from '~/utils/expenseLabels';
import { getSettleableCurrencies } from '~/utils/settleUp';

import { ExpenseListItem, MonthHeader, useCurrentUser } from '@/components/expense';
import { canChangeExpense } from '@/components/expense-detail/expenseDetail';
import { buildFriendExpensesCsv, shareCsv } from '@/components/friend/exportCsv';
import { FriendSummary } from '@/components/friend/FriendSummary';
import {
  Avatar,
  EmptyState,
  FullScreenSpinner,
  HeaderActions,
  Icon,
  Screen,
  SectionCell,
  Text,
  icons,
  toast,
} from '@/components/ui';
import { useSideInsets } from '@/components/ui/ScreenInsets';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { usePaneNavigation } from '@/components/twoPane/paneNavigation';
import { PaneTitle } from '@/components/twoPane/paneToolbar';
import { usePaneInsets } from '@/components/twoPane/paneInsets';
import { FoldedPlaceholder, useFoldIntoPane } from '@/components/twoPane/TwoPaneSync';
import { api } from '@/lib/api';
import { confirmAction, showMessage } from '@/lib/dialogs';
import { goBackOr } from '@/lib/navigation';
import { PHONE_COLUMN } from '@/lib/twoPaneRule';
import { androidHeaderPill, colors, layout, spacing, useSchemeColor } from '@/theme/tokens';

const BUTTON_SIZE = 'android' === Platform.OS ? 48 : 44;
const glass = 'ios' === Platform.OS && isLiquidGlassAvailable();

/** Expense tiles can visually bridge the two glass shapes. Center the fade on
 * the gap (on iOS: 16pt inset + 44pt Back + half the 12pt gap), outside the list. */
const BackGapFade = ({ headerHeight }: { headerHeight: number }) => {
  const { top, left, right } = useSafeAreaInsets();
  const background = useSchemeColor('groupedBackground');
  const start = I18nManager.isRTL ? right : left;
  const centerY = 'android' === Platform.OS ? (top + headerHeight) / 2 : top + BUTTON_SIZE / 2;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: centerY - BUTTON_SIZE, start }}>
      <Svg width={3 * BUTTON_SIZE} height={2 * BUTTON_SIZE} accessible={false}>
        <Defs>
          <RadialGradient id="gap" cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="40%" stopColor={background} stopOpacity={0.98} />
            <Stop offset="100%" stopColor={background} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#gap)" />
      </Svg>
    </View>
  );
};

/** Port of the web's src/pages/balances/[friendId].tsx: the route, or the right pane's friend. */
export const FriendBalance: React.FC<{ friendId: number }> = ({ friendId }) => {
  const { t } = useTranslation();
  const pane = usePaneNavigation();
  const afterClose = useToastAfterClose();
  const paneInsets = usePaneInsets();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const side = useSideInsets();
  const headerHeight = useHeaderHeight();
  const topInset = 'android' === Platform.OS ? headerHeight : 0;
  const enabled = Number.isInteger(friendId) && 0 < friendId;
  const currentUser = useCurrentUser();
  const utils = api.useUtils();

  const friendQuery = api.user.getFriend.useQuery({ friendId }, { enabled });
  const expensesQuery = api.user.getExpensesWithFriend.useQuery({ friendId }, { enabled });
  const balancesQuery = api.user.getBalancesWithFriend.useQuery({ friendId }, { enabled });
  const breakdownQuery = api.user.getBalanceBreakdownWithFriend.useQuery({ friendId }, { enabled });
  const deleteFriendMutation = api.user.deleteFriend.useMutation();

  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const friend = friendQuery.data;
  const friendName = friend?.name ?? friend?.email ?? '';
  const expenses = useMemo(() => expensesQuery.data ?? [], [expensesQuery.data]);
  const balances = balancesQuery.data ?? [];
  // The export keeps every expense; the list skips those where neither owes the other anything.
  const listedExpenses = useMemo(
    () =>
      currentUser
        ? expenses.filter((expense) => hasShareWithFriend(expense, currentUser.id, friendId))
        : [],
    [currentUser, expenses, friendId],
  );
  // One inset-grouped section per month, like a statement.
  const sections = useMemo(
    () =>
      listedExpenses.reduce<{ key: string; date: Date; data: typeof listedExpenses }[]>(
        (result, expense, index) => {
          const previous = listedExpenses[index - 1];
          const last = result[result.length - 1];

          if (!last || isNewMonth(expense.expenseDate, previous?.expenseDate)) {
            result.push({ key: expense.id, date: expense.expenseDate, data: [expense] });
          } else {
            last.data.push(expense);
          }

          return result;
        },
        [],
      ),
    [listedExpenses],
  );
  const canSettle = 0 < getSettleableCurrencies(breakdownQuery.data ?? []).length;

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    Promise.all([
      friendQuery.refetch(),
      expensesQuery.refetch(),
      balancesQuery.refetch(),
      breakdownQuery.refetch(),
    ]).finally(() => setRefreshing(false));
  }, [friendQuery, expensesQuery, balancesQuery, breakdownQuery]);

  const removeFriend = useCallback(async () => {
    try {
      await deleteFriendMutation.mutateAsync({ friendId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('balances.friend.remove_failed'));
      return;
    }

    const message = t('balances.friend.removed', { name: friendName });
    afterClose(() => toast.success(message));
    utils.user.invalidate().catch(console.error);
    pane.close();
  }, [deleteFriendMutation, friendId, friendName, t, utils, pane, afterClose]);

  const confirmRemove = useCallback(() => {
    // Same rule as the server: only friends without outstanding balances can be removed.
    if (balances.length) {
      showMessage(
        t('balances.friend.remove_blocked_title'),
        t('balances.friend.remove_blocked'),
        t('balances.ok'),
      );
      return;
    }

    confirmAction({
      title: t('balances.friend.remove_confirm_title'),
      message: t('balances.friend.remove_confirm', { name: friendName }),
      confirmLabel: t('balances.friend.remove_action'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => void removeFriend(),
    });
  }, [balances.length, friendName, removeFriend, t]);

  const exportExpenses = useCallback(async () => {
    if (!currentUser) {
      return;
    }

    setExporting(true);
    try {
      const csv = buildFriendExpensesCsv({
        expenses,
        currentUserId: currentUser.id,
        friendId,
        friendName,
      });
      const shared = await shareCsv(
        csv,
        t('balances.friend.export_file_name', { name: friendName }),
        t('balances.friend.export_title', { name: friendName }),
      );
      if (!shared) {
        toast.error(t('balances.friend.export_unavailable'));
      }
    } catch (error) {
      console.error(error);
      toast.error(t('balances.friend.export_failed'));
    } finally {
      setExporting(false);
    }
  }, [currentUser, expenses, friendId, friendName, t]);

  const isLoading =
    friendQuery.isLoading || expensesQuery.isLoading || balancesQuery.isLoading || !currentUser;

  if (!enabled || (!isLoading && !friendQuery.isError && !friend)) {
    return (
      <Screen edges={[]} background="grouped">
        <EmptyState id="friend-missing" />
      </Screen>
    );
  }

  if (friendQuery.isError || expensesQuery.isError || balancesQuery.isError) {
    return (
      <Screen edges={[]} background="grouped">
        <EmptyState
          id="friend-error"
          error={friendQuery.error ?? expensesQuery.error ?? balancesQuery.error}
          onAction={onRefresh}
        />
      </Screen>
    );
  }

  if (isLoading || !friend || !currentUser) {
    return <FullScreenSpinner grouped />;
  }

  const addExpense = () => pane.open({ kind: 'add', params: { friendId: String(friendId) } });
  const settleUp = () => {
    if (canSettle) router.push({ pathname: '/settle-up', params: { friendId: String(friendId) } });
  };
  // UIKit collapses the trailing buttons into an overflow menu if the glass groups get too close.
  const reservedWidth = 'ios' === Platform.OS ? 236 : 208;
  const contactWidth = Math.min(320, Math.max(64, width - reservedWidth));
  const contact = () => (
    <MenuView
      title={friendName}
      actions={[
        {
          id: 'settle',
          title: t('balances.friend.settle_up'),
          image: icons.settle.ios,
          attributes: { disabled: !canSettle },
        },
        {
          id: 'export',
          title: t('balances.friend.export'),
          image: icons.export.ios,
          attributes: { disabled: exporting || !expenses.length },
        },
        {
          id: 'remove',
          title: t('balances.friend.remove'),
          image: icons.trash.ios,
          attributes: { destructive: true, disabled: deleteFriendMutation.isLoading },
        },
      ]}
      onPressAction={({ nativeEvent }) => {
        if ('settle' === nativeEvent.event) settleUp();
        if ('export' === nativeEvent.event) void exportExpenses();
        if ('remove' === nativeEvent.event) confirmRemove();
      }}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${friendName}, ${t('common.more')}`}
        style={[styles.contact, { maxWidth: contactWidth }]}
      >
        <Avatar
          id={friend.id}
          name={friend.name}
          email={friend.email}
          image={friend.image}
          size={32}
        />
        <Text variant="headline" numberOfLines={1} style={styles.name}>
          {friendName}
        </Text>
      </View>
    </MenuView>
  );

  const summary = (
    <FriendSummary
      balances={balances}
      breakdown={breakdownQuery.data}
      settled={
        !!sections.length &&
        !balances.some((b) => b.amount) &&
        !!breakdownQuery.data?.every(
          (b) => !b.total && !b.nonGroup && b.groups.every((g) => !g.amount),
        )
      }
    />
  );

  const list = (
    <SectionList
      style={styles.list}
      sections={sections}
      keyExtractor={(expense) => expense.id}
      // Scrolls under the transparent header (in a pane: from the pane's top).
      contentInsetAdjustmentBehavior={pane.inPane ? 'never' : 'automatic'}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) => <MonthHeader date={section.date} />}
      renderItem={({ item, index, section }) => (
        <SectionCell first={0 === index} last={index === section.data.length - 1}>
          <ExpenseListItem
            expense={item}
            currentUserId={currentUser.id}
            paidBy={item.paidBy === currentUser.id ? currentUser : friend}
            receiver={
              'SETTLEMENT' === item.splitType
                ? item.paidBy === currentUser.id
                  ? friend
                  : currentUser
                : undefined
            }
            payers={item.payers}
            groupName={item.group?.name}
            canEdit={canChangeExpense(item, currentUser.id)}
            net={getNetWithFriend(item, currentUser.id, friendId)}
          />
        </SectionCell>
      )}
      ListHeaderComponent={
        pane.wide ? undefined : (
          <>
            {/* In a right pane, the name and its menu head the page instead of the bar. */}
            {pane.inPane && !pane.row ? (
              glass ? (
                <GlassView isInteractive style={styles.paneContact}>
                  {contact()}
                </GlassView>
              ) : (
                <View style={[styles.paneContact, { backgroundColor: colors.secondaryFill }]}>
                  {contact()}
                </View>
              )
            ) : null}
            {summary}
          </>
        )
      }
      ListEmptyComponent={
        <EmptyState id="friend-new" values={{ name: friendName }} onAction={addExpense} />
      }
      contentContainerStyle={[
        styles.content,
        { paddingTop: pane.inPane ? paneInsets.top : topInset },
        pane.inPane ? { paddingBottom: paneInsets.bottom } : null,
      ]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          progressViewOffset={topInset}
        />
      }
    />
  );

  return (
    <>
      {pane.inPane ? null : (
        <Stack.Screen
          options={{
            headerTransparent: true,
            headerShadowVisible: false,
            headerLargeTitleEnabled: false,
            ...('ios' === Platform.OS
              ? { headerBackVisible: true, headerLeft: contact }
              : {
                  headerBackVisible: false,
                  headerLeft: () => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('common.back')}
                      onPress={() => goBackOr()}
                      android_ripple={{ color: colors.highlight, borderless: true, radius: 24 }}
                      style={styles.back}
                    >
                      <Icon name={icons.chevronLeft} size={24} color={colors.tint} />
                    </Pressable>
                  ),
                  headerTitle: contact,
                }),
          }}
        />
      )}
      {pane.row ? (
        <PaneTitle
          label={friendName}
          person={friend}
          menu={[
            {
              label: t('balances.friend.settle_up'),
              icon: icons.settle,
              disabled: !canSettle,
              onPress: settleUp,
            },
            {
              label: t('balances.friend.export'),
              icon: icons.export,
              disabled: exporting || !expenses.length,
              onPress: () => void exportExpenses(),
            },
            {
              label: t('balances.friend.remove'),
              icon: icons.trash,
              destructive: true,
              disabled: deleteFriendMutation.isLoading,
              onPress: confirmRemove,
            },
          ]}
        />
      ) : null}
      <HeaderActions
        grouped
        actions={[
          {
            label: t('balances.friend.settle_up'),
            icon: icons.settle,
            disabled: !canSettle,
            onPress: settleUp,
          },
          { label: t('balances.friend.add_expense'), icon: icons.add, onPress: addExpense },
        ]}
      />
      {pane.wide ? (
        <View style={styles.columns}>
          <ScrollView
            style={styles.summaryColumn}
            contentContainerStyle={{ paddingTop: paneInsets.top, paddingBottom: paneInsets.bottom }}
          >
            {summary}
          </ScrollView>
          {list}
        </View>
      ) : (
        list
      )}
      {/* With the bars on the side (iPhone Duo), or in a pane, there's no Back button up here. */}
      {side.barsOnSide || pane.inPane ? null : <BackGapFade headerHeight={headerHeight} />}
      {/* UIKit supplies its own scroll-edge effect. On Android, fade only under the status icons. */}
      {'android' === Platform.OS && insets.top > 0 ? (
        <View pointerEvents="none" style={styles.statusEdge}>
          <Svg width="100%" height={insets.top + spacing[3]} accessible={false}>
            <Defs>
              <LinearGradient id="status" x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={colors.groupedBackground} stopOpacity={0.95} />
                <Stop offset="60%" stopColor={colors.groupedBackground} stopOpacity={0.8} />
                <Stop offset="100%" stopColor={colors.groupedBackground} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#status)" />
          </Svg>
        </View>
      ) : null}
    </>
  );
};

const styles = StyleSheet.create({
  statusEdge: { position: 'absolute', top: 0, left: 0, right: 0 },
  list: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    paddingBottom: spacing[12],
  },
  back: {
    ...androidHeaderPill,
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: spacing[2],
  },
  contact: {
    ...('android' === Platform.OS && androidHeaderPill),
    flexDirection: 'row',
    alignItems: 'center',
    height: BUTTON_SIZE,
    gap: spacing[2],
    paddingStart: 'android' === Platform.OS ? spacing[2] : 6,
    paddingEnd: spacing[4],
  },
  name: { flexShrink: 1 },
  columns: { flex: 1, flexDirection: 'row' },
  summaryColumn: { width: PHONE_COLUMN + 2 * layout.sectionMargin, flexGrow: 0 },
  paneContact: {
    alignSelf: 'flex-start',
    marginStart: layout.sectionMargin,
    marginBottom: spacing[3],
    borderRadius: BUTTON_SIZE / 2,
  },
});

const FriendBalanceRoute = () => {
  const params = useLocalSearchParams<{ friendId: string }>();
  const friendId = Number(params.friendId);
  const folded = useFoldIntoPane(
    Number.isInteger(friendId) && 0 < friendId ? { kind: 'friend', friendId } : undefined,
  );
  return folded ? <FoldedPlaceholder /> : <FriendBalance friendId={friendId} />;
};

export default FriendBalanceRoute;
