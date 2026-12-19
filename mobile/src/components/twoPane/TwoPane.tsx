import { MenuView } from '@expo/ui/community/menu';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { type HeaderAction, HeaderActions } from '@/components/ui/HeaderActions';
import { Icon, icons } from '@/components/ui/Icon';
import { PaneSideInsets, useSideInsets } from '@/components/ui/ScreenInsets';
import { Text } from '@/components/ui/Text';
import {
  type AppTab,
  type PaneEntry,
  type PaneTab,
  paneActions,
  usePaneStore,
} from '@/store/paneStore';
import { colors, layout, spacing } from '@/theme/tokens';

import { ListPaneContext } from './paneContext';
import { PaneDetail } from './PaneDetail';
import { usePaneInsets } from './paneInsets';
import { HIDDEN_TOOLBAR, PaneProvider, usePaneToolbar } from './paneToolbar';

const glass = isLiquidGlassAvailable();
const BUTTON = 44;

/** Tracks the tab on screen, so links know which pane to open in. Call in every tab root. */
export const useTrackTab = (tab: AppTab) =>
  useFocusEffect(useCallback(() => paneActions.setTab(tab), [tab]));

/** The list pane's width: up to the fold on iPhone Duo, a list's width elsewhere (iPad). */
const useListWidth = () => {
  const { width } = useWindowDimensions();
  const side = useSideInsets();
  return Math.round(
    side.barsOnSide ? width / 2 - side.left : Math.min(Math.max(width * 0.36, 320), 420),
  );
};

