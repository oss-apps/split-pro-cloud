import { EmptyState } from '@/components/ui/EmptyState';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getCategoryLabelKey } from '~/lib/categories';
import { formatSpending, spendingMonth } from '~/utils/spending';

import { type CategoryKey } from '@/components/add-expense/categories';
import { getDeviceTimeZone } from '@/components/add-expense/timeZone';
import { Button, ListRow, Sheet, Spinner, Text, icons } from '@/components/ui';
import { getDeviceLocale } from '@/i18n';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/dates';
import { colors, layout, radii, spacing } from '@/theme/tokens';

import { CategoryIcon } from './categoryIcons';

interface SpendingProps {
  archived?: boolean;
  groupId?: number;
  firstExpenseAt?: Date;
}

export const SpendingSheet: React.FC<SpendingProps & { visible: boolean; onClose: () => void }> = ({
  visible,
  onClose,
  ...props
}) => {
  const { t } = useTranslation();
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      size="large"
      padded={false}
      title={props.groupId ? t('groups.stats') : t('activity.your_share')}
    >
      <Spending onClose={onClose} {...props} />
    </Sheet>
  );
};

const Spending = ({
  archived,
  groupId,
  firstExpenseAt,
  onClose,
}: SpendingProps & { onClose: () => void }) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<string>();
  const timeZone = getDeviceTimeZone();
  const locale = getDeviceLocale();
  const group = api.group.getSpending.useQuery(
    { groupId: groupId ?? 0, timeZone },
    { enabled: !!groupId },
  );
  const personal = api.user.getSpending.useQuery({ timeZone }, { enabled: !groupId });
  const { data, isError, error, refetch } = groupId ? group : personal;
  if (isError)
    return <EmptyState id="spending-error" error={error} onAction={() => void refetch()} />;
  if (!data) return <Spinner />;
  const month = spendingMonth(data, selected, locale);
  if (!month)
    return (
      <EmptyState
        id="spending-new"
        onAction={
          archived
            ? undefined
            : () => {
                onClose();
                router.push(
                  groupId ? { pathname: '/add', params: { groupId: String(groupId) } } : '/add',
                );
              }
        }
      />
    );
  return (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={{ paddingBottom: insets.bottom + spacing[4] }}
    >
      <View style={styles.month}>
        <Button
          size="icon"
          variant="plain"
          icon={icons.chevronLeft}
          accessibilityLabel={t('expense.previous_month')}
          disabled={!month.previous}
          onPress={() => setSelected(month.previous)}
        />
        <Text variant="title3" accessibilityRole="header">
          {month.label}
        </Text>
        <Button
          size="icon"
          variant="plain"
          icon={icons.chevronRight}
          accessibilityLabel={t('expense.next_month')}
          disabled={!month.next}
          onPress={() => setSelected(month.next)}
        />
      </View>
      {!month.currencies.length && (
        <EmptyState
          id="spending-month"
          onAction={() => setSelected(month.previous ?? month.next)}
        />
      )}
      {month.currencies.map(({ currency, total, categories }) => (
        <View key={currency} style={styles.currency}>
          <View style={styles.line}>
            <Text variant="subheadline" color="secondaryLabel">
              {t('activity.by_category')}
            </Text>
            <Text variant="headline" tabular>
              {currency} {total}
            </Text>
          </View>
          {categories.map(({ category, amount, width }) => (
            <View style={styles.row} key={category}>
              <CategoryIcon category={category} color={colors.secondaryLabel} size={spacing[5]} />
              <View style={styles.fill}>
                <View style={styles.line}>
                  <Text>
                    {t(
                      `expense.categories.${getCategoryLabelKey(category) ? (category as CategoryKey) : 'general'}`,
                    )}
                  </Text>
                  <Text tabular>{amount}</Text>
                </View>
                <View style={styles.track}>
                  <View style={[styles.bar, { width }]} />
                </View>
              </View>
            </View>
          ))}
        </View>
      ))}
      {groupId ? (
        <>
          <ListRow
            title={t('groups.total_expenses')}
            right={
              <View>
                {data.totals.map(({ currency, amount }) => (
                  <Text key={currency} color="secondaryLabel" tabular align="right">
                    {currency} {formatSpending(amount, locale)}
                  </Text>
                ))}
              </View>
            }
          />
          {firstExpenseAt ? (
            <ListRow title={t('groups.first_expense')} detail={formatDate(firstExpenseAt)} />
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  month: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[2],
  },
  currency: { paddingHorizontal: layout.rowPadding, paddingVertical: spacing[4], gap: spacing[5] },
  line: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  track: { marginTop: spacing[2], backgroundColor: colors.fill, borderRadius: radii.full },
  bar: {
    height: spacing[1],
    minWidth: spacing[1],
    backgroundColor: colors.tintFill,
    borderRadius: radii.full,
  },
});
