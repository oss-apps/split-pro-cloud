import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, ListRow, Section, Text } from '@/components/ui';
import { type RouterOutputs } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { balanceColor, colors, layout, spacing } from '@/theme/tokens';

import { joinAmounts } from './BalanceTotals';

type Balance = RouterOutputs['user']['getBalancesWithFriend'][number];
type Breakdown = RouterOutputs['user']['getBalanceBreakdownWithFriend'];

export const FriendSummary: React.FC<{
  breakdown?: Breakdown;
  balances: Balance[];
  settled: boolean;
}> = ({ breakdown, balances, settled }) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const youLent = balances.filter((balance) => 0 < balance.amount);
  const youOwe = balances.filter((balance) => 0 > balance.amount);
  const hasGroups = !settled && breakdown?.some((currency) => currency.groups.length);
  const hasTotals = !!(youLent.length || youOwe.length);

  if (!hasTotals && !settled && !hasGroups) return null;

  return (
    <>
      <Pressable
        disabled={!hasGroups}
        accessibilityRole={hasGroups ? 'button' : 'text'}
        accessibilityHint={hasGroups ? t('balances.friend.breakdown') : undefined}
        accessibilityState={hasGroups ? { expanded } : undefined}
        onPress={() => setExpanded((open) => !open)}
        style={styles.summary}
      >
        <View style={styles.details}>
          {!hasTotals && hasGroups ? <Text>{t('balances.friend.breakdown')}</Text> : null}
          {settled ? (
            <Text variant="subheadline" color="secondaryLabel">
              {t('empty.settled')}
            </Text>
          ) : null}
          {youOwe.length ? (
            <Text variant="callout" color="negative">
              {t('balances.you_owe')}{' '}
              <Text variant="callout" weight="semibold" color="negative" tabular>
                {joinAmounts(youOwe)}
              </Text>
            </Text>
          ) : null}
          {youLent.length ? (
            <Text variant="callout" color="positive">
              {t('balances.you_lent')}{' '}
              <Text variant="callout" weight="semibold" color="positive" tabular>
                {joinAmounts(youLent)}
              </Text>
            </Text>
          ) : null}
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
      {expanded && breakdown ? <BalanceBreakdown breakdown={breakdown} /> : null}
    </>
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

/**
 * Where the balance with this friend comes from, each shared group and outside groups: one
 * inset-grouped section per currency.
 */
const BalanceBreakdown: React.FC<{ breakdown: Breakdown }> = ({ breakdown }) => {
  const { t } = useTranslation();
  const withGroups = breakdown.filter((currency) => currency.groups.length);

  if (!withGroups.length) {
    return null;
  }

  // One child, so a parent's `gap` doesn't add to the sections' own spacing.
  return (
    <View>
      {withGroups.map((currency) => (
        <Section
          key={currency.currency}
          header={
            1 < withGroups.length
              ? `${t('balances.friend.breakdown')} · ${currency.currency.toUpperCase()}`
              : t('balances.friend.breakdown')
          }
        >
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
        </Section>
      ))}
    </View>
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
        <Text variant="subheadline" color={balanceColor(amount)} tabular numberOfLines={1}>
          {signedLabel(amount, currency, t)}
        </Text>
      }
    />
  );
};

const styles = StyleSheet.create({
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    gap: spacing[2],
    paddingVertical: spacing[2],
    marginHorizontal: layout.sectionMargin,
  },
  details: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing[1],
    columnGap: spacing[4],
  },
});
