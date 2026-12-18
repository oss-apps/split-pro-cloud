import { EmptyState } from '@/components/ui/EmptyState';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { groupArt, paperScrimStops, type PaperGroup } from '~/utils/paperArt';
import { getPersonName } from '@/components/expense';
import { Avatar, Icon, ListRow, Section, Text, icons } from '@/components/ui';
import { BalanceAmount } from '@/components/ui/BalanceAmount';
import { FaceStack } from '@/components/ui/FaceStack';
import { useSideInsets } from '@/components/ui/ScreenInsets';
import { compactMoney } from '@/lib/money';
import { balanceColor, colors, layout, radii, spacing } from '@/theme/tokens';
import { PaperCover } from './PaperCover';

type Member = { id: number; name: string | null; email: string | null; image: string | null };
type Balance = { userId: number; firendId: number; currency: string; amount: number };

const MEMBER_AVATAR = 32;

/** The phone cover: 260pt tall, 402:260 on a 402pt-wide iPhone. Don't change it. */
const COVER_HEIGHT = 260;
const COVER_RATIO = 260 / 402;
/** Wider than any iPhone in portrait: the inner display of iPhone Duo, iPad. */
const WIDE_COVER = 500;
const MAX_COVER_HEIGHT = 360;

/**
 * Where the cover's scene goes. On phones it fills the cover, as always. With bars on the side
 * (iPhone Duo) the scene stays inside the safe area, off the camera and the bars, and a blurred copy
 * extends it under them. On wide containers the cover's height is capped and the whole scene shows,
 * on its blurred copy.
 */
const useCoverLayout = () => {
  const window = useWindowDimensions();
  const side = useSideInsets();
  // The cover's own width (a link preview can be narrower than the window), from the window at first.
  const [measured, setMeasured] = useState<number>();
  // Only a screen that isn't padded lets the cover run under the bars.
  const left = side.padded ? 0 : side.left;
  const right = side.padded ? 0 : side.right;
  // The safe width: between the bars, whether or not the screen is padded.
  const width =
    (measured ?? window.width - (side.padded ? side.left + side.right : 0)) - left - right;
  const wide = WIDE_COVER < width;
  const height = wide
    ? Math.round(
        Math.max(
          COVER_HEIGHT,
          Math.min(width * COVER_RATIO, MAX_COVER_HEIGHT, window.height * 0.45),
        ),
      )
    : undefined;
  const onLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    const next = Math.round(nativeEvent.layout.width);
    if (next !== measured) setMeasured(next);
  };
  return { left, right, wide, height, extended: wide || 0 < left || 0 < right, onLayout };
};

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
  showClear: boolean;
  onInfo: () => void;
}> = ({ group, userId, groupBalances, members, showClear, onInfo }) => {
  const { t } = useTranslation();
  const { name } = group;
  const cover = useCoverLayout();
  const totals = Object.entries(
    getMyBalances(groupBalances, userId).reduce<Record<string, number>>((acc, balance) => {
      acc[balance.currency] = (acc[balance.currency] ?? 0) + balance.amount;
      return acc;
    }, {}),
  );

  return (
    <>
      <Pressable
        style={[
          styles.cover,
          // Out to the screen's edges, past the list's side insets.
          { marginLeft: -cover.left, marginRight: -cover.right },
          cover.height ? { height: cover.height } : null,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${t('groups.info')}`}
        onPress={onInfo}
        onLayout={cover.onLayout}
      >
        {cover.extended ? (
          <>
            <PaperCover artKey={groupArt(group)} blurred />
            <PaperCover
              artKey={groupArt(group)}
              fit={cover.wide ? 'contain' : 'cover'}
              style={{ left: cover.left, right: cover.right }}
            />
          </>
        ) : (
          <PaperCover artKey={groupArt(group)} />
        )}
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
        <View style={[styles.caption, { marginLeft: cover.left, marginRight: cover.right }]}>
          <Text
            variant="title3"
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
      {totals.length ? (
        <View style={styles.summary}>
          <View style={styles.name}>
            {totals.map(([currency, amount]) => (
              <BalanceAmount key={currency} currency={currency} amount={amount} />
            ))}
          </View>
        </View>
      ) : showClear ? (
        <EmptyState compact id="group-clear" />
      ) : null}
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
    return <EmptyState compact id="group-clear" />;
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
    minHeight: 260,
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
