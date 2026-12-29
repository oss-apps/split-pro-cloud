import { emptyCopy } from '@/i18n/empty';
import { Link, router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { getGroupBalanceSummary } from '~/utils/balances';

import { usePaneLink } from '@/components/twoPane/usePaneLink';
import { Avatar, ListRow, Text, icons } from '@/components/ui';
import { compactMoney } from '@/lib/money';
import { balanceColor } from '@/theme/tokens';

import { shareInviteLink } from './invite';

export interface GroupBalanceRowProps {
  group: {
    id: number;
    name: string;
    artKey: string | null;
    image?: string | null;
    publicId: string;
    defaultCurrency: string;
    balances: Record<string, number>;
    groupBalances: { amount: number }[];
  };
}

/**
 * A group in the Groups tab with your largest balance in it, like the web's `GroupBalance`. On iOS
 * it peeks the group on a long press, with a menu: open, add expense, settle up, share invite.
 */
export const GroupBalanceRow: React.FC<GroupBalanceRowProps> = ({ group }) => {
  const { t } = useTranslation();
  const { amount, currency, multiCurrency } = getGroupBalanceSummary(
    group.balances,
    group.defaultCurrency,
  );
  const params = { groupId: String(group.id) };
  const settled = !group.groupBalances.some((balance) => 0 !== balance.amount);
  const paneLink = usePaneLink({ kind: 'group', groupId: group.id });
  const openGroup = paneLink.open ?? (() => router.push({ pathname: '/groups/[groupId]', params }));

  const row = (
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
      subtitle={
        settled
          ? emptyCopy(t, 'group-clear').title
          : 0 === amount
            ? t('groups.open_balances')
            : 0 < amount
              ? t('balances.you_are_owed')
              : t('balances.you_owe')
      }
      accessory={paneLink.inList ? undefined : 'chevron'}
      selected={paneLink.selected}
      onPress={openGroup}
      right={
        0 === amount ? null : (
          <Text
            color={balanceColor(amount)}
            variant="body"
            weight="semibold"
            align="right"
            tabular
            numberOfLines={1}
          >
            {compactMoney(amount, currency)}
            {multiCurrency ? (
              <Text
                color={balanceColor(amount)}
                accessibilityLabel={t('groups.multi_currency_hint')}
              >
                {' *'}
              </Text>
            ) : null}
          </Text>
        )
      }
    />
  );

  if ('ios' !== Platform.OS) {
    return row;
  }

  return (
    <Link
      href={{ pathname: '/groups/[groupId]', params }}
      asChild
      {...(paneLink.onLinkPress ? { onPress: paneLink.onLinkPress } : null)}
    >
      <Link.Trigger>{row}</Link.Trigger>
      <Link.Preview />
      <Link.Menu>
        <Link.MenuAction
          title={t('groups.open_group')}
          icon={icons.groups.ios}
          onPress={openGroup}
        />
        <Link.MenuAction
          title={t('groups.add_expense')}
          icon={icons.add.ios}
          onPress={() => router.push({ pathname: '/add', params })}
        />
        <Link.MenuAction
          title={t('groups.settle_up')}
          icon={icons.settle.ios}
          hidden={settled}
          onPress={() => router.push({ pathname: '/settle-up', params })}
        />
        <Link.MenuAction
          title={t('groups.share_invite_link')}
          icon={icons.share.ios}
          onPress={() => void shareInviteLink(group, t)}
        />
      </Link.Menu>
    </Link>
  );
};
