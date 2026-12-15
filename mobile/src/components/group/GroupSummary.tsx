import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import { getPersonName } from '@/components/expense';
import { Avatar, Icon, ListRow, Section, Text, icons } from '@/components/ui';
import { FaceStack } from '@/components/ui/FaceStack';
import { compactMoney } from '@/lib/money';
import { colors, layout, radii, spacing } from '@/theme/tokens';

type Member = { id: number; name: string | null; email: string | null; image: string | null };
type Balance = { userId: number; firendId: number; currency: string; amount: number };

const MEMBER_AVATAR = 32;

/** The current user's non-zero balances in the group, largest first. */
const getMyBalances = (groupBalances: Balance[], userId: number) =>
  groupBalances
    .filter((balance) => balance.userId === userId && 0 !== balance.amount)
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

/** A tonal monogram until groups have cover photos. */
export const GroupSummary: React.FC<{
  name: string;
  userId: number;
  groupBalances: Balance[];
  members: Member[];
  onInfo: () => void;
  onSettle?: () => void;
}> = ({ name, userId, groupBalances, members, onInfo, onSettle }) => {
  const { t } = useTranslation();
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
        <View style={styles.sun} />
        <View style={styles.hill} />
        <Text allowFontScaling={false} style={styles.monogram} color="coverInk">
          {Array.from(name.trim())[0]?.toUpperCase()}
        </Text>
        <View style={styles.caption}>
          <Text
            variant="largeTitle"
            color="coverInk"
            numberOfLines={1}
            minimumFontScale={0.7}
            adjustsFontSizeToFit
            style={styles.name}
          >
            {name}
          </Text>
          <FaceStack people={members} />
          <Icon name={icons.chevronRight} size={16} color={colors.coverInk} />
        </View>
      </Pressable>
      <View style={styles.summary}>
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
        {onSettle && totals.length ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={5}
            onPress={onSettle}
            style={styles.settle}
          >
            <Text variant="callout" weight="semibold" color="tintStrong">
              {t('groups.settle_up')}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </>
  );
};

/** Who owes you and whom you owe in the group, one row per member and currency. */
export const GroupBalances: React.FC<{
  userId: number;
  groupBalances: Balance[];
  members: Member[];
}> = ({ userId, groupBalances, members }) => {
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
            left={
              <Avatar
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
              <Text weight="semibold" tabular numberOfLines={1}>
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
    minHeight: 244,
    backgroundColor: colors.cover,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  sun: {
    position: 'absolute',
    height: 262,
    width: 262,
    right: -20,
    top: -48,
    borderRadius: radii.full,
    backgroundColor: colors.coverInk,
    opacity: 0.075,
  },
  hill: {
    position: 'absolute',
    height: 430,
    width: 560,
    borderRadius: radii.full,
    top: 124,
    left: -200,
    backgroundColor: colors.coverInk,
    opacity: 0.06,
  },
  monogram: {
    position: 'absolute',
    top: 25,
    right: 62,
    fontSize: 148,
    lineHeight: 168,
    fontWeight: '700',
    opacity: 0.14,
  },
  caption: {
    flexDirection: 'row',
    gap: spacing[1],
    alignItems: 'center',
    padding: layout.sectionMargin,
    paddingTop: 144,
  },
  name: { flex: 1, gap: spacing[2] },
  settle: {
    backgroundColor: colors.tertiaryFill,
    borderRadius: radii.full,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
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
