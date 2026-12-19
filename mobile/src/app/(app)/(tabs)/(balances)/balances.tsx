import { router } from 'expo-router';
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Platform, Pressable, SectionList, Share, StyleSheet, View } from 'react-native';

import { AddExpenseAction } from '@/components/expense';
import { BalanceTotals } from '@/components/friend/BalanceTotals';
import { FriendBalanceRow } from '@/components/friend/FriendBalanceRow';
import { filterBalances } from '@/components/friend/balanceSearch';
import {
  EmptyState,
  FullScreenSpinner,
  SearchField,
  SectionCell,
  Sheet,
  Text,
  icons,
} from '@/components/ui';
import { ColumnList, TwoPane, useTrackTab } from '@/components/twoPane/TwoPane';
import { WhatsNewSheet } from '@/components/whats-new/WhatsNewSheet';
import { type RouterOutputs, api } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { useLayoutMode } from '@/lib/twoPane';
import { colors, layout, spacing } from '@/theme/tokens';

type Balance = RouterOutputs['user']['getBalances']['balances'][number];
const android = 'android' === Platform.OS;

const Balances = () => {
  const { t } = useTranslation();
  const query = api.user.getBalances.useQuery();
  const groups = api.group.getAllGroupsWithBalances.useQuery();
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState<string>();
  const [currency, setCurrency] = useState<string>();
  const [settling, setSettling] = useState<Balance[]>();
  const selected = useRef<number | undefined>(undefined);
  const balances = query.data?.balances ?? [];
  const mode = useLayoutMode();
  useTrackTab('balances');

  // The summary only returns the largest balance per person. Expand multi-currency
  // friends through the existing batched API; keep the * until their rows arrive.
  const multiple = balances.filter((b) => b.hasMore && b.amount);
  const details = api.useQueries((trpc) =>
    multiple.map(({ friendId }) => trpc.user.getBalancesWithFriend({ friendId })),
  );
  const expanded = new Map(
    multiple.map(({ friendId }, index) => {
      const detail = details[index];
      return [friendId, detail?.isSuccess ? detail.data : undefined];
    }),
  );
  const allRows = balances.flatMap((row) => {
    const entries = expanded.get(row.friendId);
    return entries?.length ? entries.map((entry) => ({ ...row, ...entry, hasMore: false })) : [row];
  });
  const openCurrencies = new Set(allRows.filter((row) => row.amount).map((row) => row.currency));
  const rows = filterBalances(allRows, search ?? '').filter(
    (row) => !currency || currency === row.currency,
  );
  const sections = [
    { title: t('balances.you_owe'), data: rows.filter((b) => 0 > b.amount), settle: true },
    { title: t('balances.owed_to_you'), data: rows.filter((b) => 0 < b.amount), settle: true },
    { title: t('balances.settled_up'), data: rows.filter((b) => 0 === b.amount), settle: false },
  ].filter(({ data }) => data.length);

  const reasons = new Map<string, { names: string[]; amount: number }>();
  groups.data?.forEach((group) =>
    group.groupBalances.forEach((balance) => {
      if (!balance.amount) return;
      const key = `${balance.firendId}:${balance.currency}`;
      const reason = reasons.get(key) ?? { names: [], amount: 0 };
      reason.names.push(group.name);
      reason.amount += balance.amount;
      reasons.set(key, reason);
    }),
  );
  const keyOf = (item: Balance) => `${item.friendId}:${item.currency}`;
  const contextFor = (item: Balance) => {
    const reason = reasons.get(keyOf(item));
    return item.amount && reason?.amount === item.amount ? reason.names.join(' · ') : item.currency;
  };
  const settle = (friendId: number) =>
    router.push({ pathname: '/settle-up', params: { friendId: String(friendId) } });
  const shareApp = () =>
    void Share.share({
      title: t('balances.share_title'),
      message: `${t('balances.share_message')} ${API_URL}`,
      url: API_URL,
    }).catch(console.warn);
  const share = { label: t('balances.share_app'), icon: icons.personAdd, onPress: shareApp };

  const content = (
    <>
      <SectionList
        key={undefined === search ? 'all' : 'search'}
        style={styles.screen}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
        sections={sections}
        keyExtractor={keyOf}
        stickySectionHeadersEnabled={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          Promise.all([
            query.refetch(),
            groups.refetch(),
            ...details.map((q) => q.refetch()),
          ]).finally(() => setRefreshing(false));
        }}
        ListHeaderComponent={
          <>
            {android ? (
              <Text variant="largeTitle" style={styles.title}>
                {t('tabs.balances')}
              </Text>
            ) : null}
            {undefined !== search ? (
              <View style={styles.search}>
                <SearchField
                  autoFocus
                  value={search}
                  onChangeText={setSearch}
                  placeholder={t('balances.search_friends')}
                />
              </View>
            ) : null}
            {!!rows.length &&
            !search &&
            !currency &&
            !openCurrencies.size &&
            groups.isSuccess &&
            !reasons.size ? (
              <EmptyState id="balances-clear" compact />
            ) : null}
            {query.data ? (
              <BalanceTotals
                totals={query.data.cumulatedBalances}
                openCurrencies={openCurrencies}
                onLens={setCurrency}
              />
            ) : null}
          </>
        }
        renderSectionHeader={({ section }) => (
          <View style={styles.heading}>
            <Text
              variant={android ? 'subheadline' : 'title3'}
              weight={android ? 'medium' : 'semibold'}
              color={android ? 'tint' : 'label'}
              accessibilityRole="header"
            >
              {section.title}
            </Text>
            {section.settle ? (
              <Pressable
                hitSlop={10}
                accessibilityRole="button"
                onPress={() => {
                  const people = [
                    ...new Map(section.data.map((row) => [row.friendId, row])).values(),
                  ];
                  if (1 === people.length && people[0]) settle(people[0].friendId);
                  else setSettling(people);
                }}
              >
                <Text variant={android ? 'subheadline' : 'callout'} color="tint" weight="medium">
                  {t('groups.settle_up')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
        renderItem={({ item, index, section }) => (
          <SectionCell
            list
            first={0 === index}
            last={index === section.data.length - 1}
            dividerInset={70}
          >
            <FriendBalanceRow
              friend={item.friend}
              amount={item.amount}
              currency={item.currency}
              context={contextFor(item)}
              hasMore={item.hasMore}
              friendId={item.friendId}
              accessory="chevron"
              onPress={() =>
                router.push({
                  pathname: '/balances/[friendId]',
                  params: { friendId: String(item.friendId) },
                })
              }
            />
          </SectionCell>
        )}
        ListEmptyComponent={
          query.isLoading ? (
            <FullScreenSpinner />
          ) : query.isError ? (
            <EmptyState
              id="balances-error"
              error={query.error}
              onAction={() => void query.refetch()}
            />
          ) : search || currency ? (
            <EmptyState
              id="balances-search"
              onAction={() => {
                setSearch(undefined);
                setCurrency(undefined);
              }}
            />
          ) : (
            <EmptyState id="balances-new" onAction={() => router.push('/add')} />
          )
        }
      />
      <AddExpenseAction
        actions={[
          {
            label: undefined === search ? t('balances.search_friends') : t('common.cancel'),
            icon: undefined === search ? icons.search : icons.close,
            onPress: () => setSearch(undefined === search ? '' : undefined),
          },
          android ? { label: t('common.more'), icon: icons.more, menu: [share] } : share,
        ]}
      />
      <Sheet
        title={t('groups.settle_up')}
        visible={!!settling}
        size="medium"
        onClose={() => setSettling(undefined)}
        onDismiss={() => {
          if (selected.current) settle(selected.current);
          selected.current = undefined;
        }}
      >
        <FlatList
          data={settling}
          keyExtractor={keyOf}
          renderItem={({ item }) => (
            <FriendBalanceRow
              friend={item.friend}
              currency={item.currency}
              amount={item.amount}
              hasMore={item.hasMore || multiple.some((b) => b.friendId === item.friendId)}
              context={item.currency}
              onPress={() => {
                selected.current = item.friendId;
                setSettling(undefined);
              }}
            />
          )}
        />
      </Sheet>
      <WhatsNewSheet />
    </>
  );

  if ('column' === mode) {
    return <ColumnList tab="balances" title={t('tabs.balances')} list={content} />;
  }

  if ('panes' !== mode) {
    return content;
  }

  const first = sections[0]?.data[0];
  return (
    <TwoPane
      tab="balances"
      title={t('tabs.balances')}
      background="background"
      list={content}
      first={first ? { kind: 'friend', friendId: first.friendId } : undefined}
    />
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingBottom: android ? 96 : spacing[4] },
  title: { marginHorizontal: layout.sectionMargin, marginBottom: spacing[2] },
  search: { marginHorizontal: layout.sectionMargin, marginVertical: spacing[2] },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: layout.sectionMargin + spacing[1],
    paddingTop: android ? spacing[5] : 0,
    paddingBottom: android ? spacing[1] : spacing[2],
  },
});

export default Balances;
