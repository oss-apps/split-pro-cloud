import { router, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { explanationMoney } from '~/utils/explanation';
import { Avatar, FullScreenSpinner, Icon, ModalHeader, Text, icons } from '@/components/ui';
import { api, type RouterOutputs } from '@/lib/api';
import { goBackOr } from '@/lib/navigation';
import { balanceColor, colors, layout, radii, spacing } from '@/theme/tokens';

type Total = RouterOutputs['user']['getBalanceExplanation']['totals'][number];
type Pair = Total['pairs'][number];

const Item = ({
  line,
  currency,
  name,
}: {
  line: Pair['lines'][number];
  currency: string;
  name: string;
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const expandable = !!line.entries.length;
  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        disabled={!expandable}
        accessibilityRole={expandable ? 'button' : 'text'}
        accessibilityState={expandable ? { expanded } : undefined}
        onPress={() => setExpanded(!expanded)}
      >
        <Text style={styles.label} variant="subheadline">
          {t(`explanation.${line.kind}`, { name })}
        </Text>
        <Text
          variant="subheadline"
          weight="semibold"
          tabular
          color={balanceColor(Number(line.amount))}
        >
          {explanationMoney(line.amount, currency, true)}
        </Text>
        <View style={[styles.disclosure, expanded && styles.open]}>
          {expandable && (
            <Icon
              name={icons.chevronRight}
              color={colors.tertiaryLabel}
              size={14}
              weight="semibold"
            />
          )}
        </View>
      </Pressable>
      {expanded && (
        <View style={styles.entries}>
          {line.entries.map((entry) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              onPress={() =>
                router.replace({
                  pathname: '/expenses/[expenseId]',
                  params: { expenseId: entry.id },
                })
              }
            >
              <View style={styles.label}>
                <Text variant="subheadline" numberOfLines={2}>
                  {entry.name}
                </Text>
                <Text variant="caption1" color="secondaryLabel">
                  {entry.expenseDate.toLocaleDateString()}
                </Text>
              </View>
              <Text variant="footnote" tabular>
                {explanationMoney(entry.amount, currency, true)}
              </Text>
              <Icon name={icons.chevronRight} color={colors.tertiaryLabel} size={13} />
            </Pressable>
          ))}
        </View>
      )}
    </>
  );
};

const CurrencyCard = ({
  total,
  group,
  wholeGroup,
}: {
  total: Total;
  group?: string;
  wholeGroup: boolean;
}) => {
  const { t } = useTranslation();
  const { amount, currency, pairs } = total;
  const name = pairs[0]?.name ?? t('explanation.deleted');
  const summary = wholeGroup
    ? !amount
      ? t('groups.net_balance')
      : t(amount < 0n ? 'explanation.group_owe' : 'explanation.group_owed')
    : t(amount < 0n ? 'explanation.owe' : 'explanation.owed', { name });
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        {!wholeGroup && pairs[0] && (
          <Avatar id={pairs[0].friendId} name={name} image={pairs[0].image} size={32} />
        )}
        <Text style={styles.label} variant="headline">
          {wholeGroup ? group : name}
        </Text>
        <Text variant="footnote" color="secondaryLabel" weight="semibold">
          {currency}
        </Text>
      </View>
      {pairs.map((pair) => {
        const person = pair.name ?? t('explanation.deleted');
        return (
          <View key={pair.friendId}>
            {wholeGroup && (
              <View style={styles.row}>
                <Avatar id={pair.friendId} name={person} image={pair.image} size={28} />
                <Text variant="headline" style={styles.label}>
                  {person}
                </Text>
                <Text weight="semibold" tabular color={balanceColor(Number(pair.amount))}>
                  {explanationMoney(pair.amount, currency, true)}
                </Text>
              </View>
            )}
            {pair.lines.map((line) => (
              <Item key={line.kind} line={line} name={person} currency={currency} />
            ))}
          </View>
        );
      })}
      <View style={[styles.row, styles.total]}>
        <Text variant="headline" style={styles.label}>
          {summary}
        </Text>
        <Text variant="title2" tabular color={balanceColor(Number(amount))}>
          {explanationMoney(amount, currency)}
        </Text>
      </View>
    </View>
  );
};

export default function HowItAddsUp() {
  const { t } = useTranslation();
  const { friendId, groupId, currency } = useLocalSearchParams<{
    friendId?: string;
    groupId?: string;
    currency?: string;
  }>();
  const query = api.user.getBalanceExplanation.useQuery(
    {
      friendId: friendId ? Number(friendId) : undefined,
      groupId: groupId ? Number(groupId) : undefined,
      currency,
    },
    { staleTime: 0 },
  );
  return (
    <>
      <ModalHeader
        title={t('explanation.title')}
        confirm={{ label: t('groups.done'), onPress: () => goBackOr() }}
      />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
        {query.isLoading ? (
          <FullScreenSpinner grouped />
        ) : query.isError ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void query.refetch()}
            style={styles.row}
          >
            <Text color="tint">{t('common.retry')}</Text>
          </Pressable>
        ) : (
          <>
            {!!friendId && query.data.group && (
              <Text align="center" color="secondaryLabel">
                {query.data.group}
              </Text>
            )}
            {query.data.simplified && (
              <Text color="secondaryLabel">{t('explanation.simplified')}</Text>
            )}
            {!query.data.totals.length && <Text align="center">{t('balances.settled_up')}</Text>}
            {query.data.totals.map((total) => (
              <CurrencyCard
                key={total.currency}
                total={total}
                group={query.data.group}
                wholeGroup={!friendId}
              />
            ))}
          </>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: layout.sectionMargin,
    paddingTop: spacing[4],
    gap: spacing[4],
    paddingBottom: spacing[8],
  },
  card: {
    backgroundColor: colors.secondaryGroupedBackground,
    borderRadius: radii.section,
    padding: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 48,
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[2],
  },
  label: { flex: 1 },
  pressed: { backgroundColor: colors.highlight, borderRadius: radii.md },
  disclosure: { width: 14 },
  open: { transform: [{ rotate: '90deg' }] },
  entries: {
    backgroundColor: colors.tertiaryGroupedBackground,
    borderRadius: radii.md,
    marginHorizontal: spacing[2],
  },
  total: { marginTop: spacing[2] },
});
