import { Link, router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Avatar, ListRow, type ListRowProps, Text, icons } from '@/components/ui';
import { compactMoney, formatMoney } from '@/lib/money';
import { balanceColor, colors, layout, spacing } from '@/theme/tokens';

type FriendLike = {
  id: number;
  name?: string | null;
  email?: string | null;
  image?: string | null;
};

export interface FriendBalanceRowProps {
  friend: FriendLike;
  context?: string;
  /** Integer cents, from the current user's side: positive means the friend owes them. */
  amount: number;
  currency: string;
  /** The friend also has balances in other currencies (the web's `*`). */
  hasMore?: boolean;
  onPress?: () => void;
  /**
   * Makes the row a link to the friend's page with a peek preview and a long-press menu (Add
   * expense, Settle up) on iOS. `onPress` is ignored then.
   */
  friendId?: number;
  avatarSize?: number;
  /** Replaces "Settled up" for a zero amount. */
  zeroLabel?: string;
  accessory?: ListRowProps['accessory'];
  /** @deprecated Use `accessory="chevron"`. */
  showChevron?: boolean;
}

/** A friend with "you get"/"you owe" and the amount, in the balances list and settle-up. */
export const FriendBalanceRow: React.FC<FriendBalanceRowProps> = ({
  friend,
  context,
  amount,
  currency,
  hasMore,
  onPress,
  friendId,
  avatarSize = layout.rowAvatar,
  zeroLabel,
  accessory,
  showChevron,
}) => {
  const { t } = useTranslation();
  const color = balanceColor(amount);
  const name = friend.name ?? friend.email ?? '';

  const money =
    0 === amount ? (
      <Text variant="subheadline" color="secondaryLabel">
        {zeroLabel ?? t('balances.settled_up')}
      </Text>
    ) : context ? (
      <Text
        variant="headline"
        color={color}
        tabular
        numberOfLines={1}
        adjustsFontSizeToFit
        style={friendId ? undefined : styles.total}
      >
        {compactMoney(amount, currency)}
        {hasMore ? ' *' : ''}
      </Text>
    ) : (
      <View style={styles.amount}>
        <Text variant="footnote" color="secondaryLabel" align="right">
          {0 < amount ? t('balances.you_get_short') : t('balances.you_owe_short')}
        </Text>
        <Text
          variant="body"
          weight="semibold"
          color={color}
          align="right"
          tabular
          numberOfLines={1}
        >
          {formatMoney(amount, currency)}
          {hasMore ? (
            <Text color={color} accessibilityLabel={t('balances.more_currencies')}>
              {' *'}
            </Text>
          ) : null}
        </Text>
      </View>
    );
  const row = (
    <ListRow
      title={name}
      subtitle={context}
      compact={!!context}
      left={
        <Avatar
          id={friend.id}
          name={friend.name}
          email={friend.email}
          image={friend.image}
          size={avatarSize}
        />
      }
      right={
        friendId && amount ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint={t('explanation.title')}
            hitSlop={8}
            style={styles.explain}
            onPress={() =>
              router.push({
                pathname: '/how-it-adds-up',
                params: { friendId: String(friendId), currency },
              })
            }
          >
            {money}
          </Pressable>
        ) : (
          money
        )
      }
      onPress={onPress}
      accessory={accessory}
      showChevron={showChevron}
    />
  );

  if (undefined === friendId || 'ios' !== Platform.OS) {
    return row;
  }

  const params = { friendId: String(friendId) };

  return (
    <Link href={{ pathname: '/balances/[friendId]', params }} asChild>
      <Link.Trigger>{row}</Link.Trigger>
      <Link.Preview style={{ height: 190 }}>
        <View style={styles.preview}>
          <Avatar
            id={friend.id}
            name={friend.name}
            email={friend.email}
            image={friend.image}
            size={54}
          />
          <Text variant="headline" numberOfLines={1}>
            {name}
          </Text>
          <Text variant="subheadline" color="secondaryLabel">
            {0 === amount
              ? t('balances.settled_up')
              : 0 < amount
                ? t('balances.you_are_owed')
                : t('balances.you_owe')}
          </Text>
          {0 !== amount ? (
            <Text variant="title2" color={color} tabular>
              {formatMoney(amount, currency)}
            </Text>
          ) : null}
        </View>
      </Link.Preview>
      <Link.Menu>
        <Link.MenuAction
          title={t('balances.view_balance')}
          icon={icons.account.ios}
          onPress={() => router.push({ pathname: '/balances/[friendId]', params })}
        />
        <Link.MenuAction
          title={t('balances.friend.add_expense')}
          icon={icons.add.ios}
          onPress={() => router.push({ pathname: '/add', params })}
        />
        <Link.MenuAction
          title={t('balances.friend.settle_up')}
          icon={icons.settle.ios}
          hidden={0 === amount}
          onPress={() => router.push({ pathname: '/settle-up', params })}
        />
      </Link.Menu>
    </Link>
  );
};

const styles = StyleSheet.create({
  preview: {
    flex: 1,
    backgroundColor: colors.secondaryBackground,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingHorizontal: layout.sectionMargin,
  },
  explain: { maxWidth: '45%' },
  total: { maxWidth: '45%' },
  amount: {
    alignItems: 'flex-end',
    paddingLeft: spacing[2],
  },
});