/** One of the list pane's header buttons, floating in glass like the bar's. */
const PaneButton: React.FC<{ action: HeaderAction }> = ({ action }) => {
  const prominent = 'prominent' === action.variant;
  const disabled = !!action.disabled || !!action.loading;
  const icon = action.icon ?? action.sideIcon ?? icons.more;
  const face = (
    <>
      {action.loading ? (
        <ActivityIndicator color={prominent ? colors.onTint : colors.label} />
      ) : (
        <Icon
          name={icon}
          size={19}
          weight={prominent ? 'semibold' : 'regular'}
          color={prominent ? colors.onTint : disabled ? colors.tertiaryLabel : colors.label}
        />
      )}
    </>
  );
  const button = glass ? (
    <GlassView
      isInteractive
      glassEffectStyle="regular"
      tintColor={prominent ? colors.prominentFill : undefined}
      style={styles.button}
    >
      {face}
    </GlassView>
  ) : (
    <View
      style={[
        styles.button,
        { backgroundColor: prominent ? colors.prominentFill : colors.secondaryFill },
      ]}
    >
      {face}
    </View>
  );

  if (action.menu) {
    return (
      <MenuView
        actions={action.menu.map((item, index) => ({
          id: String(index),
          title: item.label,
          image: item.icon?.ios,
          attributes: { destructive: item.destructive, disabled: item.disabled },
        }))}
        onPressAction={({ nativeEvent }) => action.menu?.[Number(nativeEvent.event)]?.onPress()}
      >
        <View accessible accessibilityRole="button" accessibilityLabel={action.label}>
          {button}
        </View>
      </MenuView>
    );
  }

  return (
    <Pressable
      onPress={action.onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={{ disabled }}
      hitSlop={4}
    >
      {button}
    </Pressable>
  );
};

/**
 * A tab's list and, next to it, what's open from it: a friend, group, expense or the add form,
 * like the phone layout's pushed screens (iPhone Duo open and held sideways; iPad in landscape
 * with `TWO_PANE_ON_IPAD`).
 * The list keeps its large title, with its header buttons floating next to it; the right pane's
 * buttons go in the screen's navigation bar, which iPhone Duo shows on the side. With nothing
 * open, the right pane shows `first` (the list's first row).
 */
export const TwoPane: React.FC<{
  tab: PaneTab;
  title: string;
  list: React.ReactNode;
  /** Shown under the title, above the list (a search field). */
  header?: React.ReactNode;
  first?: PaneEntry;
  /** The list's background, behind its title too. */
  background?: 'background' | 'groupedBackground';
}> = ({ tab, title, list, header, first, background = 'groupedBackground' }) => {
  const { t } = useTranslation();
  const listWidth = useListWidth();
  const insets = usePaneInsets();
  const side = useSideInsets();
  const listBar = usePaneToolbar();
  const detailBar = usePaneToolbar();
  const stack = usePaneStore((state) => state.stacks[tab]);

  // With nothing open, the pane shows the list's first row. It remembers that it picked it, so
  // when the list changes under it (a friend removed, a group left: the list still had them when
  // the pane closed) it picks the new first row, or nothing. What the user opens is left alone.
  const firstKey = first ? JSON.stringify(first) : undefined;
  const autoPicked = useRef<string | undefined>(undefined);
  useEffect(() => {
    const current = usePaneStore.getState().stacks[tab];
    const showsAutoPick =
      1 === current.length && undefined !== autoPicked.current
        ? JSON.stringify(current[0]) === autoPicked.current
        : false;
    if (current.length && !showsAutoPick) {
      autoPicked.current = undefined;
      return;
    }
    if (showsAutoPick ? autoPicked.current === firstKey : !first) return;
    autoPicked.current = firstKey;
    paneActions.set(tab, first ? [first] : []);
    // `firstKey` stands for `first`, a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, firstKey, stack]);

  const listPane = useMemo(() => ({ tab, toolbar: listBar.toolbar }), [tab, listBar.toolbar]);

  const back: HeaderAction[] =
    1 < stack.length
      ? [{ label: t('common.back'), icon: icons.chevronLeft, onPress: () => paneActions.pop(tab) }]
      : [];
  // With the bars on the side, the left items go first along it. Elsewhere (iPad) the bar runs
  // over both panes: keep the right pane's buttons on its side.
  const left = side.barsOnSide ? [...back, ...detailBar.actions.left] : [];
  const right = side.barsOnSide
    ? detailBar.actions.right
    : [...back, ...detailBar.actions.left, ...detailBar.actions.right];

  return (
    <>
      <View style={styles.row}>
        <View style={{ width: listWidth, backgroundColor: colors[background] }}>
          <ListPaneContext.Provider value={listPane}>
            <View style={[styles.titleRow, { paddingTop: insets.top }]}>
              <Text
                variant="largeTitle"
                accessibilityRole="header"
                numberOfLines={1}
                style={styles.title}
              >
                {title}
              </Text>
              <View style={styles.buttons}>
                {listBar.actions.right.map((action) => (
                  <PaneButton key={action.label} action={action} />
                ))}
              </View>
            </View>
            {header}
            {list}
          </ListPaneContext.Provider>
        </View>
        <View style={styles.divider} />
        <View style={styles.detail}>
          <PaneSideInsets>
            {stack.length ? (
              // Like a stack, what's under the top stays mounted (scroll position, segment).
              stack.map((entry, index) => {
                const isTop = index === stack.length - 1;
                return (
                  <View
                    key={`${index}:${JSON.stringify(entry)}`}
                    style={isTop ? styles.fill : styles.hidden}
                  >
                    <PaneProvider
                      tab={tab}
                      entry={entry}
                      toolbar={isTop ? detailBar.toolbar : HIDDEN_TOOLBAR}
                    >
                      <PaneDetail entry={entry} />
                    </PaneProvider>
                  </View>
                );
              })
            ) : (
              <View style={styles.empty} />
            )}
          </PaneSideInsets>
        </View>
      </View>
      {left.length ? <HeaderActions placement="left" actions={left} /> : null}
      {right.length ? <HeaderActions actions={right} /> : null}
    </>
  );
};

const styles = StyleSheet.create({
  row: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: colors.groupedBackground,
  },
  divider: {
    width: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
  },
  detail: {
    flex: 1,
    overflow: 'hidden',
  },
  fill: {
    flex: 1,
  },
  hidden: {
    display: 'none',
  },
  empty: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: layout.sectionMargin,
    paddingBottom: spacing[3],
  },
  title: {
    flex: 1,
  },
  buttons: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  button: {
    width: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
