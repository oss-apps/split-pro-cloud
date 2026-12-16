import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, ListRow, Section, Text } from '@/components/ui';
import { BalanceAmount } from '@/components/ui/BalanceAmount';
import { type RouterOutputs } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { balanceColor, colors, spacing } from '@/theme/tokens';

type Balance = RouterOutputs['user']['getBalancesWithFriend'][number];
type Breakdown = RouterOutputs['user']['getBalanceBreakdownWithFriend'];

export const FriendSummary: React.FC<{
  breakdown?: Breakdown;
  balances: Balance[];
  settled: boolean;
}> = ({ breakdown, balances, settled }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const totals = balances.filter(({ amount }) => 0 !== amount);
  const grouped = breakdown?.filter(({ groups }) => groups.length) ?? [];
  const hasGroups = !settled && 0 < grouped.length;

  if (!totals.length && !settled && !hasGroups) return null;

  return (
    <Section style={styles.card}>
      <Pressable
        disabled={!hasGroups}
        accessibilityRole={hasGroups ? 'button' : 'text'}
        accessibilityHint={hasGroups ? t('balances.friend.breakdown') : undefined}
        accessibilityState={hasGroups ? { expanded } : undefined}
        onPress={() => setExpanded((open) => !open)}
        style={styles.summary}
      >
        <View style={styles.details}>
          {!totals.length ? (
            <Text variant="subheadline" color="secondaryLabel">
              {settled ? t('empty.settled') : t('balances.friend.breakdown')}
            </Text>
          ) : null}
          {totals.map(({ currency, amount }) => (
            <BalanceAmount key={currency} currency={currency} amount={amount} />
          ))}
        </View>
        {hasGroups ? (
          <Icon
            name={
              expanded
                ? { ios: 'chevron.up', android: 'expand_less' }
                : { ios: 'chevron.down', android: 'expand_more' }
            }
            size={16}
            weight="semibold"
            color={colors.secondaryLabel}
          />
        ) : null}
      </Pressable>
      {expanded && hasGroups ? <BalanceBreakdown breakdown={grouped} /> : null}
    </Section>
  );
};

const signedLabel = (amount: number, currency: string, t: TFunction) => {
  if (0 === amount) {
    return t('balances.settle.settled');
  }

  const formatted = formatMoney(amount, currency);
  return 0 < amount
    ? t('balances.settle.you_get_amount', { amount: formatted })
    : t('balances.settle.you_owe_amount', { amount: formatted });
};

const BalanceBreakdown: React.FC<{ breakdown: Breakdown }> = ({ breakdown }) => {
  const { t } = useTranslation();
  return (
    <>
      {breakdown.map((currency) => (
        <View key={currency.currency} style={styles.breakdown}>
          {1 < breakdown.length ? (
            <Text variant="footnote" weight="semibold" style={styles.currency}>
              {currency.currency.toUpperCase()}
            </Text>
          ) : null}
          {currency.groups.map((group) => (
            <BreakdownRow
              key={group.groupId}
              label={group.name ?? t('balances.friend.group_you_left')}
              amount={group.amount}
              currency={currency.currency}
            />
          ))}
          {0 !== currency.nonGroup ? (
            <BreakdownRow
              label={t('balances.friend.outside_groups')}
              amount={currency.nonGroup}
              currency={currency.currency}
            />
          ) : null}
        </View>
      ))}
    </>
  );
};

const BreakdownRow: React.FC<{ label: string; amount: number; currency: string }> = ({
  label,
  amount,
  currency,
}) => {
  const { t } = useTranslation();

  return (
    <ListRow
      title={label}
      right={
        <Text
          variant="subheadline"
          color={balanceColor(amount)}
          tabular
          numberOfLines={1}
          adjustsFontSizeToFit
          style={styles.share}
        >
          {signedLabel(amount, currency, t)}
        </Text>
      }
    />
  );
};

const styles = StyleSheet.create({
  card: { marginTop: spacing[4], marginBottom: spacing[2] },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[4],
  },
  details: { flex: 1, gap: spacing[2] },
  breakdown: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator },
  currency: { paddingHorizontal: spacing[4], paddingTop: spacing[3] },
  share: { maxWidth: '68%' },
});
