import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { type RouterOutputs } from '@/lib/api';
import { compactMoney, formatMoney } from '@/lib/money';
import { balanceColor, colors, layout, radii, spacing } from '@/theme/tokens';

export const joinAmounts = (totals: { currency: string; amount: number }[]) =>
  totals.map((total) => formatMoney(total.amount, total.currency)).join(' · ');

export const BalanceTotals = ({
  totals,
  openCurrencies,
  onLens,
}: {
  totals: RouterOutputs['user']['getBalances']['cumulatedBalances'];
  openCurrencies: Set<string>;
  onLens: (code: string | undefined) => void;
}) => {
  const items = totals
    .filter(({ currency, _sum }) => !!_sum.amount || openCurrencies.has(currency))
    .sort((a, b) => a.currency.localeCompare(b.currency));
  if (!items.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.content}
    >
      {items.map(({ currency, _sum }, index) => {
        const amount = _sum.amount ?? 0;
        return (
          <Pressable
            key={currency}
            accessibilityRole="button"
            onPressIn={() => onLens(currency)}
            onPressOut={() => onLens(undefined)}
            style={({ pressed }) => [styles.total, pressed && styles.active]}
          >
            {index ? <View style={styles.divider} /> : null}
            <Text variant="footnote" weight="medium">
              {currency}
            </Text>
            <Text
              variant="headline"
              color={balanceColor(amount)}
              adjustsFontSizeToFit
              numberOfLines={1}
              tabular
              style={styles.amount}
            >
              {0 < amount ? '+' : 0 > amount ? '−' : ''}
              {compactMoney(amount, currency, true)}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  strip: {
    marginHorizontal: layout.sectionMargin,
    marginTop: spacing[2],
    marginBottom: 'ios' === Platform.OS ? spacing[5] : 0,
    backgroundColor: colors.secondaryBackground,
    borderRadius: radii.section,
  },
  content: { flexGrow: 1 },
  total: {
    flexGrow: 1,
    minWidth: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[4],
    gap: 2,
  },
  active: { backgroundColor: colors.highlight },
  amount: { fontSize: 18 },
  divider: {
    position: 'absolute',
    left: 0,
    width: StyleSheet.hairlineWidth,
    height: '65%',
    backgroundColor: colors.separator,
  },
});
