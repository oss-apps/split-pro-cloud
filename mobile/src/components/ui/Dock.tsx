import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, radii, spacing } from '@/theme/tokens';

import { Icon, icons } from './Icon';
import { Text } from './Text';

export const destinations = [
  ['balances', icons.balances, icons.balancesSelected],
  ['groups', icons.groups, icons.groupsSelected],
  ['activity', icons.activity, icons.activity],
  ['account', icons.account, icons.accountSelected],
] as const;

/** iOS keeps the expense action separate from the four navigation destinations. */
export const Dock = ({
  active,
  onSelect,
  groupId,
  archived,
}: {
  active: string;
  onSelect: (tab: (typeof destinations)[number][0]) => void;
  groupId?: number;
  archived?: boolean;
}) => {
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={[styles.dock, { paddingBottom: Math.max(10, bottom - 8) }]}>
      <GlassView style={[styles.tabs, !isLiquidGlassAvailable() && styles.opaque]}>
        {destinations.map(([name, icon, selectedIcon]) => {
          const selected = active === name;
          return (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={[styles.tab, selected && styles.selected]}
              onPress={() => onSelect(name)}
            >
              <Icon
                name={selected ? selectedIcon : icon}
                size={23}
                color={selected ? colors.tabIcon : colors.label}
              />
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                variant="caption2"
                weight="semibold"
                color={selected ? 'tint' : 'label'}
              >
                {t(`tabs.${name}`)}
              </Text>
            </Pressable>
          );
        })}
      </GlassView>
      {!archived ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('balances.add_expense')}
          style={({ pressed }) => [styles.add, pressed && styles.pressed]}
          onPress={() =>
            router.push(
              groupId ? { pathname: '/add', params: { groupId: String(groupId) } } : '/add',
            )
          }
        >
          <Icon name={icons.add} size={30} color={colors.onTint} />
        </Pressable>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  dock: {
    flexDirection: 'row',
    gap: spacing[3],
    paddingHorizontal: spacing[5],
    paddingTop: spacing[1],
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: 560,
    width: '100%',
  },
  tabs: { flex: 1, flexDirection: 'row', borderRadius: radii.full, padding: spacing[1] },
  opaque: { backgroundColor: colors.secondaryBackground },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 54,
    gap: 2,
    paddingHorizontal: 2,
  },
  selected: { backgroundColor: colors.tertiaryFill, borderRadius: radii.full },
  add: {
    width: 60,
    height: 60,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tintFill,
  },
  pressed: { opacity: 0.7 },
});
