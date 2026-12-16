import { router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { groupArt, paperScrimStops, type PaperGroup } from '~/utils/paperArt';
import { getPersonName } from '@/components/expense';
import { Avatar, Icon, ListRow, Section, Text, icons } from '@/components/ui';
import { FaceStack } from '@/components/ui/FaceStack';
import { compactMoney } from '@/lib/money';
import { balanceColor, colors, layout, radii, spacing } from '@/theme/tokens';
import { PaperCover } from './PaperCover';

type Member = { id: number; name: string | null; email: string | null; image: string | null };
type Balance = { userId: number; firendId: number; currency: string; amount: number };

const MEMBER_AVATAR = 32;

/** The current user's non-zero balances in the group, largest first. */
const getMyBalances = (groupBalances: Balance[], userId: number) =>
  groupBalances
    .filter((balance) => balance.userId === userId && 0 !== balance.amount)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

export const GroupSummary: React.FC<{
  group: PaperGroup;
  userId: number;
  groupBalances: Balance[];
  members: Member[];
  onInfo: () => void;
}> = ({ group, userId, groupBalances, members, onInfo }) => {
  const { t } = useTranslation();
  const { name } = group;
  const totals = Object.entries(
    getMyBalances(groupBalances, userId).reduce<Record<string, number>>((acc, balance) => {
      acc[balance.currency] = (acc[balance.currency] ?? 0) + balance.amount;
      return acc;
    }, {}),
  );

  return (
    <>
      <Pressable
        style={styles.cover}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${t('groups.info')}`}
        onPress={onInfo}
      >
        <PaperCover artKey={groupArt(group)} />
        <View style={styles.scrim} pointerEvents="none">
          <Svg width="100%" height="100%" accessible={false}>
            <Defs>
              <LinearGradient id="caption" x1="0%" y1="0%" x2="0%" y2="100%">
                {paperScrimStops.map(({ offset, opacity }) => (
                  <Stop
                    key={offset}
                    offset={offset}
                    stopColor={colors.black}
                    stopOpacity={opacity}
                  />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#caption)" />
          </Svg>
        </View>
        <View style={styles.caption}>
          <Text
            variant="title1"
            weight="bold"
            color="white"
            style={styles.title}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {name}
          </Text>
          <View style={styles.faces}>
            <FaceStack people={members} size={28} onImage />
            <Icon name={icons.chevronRight} size={16} color={colors.white} />
          </View>
        </View>
      </Pressable>
      <Pressable
        style={styles.summary}
        disabled={!totals.length}
        accessibilityHint={t('explanation.title')}
        accessibilityRole="button"
        onPress={() =>
          router.push({ pathname: '/how-it-adds-up', params: { groupId: String(group.id) } })
        }
      >
        <View style={styles.name}>
          {totals.length ? (
            totals.map(([currency, amount]) => (
              <View key={currency}>
                <Text variant="subheadline" color="secondaryLabel">
                  {0 === amount
                    ? t('groups.net_balance')
                    : 0 < amount
                      ? t('balances.you_are_owed')
                      : t('balances.you_owe')}
                </Text>
                <Text
                  variant="title1"
                  color={balanceColor(amount)}
                  weight="semibold"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  tabular
                >
                  {compactMoney(amount, currency)}
                </Text>
              </View>
            ))
          ) : (
            <Text color="secondaryLabel">{t('groups.balance_settled')}</Text>
          )}
        </View>
        {!!totals.length && (
          <Icon name={icons.chevronRight} color={colors.tertiaryLabel} size={16} />
        )}
      </Pressable>
    </>
  );
};

/** Who owes you and whom you owe in the group, one row per member and currency. */
export const GroupBalances: React.FC<{
  groupId: number;
  userId: number;
  groupBalances: Balance[];
  members: Member[];
}> = ({ groupId, userId, groupBalances, members }) => {
  const { t } = useTranslation();
  const membersById = new Map(members.map((member) => [member.id, member]));
  const myBalances = getMyBalances(groupBalances, userId);

  if (!myBalances.length) {
    return (
      <Text align="center" color="secondaryLabel" style={styles.empty}>
        {t('groups.balance_settled')}
      </Text>
    );
  }

  return (
    <Section prominent dividerInset={60} header={t('groups.balances')}>
      {myBalances.map((balance) => {
        const member = membersById.get(balance.firendId);
        const name = member ? getPersonName(member) : t('groups.left_member');
        const isOwed = 0 < balance.amount;

        return (
          <ListRow
            key={`${balance.firendId}-${balance.currency}`}
            onPress={() =>
              router.push({
                pathname: '/how-it-adds-up',
                params: {
                  groupId: String(groupId),
                  friendId: String(balance.firendId),
                  currency: balance.currency,
                },
              })
            }
            accessory="chevron"
            left={
              <Avatar
                id={balance.firendId}
                name={member?.name}
                email={member?.email}
                image={member?.image}
                size={MEMBER_AVATAR}
              />
            }
            title={
              isOwed ? t('groups.member_owes_you', { name }) : t('groups.you_owe_member', { name })
            }
            right={
              <Text
                color={balanceColor(balance.amount)}
                weight="semibold"
                tabular
                numberOfLines={1}
              >
                {compactMoney(balance.amount, balance.currency)}
              </Text>
            }
          />
        );
      })}
    </Section>
  );
};

const styles = StyleSheet.create({
  cover: {
    minHeight: 300,
    justifyContent: 'flex-end',
    backgroundColor: colors.cover,
    overflow: 'hidden',
  },
  scrim: {
    position: 'absolute',
    zIndex: 1,
    bottom: 0,
    width: '100%',
    height: '45%',
  },
  caption: {
    zIndex: 2,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: layout.sectionMargin,
    paddingBottom: spacing[4],
    gap: spacing[3],
  },
  title: {
    flex: 1,
    minWidth: 0,
    textShadowColor: colors.overlay,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: spacing[1],
  },
  faces: {
    flexDirection: 'row',
    gap: spacing[1],
    alignItems: 'center',
  },
  name: { flex: 1, gap: spacing[2] },
  empty: { padding: spacing[6] },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    marginHorizontal: layout.sectionMargin,
    padding: spacing[4],
    backgroundColor: colors.secondaryGroupedBackground,
    borderRadius: radii.section,
  },
});
