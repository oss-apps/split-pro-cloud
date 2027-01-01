import { isSameDay, isToday, isYesterday } from 'date-fns';
import { Stack, router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, Platform, RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import { type SearchBarCommands } from 'react-native-screens';

import { formatShortDate } from '~/utils/dates';

import { ReviewCard } from '@/components/ReviewCard';
import { type ActivityEntry, ActivityItem } from '@/components/activity/ActivityItem';
import { AddExpenseAction, useCurrentUser } from '@/components/expense';
import { ColumnList, TwoPane, useTrackTab } from '@/components/twoPane/TwoPane';
import {
  EmptyState,
  FullScreenSpinner,
  InsetStickyHeader,
  SearchField,
  Text,
  icons,
} from '@/components/ui';
import { getDeviceLocale } from '@/i18n';
import { api } from '@/lib/api';
import { useLayoutMode } from '@/lib/twoPane';
import { colors, layout, spacing } from '@/theme/tokens';

type ActivitySection = { key: string; title: string; data: ActivityEntry[] };

const matches = (entry: ActivityEntry, query: string) => {
  const { expense } = entry;
  return [
    expense.name,
    expense.group?.name,
    expense.paidByUser.name,
    expense.paidByUser.email,
    expense.deletedByUser?.name,
  ].some((value) => value?.toLocaleLowerCase().includes(query));
};

/**
 * Port of the web's src/pages/activity.tsx: every expense the user is part of, newest first,
 * grouped by the day it was added under sticky headers, like Mail. The API returns the whole
 * list, so there's no paging and search filters on the device.
 */
const Activity = () => {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const expensesQuery = api.user.getAllExpenses.useQuery();
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const searchBar = useRef<SearchBarCommands>(null);
  const query = search.trim().toLocaleLowerCase();
  const mode = useLayoutMode();
  // Two panes, or iPad's one column: the list has its own title and search field.
  const ownTitle = 'phone' !== mode;
  useTrackTab('activity');
  // The phone layout searches in the navigation bar, two panes in the list: a search doesn't
  // carry over between them.
  const [searchLayout, setSearchLayout] = useState(ownTitle);
  if (searchLayout !== ownTitle) {
    setSearchLayout(ownTitle);
    setSearch('');
    setIsSearching(false);
  }

  const endSearch = useCallback(() => {
    setSearch('');
    setIsSearching(false);
  }, []);

  // Android: the back button closes the search first. The search bar's own back handling doesn't
  // run inside the native tabs, so back would switch to the first tab with the search still open.
  useFocusEffect(
    useCallback(() => {
      if (!isSearching || 'android' !== Platform.OS) {
        return;
      }

      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        searchBar.current?.cancelSearch();
        endSearch();
        return true;
      });
      return () => subscription.remove();
    }, [endSearch, isSearching]),
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    expensesQuery.refetch().finally(() => setRefreshing(false));
  }, [expensesQuery]);

  const sections = useMemo(() => {
    const now = new Date();
    const dayTitle = (date: Date) => {
      if (isToday(date)) {
        return t('activity.today');
      }

      if (isYesterday(date)) {
        return t('activity.yesterday');
      }

      return formatShortDate(date, now, getDeviceLocale());
    };
    const entries = expensesQuery.data ?? [];
    const filtered = query ? entries.filter((entry) => matches(entry, query)) : entries;

    return filtered.reduce<ActivitySection[]>((result, entry) => {
      const { createdAt } = entry.expense;
      const last = result[result.length - 1];

      if (last && last.data[0] && isSameDay(last.data[0].expense.createdAt, createdAt)) {
        last.data.push(entry);
        return result;
      }

      result.push({ key: createdAt.toISOString(), title: dayTitle(createdAt), data: [entry] });
      return result;
    }, []);
  }, [expensesQuery.data, query, t]);

  const empty = (() => {
    if (expensesQuery.isLoading || !user) {
      return <FullScreenSpinner />;
    }

    if (expensesQuery.isError) {
      return (
        <EmptyState
          id="activity-error"
          error={expensesQuery.error}
          onAction={() => void expensesQuery.refetch()}
        />
      );
    }

    if (query) {
      return (
        <EmptyState
          id="activity-search"
          values={{ query: search.trim() }}
          onAction={() => {
            searchBar.current?.cancelSearch();
            endSearch();
          }}
        />
      );
    }

    return <EmptyState id="activity-new" />;
  })();

  const content = (
    // No wrapping view: the list must be the screen's first view for the large title to collapse.
    <>
      <SectionList
        sections={user ? sections : []}
        keyExtractor={(entry) => entry.expenseId}
        // Scrolls under the transparent header and collapses the large title.
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        style={styles.screen}
        // InsetStickyHeader pins below the navigation bar, which the search bar hides while it's
        // active; results scroll with their headers instead, like Mail's.
        stickySectionHeadersEnabled={!isSearching}
        // In a list pane (two panes) nothing is above the list: headers pin at its top.
        StickyHeaderComponent={ownTitle ? undefined : InsetStickyHeader}
        ListHeaderComponent={<ReviewCard spaced />}
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <Text variant="headline" accessibilityRole="header">
              {section.title}
            </Text>
          </View>
        )}
        renderItem={({ item }) =>
          user ? (
            <ActivityItem
              entry={item}
              currentUserId={user.id}
              showDate={!isSameDay(item.expense.expenseDate, item.expense.createdAt)}
            />
          ) : null
        }
        ListEmptyComponent={empty}
        contentContainerStyle={sections.length ? styles.list : styles.emptyList}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      />
      {/* With two panes the list pane has its own search field. */}
      {ownTitle ? null : (
        <Stack.SearchBar
          barTintColor={colors.secondaryBackground}
          tintColor={colors.tint}
          textColor={colors.label}
          ref={searchBar}
          placeholder={t('activity.search_placeholder')}
          onChangeText={(event) => setSearch(event.nativeEvent.text)}
          onFocus={() => setIsSearching(true)}
          // iOS: Cancel; Android: the search view's ✕ on an empty query, or back.
          onCancelButtonPress={endSearch}
          onClose={endSearch}
        />
      )}
      <AddExpenseAction
        actions={[
          {
            label: t('activity.your_share'),
            icon: icons.stats,
            onPress: () => router.push('/stats'),
          },
        ]}
      />
    </>
  );

  if (!ownTitle) {
    return content;
  }

  const searchField = (
    <View style={styles.paneSearch}>
      <SearchField
        value={search}
        onChangeText={(text) => {
          setSearch(text);
          setIsSearching(!!text);
        }}
        placeholder={t('activity.search_placeholder')}
      />
    </View>
  );

  if ('column' === mode) {
    return (
      <ColumnList tab="activity" title={t('tabs.activity')} header={searchField} list={content} />
    );
  }

  const first = sections[0]?.data[0];
  return (
    <TwoPane
      tab="activity"
      title={t('tabs.activity')}
      background="background"
      header={searchField}
      list={content}
      first={first && !query ? { kind: 'expense', expenseId: first.expenseId } : undefined}
    />
  );
};

const styles = StyleSheet.create({
  paneSearch: {
    marginHorizontal: layout.sectionMargin,
    marginBottom: spacing[2],
  },
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  list: {
    paddingBottom: spacing[12],
  },
  emptyList: {
    flexGrow: 1,
  },
  sectionHeader: {
    backgroundColor: colors.background,
    paddingHorizontal: layout.rowPadding,
    paddingTop: spacing[4],
    paddingBottom: spacing[2],
  },
});

export default Activity;
