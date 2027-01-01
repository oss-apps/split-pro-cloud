import { router } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Platform, RefreshControl, StyleSheet, View } from 'react-native';

import { ReviewCard } from '@/components/ReviewCard';
import { AddExpenseAction } from '@/components/expense';
import { GroupBalanceRow } from '@/components/group/GroupBalanceRow';
import { ColumnList, TwoPane, useTrackTab } from '@/components/twoPane/TwoPane';
import {
  Avatar,
  EmptyState,
  FullScreenSpinner,
  ListRow,
  SectionCell,
  SectionHeader,
  Text,
  icons,
} from '@/components/ui';
import { api } from '@/lib/api';
import { useLayoutMode } from '@/lib/twoPane';
import { colors, layout, spacing } from '@/theme/tokens';

const openCreateGroup = () => router.push('/groups/new');

/** Every group you're in with your balance in it, like the web's src/pages/groups.tsx. */
const Groups = () => {
  const { t } = useTranslation();
  const groupsQuery = api.group.getAllGroupsWithBalances.useQuery();
  const archivedQuery = api.group.getAllGroupsWithBalances.useQuery({ archived: true });
  const [refreshing, setRefreshing] = useState(false);
  const mode = useLayoutMode();
  useTrackTab('groups');

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    Promise.all([groupsQuery.refetch(), archivedQuery.refetch()]).finally(() =>
      setRefreshing(false),
    );
  }, [groupsQuery, archivedQuery]);

  const groups = groupsQuery.data ?? [];
  const archivedGroups = archivedQuery.data ?? [];

  // Hidden from the list, but one tap away at its end
  const archived = archivedGroups.length ? (
    <View style={styles.archived}>
      <SectionHeader large title={t('groups.archived_groups')} />
      {archivedGroups.map((group, index) => (
        <SectionCell
          list
          key={group.id}
          first={0 === index}
          last={index === archivedGroups.length - 1}
          dividerInset={68}
        >
          <View style={styles.archivedRow}>
            <ListRow
              left={
                <Avatar
                  group
                  id={group.id}
                  artKey={group.artKey}
                  image={group.image}
                  name={group.name}
                  size={44}
                />
              }
              title={group.name}
              showChevron
              onPress={() =>
                router.push({
                  pathname: '/groups/[groupId]',
                  params: { groupId: String(group.id) },
                })
              }
            />
          </View>
        </SectionCell>
      ))}
    </View>
  ) : null;

  const empty = (() => {
    if (groupsQuery.isLoading || (groupsQuery.isSuccess && archivedQuery.isLoading)) {
      return <FullScreenSpinner />;
    }

    if (groupsQuery.isError && !groupsQuery.data) {
      return (
        <EmptyState
          id="groups-error"
          error={groupsQuery.error}
          onAction={() => void groupsQuery.refetch()}
        />
      );
    }

    return (
      <EmptyState
        id={archivedGroups.length ? 'groups-archived' : 'groups-new'}
        compact={!!archivedGroups.length}
        onAction={openCreateGroup}
      />
    );
  })();

  const content = (
    // No wrapping view: the list must be the screen's first view for the large title to collapse.
    <>
      <FlatList
        data={groups}
        keyExtractor={(group) => String(group.id)}
        // Scrolls under the transparent header and collapses the large title.
        contentInsetAdjustmentBehavior="automatic"
        style={styles.screen}
        ListHeaderComponent={
          <>
            {'android' === Platform.OS ? (
              <Text variant="largeTitle" style={styles.title}>
                {t('tabs.groups')}
              </Text>
            ) : null}
            <ReviewCard spaced />
          </>
        }
        renderItem={({ item, index }) => (
          <SectionCell
            list
            first={0 === index}
            last={index === groups.length - 1}
            dividerInset={68}
          >
            <GroupBalanceRow group={item} />
          </SectionCell>
        )}
        ListEmptyComponent={empty}
        ListFooterComponent={archived ?? undefined}
        contentContainerStyle={
          groups.length || archivedGroups.length ? styles.list : styles.emptyList
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      />
      <AddExpenseAction
        actions={[
          {
            label: t('groups.create_group'),
            icon: icons.groupAdd,
            onPress: openCreateGroup,
          },
        ]}
      />
    </>
  );

  if ('column' === mode) {
    return <ColumnList tab="groups" title={t('tabs.groups')} list={content} />;
  }

  if ('panes' !== mode) {
    return content;
  }

  const first = groups[0] ?? archivedGroups[0];
  return (
    <TwoPane
      tab="groups"
      title={t('tabs.groups')}
      background="background"
      list={content}
      first={first ? { kind: 'group', groupId: first.id } : undefined}
    />
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  list: {
    paddingTop: spacing[2],
    paddingBottom: 96,
  },
  title: { marginHorizontal: layout.sectionMargin, marginBottom: spacing[3] },
  emptyList: {
    flexGrow: 1,
  },
  archived: {
    paddingTop: spacing[6],
  },
  archivedRow: {
    opacity: 0.7,
  },
});

export default Groups;
