import { MenuView } from '@expo/ui/community/menu';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';

import { Avatar } from '@/components/ui/Avatar';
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
import { isPad } from '@/lib/twoPane';
import { WIDE_PANE } from '@/lib/twoPaneRule';
import { colors, layout, spacing } from '@/theme/tokens';

import { ListPaneContext, type PaneItem } from './paneContext';
import { PaneDetail } from './PaneDetail';
import { PaneInsetsContext, usePaneInsets } from './paneInsets';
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

/** A glass capsule (or, before iOS 26, a filled one) holding a pane row's buttons. */
const Capsule: React.FC<{ prominent?: boolean; style?: object; children: React.ReactNode }> = ({
  prominent,
  style,
  children,
}) =>
  glass ? (
    <GlassView
      isInteractive
      glassEffectStyle="regular"
      tintColor={prominent ? colors.prominentFill : undefined}
      style={[styles.capsule, style]}
    >
      {children}
    </GlassView>
  ) : (
    <View
      style={[
        styles.capsule,
        { backgroundColor: prominent ? colors.prominentFill : colors.secondaryFill },
        style,
      ]}
    >
      {children}
    </View>
  );

/** Opens `menu` on a tap, or calls `onPress`. */
const Tappable: React.FC<{
  action: PaneItem;
  style?: object;
  children: React.ReactNode;
}> = ({ action, style, children }) => {
  const disabled = !!action.disabled || !!action.loading;
  if (action.menu) {
    return (
      <MenuView
        title={action.person ? action.label : undefined}
        actions={action.menu.map((item, index) => ({
          id: String(index),
          title: item.label,
          image: item.icon?.ios,
          attributes: { destructive: item.destructive, disabled: item.disabled },
        }))}
        onPressAction={({ nativeEvent }) => action.menu?.[Number(nativeEvent.event)]?.onPress()}
      >
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={
            action.person ? `${action.label}, ${action.subtitle ?? ''}` : action.label
          }
          style={style}
        >
          {children}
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
      style={style}
    >
      {children}
    </Pressable>
  );
};

/** A button's icon, or its spinner while it's busy. */
const ButtonFace: React.FC<{ action: PaneItem }> = ({ action }) => {
  const prominent = 'prominent' === action.variant;
  const disabled = !!action.disabled || !!action.loading;
  if (action.loading) {
    return <ActivityIndicator color={prominent ? colors.onTint : colors.label} />;
  }
  return (
    <Icon
      name={action.icon ?? icons.more}
      size={19}
      weight={prominent ? 'semibold' : 'regular'}
      color={prominent ? colors.onTint : disabled ? colors.tertiaryLabel : colors.label}
    />
  );
};

/**
 * A pane row's buttons, grouped like the bar's: icons next to each other share a capsule, a text
 * button ("Edit") and the prominent one (Save) get their own.
 */
const RowButtons: React.FC<{ actions: PaneItem[] }> = ({ actions }) => {
  const groups = actions.reduce<PaneItem[][]>((result, action) => {
    const last = result[result.length - 1];
    const plainIcon = !!action.icon && 'prominent' !== action.variant;
    const lastPlain = last?.every((each) => !!each.icon && 'prominent' !== each.variant);
    if (last && plainIcon && lastPlain) last.push(action);
    else result.push([action]);
    return result;
  }, []);

  return (
    <View style={styles.buttons}>
      {groups.map((group) => {
        const [first] = group;
        if (!first) return null;
        if (!first.icon) {
          return (
            <Tappable key={first.label} action={first}>
              <Capsule style={styles.textButton}>
                <Text
                  variant="body"
                  color={first.disabled ? 'tertiaryLabel' : 'label'}
                  numberOfLines={1}
                >
                  {first.label}
                </Text>
              </Capsule>
            </Tappable>
          );
        }
        return (
          <Capsule
            key={group.map((each) => each.label).join('|')}
            prominent={'prominent' === first.variant}
          >
            {group.map((action) => (
              <Tappable key={action.label} action={action} style={styles.iconButton}>
                <ButtonFace action={action} />
              </Tappable>
            ))}
          </Capsule>
        );
      })}
    </View>
  );
};

/** A pane row's title: a person's name pill (their menu on a tap), or text with a subtitle. */
const RowTitle: React.FC<{ title: PaneItem }> = ({ title }) => {
  if (title.person) {
    return (
      <Tappable action={title}>
        <Capsule style={styles.pill}>
          <Avatar
            id={title.person.id}
            name={title.person.name}
            email={title.person.email}
            image={title.person.image}
            size={32}
          />
          <Text variant="headline" numberOfLines={1} style={styles.pillName}>
            {title.label}
          </Text>
        </Capsule>
      </Tappable>
    );
  }
  return (
    <View style={styles.rowTitle}>
      <Text variant="headline" accessibilityRole="header" numberOfLines={1}>
        {title.label}
      </Text>
      {title.subtitle ? (
        <Text variant="footnote" color="secondaryLabel" numberOfLines={1}>
          {title.subtitle}
        </Text>
      ) : null}
    </View>
  );
};

/**
 * The top row of an iPad pane, below the tab bar: Back when something is open over another, the
 * title on the left and the buttons on the right, like a navigation bar of its own.
 */
const DetailRow: React.FC<{
  top: number;
  onBack?: () => void;
  title?: PaneItem;
  actions: PaneItem[];
}> = ({ top, onBack, title, actions }) => {
  const { t } = useTranslation();
  return (
    <View style={[styles.detailRow, { paddingTop: top }]}>
      {onBack ? (
        <Tappable action={{ label: t('common.back'), onPress: onBack }}>
          <Capsule style={styles.iconButton}>
            <Icon name={icons.chevronLeft} size={19} color={colors.label} />
          </Capsule>
        </Tappable>
      ) : null}
      <View style={styles.rowTitleSlot}>{title ? <RowTitle title={title} /> : null}</View>
      <RowButtons actions={actions} />
    </View>
  );
};

/** A list's large title, with its header buttons floating next to it. */
const ListTitle: React.FC<{ top: number; title: string; actions: HeaderAction[] }> = ({
  top,
  title,
  actions,
}) => (
  <View style={[styles.titleRow, { paddingTop: top }]}>
    <Text variant="largeTitle" accessibilityRole="header" numberOfLines={1} style={styles.title}>
      {title}
    </Text>
    <View style={styles.buttons}>
      {actions.map((action) => (
        <PaneButton key={action.label} action={action} />
      ))}
    </View>
  </View>
);

/**
 * A tab's list in iPad's one readable column (portrait): its large title and buttons at the top
 * of the column, under the tab bar, instead of the navigation bar's across the whole width.
 */
export const ColumnList: React.FC<{
  tab: PaneTab;
  title: string;
  list: React.ReactNode;
  /** Shown under the title, above the list (a search field). */
  header?: React.ReactNode;
}> = ({ tab, title, list, header }) => {
  const insets = usePaneInsets();
  const bar = usePaneToolbar();
  const value = useMemo(() => ({ tab, toolbar: bar.toolbar, panes: false }), [tab, bar.toolbar]);
  return (
    <ListPaneContext.Provider value={value}>
      <ListTitle top={insets.top} title={title} actions={bar.actions.right} />
      {header}
      {list}
    </ListPaneContext.Provider>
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

  const listPane = useMemo(
    () => ({ tab, toolbar: listBar.toolbar, panes: true }),
    [tab, listBar.toolbar],
  );

  const canGoBack = 1 < stack.length;
  const back: HeaderAction[] = canGoBack
    ? [{ label: t('common.back'), icon: icons.chevronLeft, onPress: () => paneActions.pop(tab) }]
    : [];
  // iPad: the right pane has a top row of its own, under the tab bar, so nothing floats over it.
  const row = isPad;
  const { width: windowWidth } = useWindowDimensions();
  const wide = row && WIDE_PANE <= windowWidth - listWidth - side.left - side.right;
  const rowInsets = useMemo(() => ({ top: spacing[4], bottom: insets.bottom }), [insets.bottom]);
  // With the bars on the side (iPhone Duo), the left items go first along it.
  const left = !row && side.barsOnSide ? [...back, ...detailBar.actions.left] : [];
  const right = row
    ? []
    : side.barsOnSide
      ? detailBar.actions.right
      : [...back, ...detailBar.actions.left, ...detailBar.actions.right];

  return (
    <>
      <View style={styles.row}>
        <View style={{ width: listWidth, backgroundColor: colors[background] }}>
          <ListPaneContext.Provider value={listPane}>
            <ListTitle top={insets.top} title={title} actions={listBar.actions.right} />
            {header}
            {list}
          </ListPaneContext.Provider>
        </View>
        <View style={styles.divider} />
        <View style={styles.detail}>
          {row ? (
            <DetailRow
              top={insets.top}
              onBack={canGoBack ? () => paneActions.pop(tab) : undefined}
              title={detailBar.actions.title[0]}
              actions={[...detailBar.actions.left, ...detailBar.actions.right]}
            />
          ) : null}
          <PaneInsetsContext.Provider value={row ? rowInsets : null}>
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
                        row={row}
                        wide={wide}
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
          </PaneInsetsContext.Provider>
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
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: layout.sectionMargin,
  },
  rowTitleSlot: {
    flex: 1,
    alignItems: 'flex-start',
  },
  rowTitle: {
    minHeight: BUTTON,
    justifyContent: 'center',
  },
  capsule: {
    minWidth: BUTTON,
    height: BUTTON,
    borderRadius: BUTTON / 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButton: {
    width: BUTTON,
    height: BUTTON,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textButton: {
    paddingHorizontal: spacing[4],
  },
  pill: {
    gap: spacing[2],
    paddingStart: 6,
    paddingEnd: spacing[4],
  },
  pillName: {
    flexShrink: 1,
  },
});
