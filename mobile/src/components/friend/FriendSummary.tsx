import { router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { Avatar, ListRow, Section, Text } from '@/components/ui';
import { type RouterOutputs } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { balanceColor, spacing } from '@/theme/tokens';

import { joinAmounts } from './BalanceTotals';

type Friend = NonNullable<RouterOutputs['user']['getFriend']>;
type Balance = RouterOutputs['user']['getBalancesWithFriend'][number];
type Breakdown = RouterOutputs['user']['getBalanceBreakdownWithFriend'];

/** The friend's avatar, name and "You owe … / You lent …", like the top of a Contacts card. */
export const FriendSummary: React.FC<{ friend: Friend; balances: Balance[] }> = ({
  friend,
  balances,
}) => {
  const { t } = useTranslation();
  const youLent = balances.filter((balance) => 0 < balance.amount);
  const youOwe = balances.filter((balance) => 0 > balance.amount);

  return (
    <View style={styles.summary}>
      <Avatar
        id={friend.id}
        name={friend.name}
        email={friend.email}
        image={friend.image}
        size={88}
      />
      <Text variant="title1" align="center" numberOfLines={2} accessibilityRole="header">
        {friend.name ?? friend.email}
      </Text>
      {!!balances.length && (
        <Pressable
          accessibilityRole="button"
          accessibilityHint={t('explanation.title')}
          hitSlop={8}
          onPress={() =>
            router.push({ pathname: '/how-it-adds-up', params: { friendId: String(friend.id) } })
          }
        >
          {youOwe.length ? (
            <Text variant="callout" color="negative" align="center">
              {t('balances.you_owe')}{' '}
              <Text variant="callout" weight="semibold" color="negative" tabular>
                {joinAmounts(youOwe)}
              </Text>
            </Text>
          ) : null}
          {youLent.length ? (
            <Text variant="callout" color="positive" align="center">
              {t('balances.you_lent')}{' '}
              <Text variant="callout" weight="semibold" color="positive" tabular>
                {joinAmounts(youLent)}
              </Text>
            </Text>
          ) : null}
        </Pressable>
      )}
      {!youOwe.length && !youLent.length ? (
        <Text variant="callout" color="secondaryLabel" align="center">
          {t('balances.friend.all_settled')}
        </Text>
      ) : null}
    </View>
  );
};

const signedLabel = (
  amount: number,
  currency: string,
  t: ReturnType<typeof useTranslation>['t'],
) => {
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
export const BalanceBreakdown: React.FC<{ breakdown: Breakdown; friendId: number }> = ({
  breakdown,
  friendId,
}) => {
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
              onPress={
                group.name
                  ? () =>
                      router.push({
                        pathname: '/how-it-adds-up',
                        params: {
                          groupId: String(group.groupId),
                          friendId: String(friendId),
                          currency: currency.currency,
                        },
                      })
                  : undefined
              }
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

const BreakdownRow: React.FC<{
  label: string;
  amount: number;
  currency: string;
  onPress?: () => void;
}> = ({ label, onPress, amount, currency }) => {
  const { t } = useTranslation();

  return (
    <ListRow
      title={label}
      onPress={onPress}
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
    alignItems: 'center',
    gap: spacing[1],
    paddingHorizontal: spacing[4],
  },
});
