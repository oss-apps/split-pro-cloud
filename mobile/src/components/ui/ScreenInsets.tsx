import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { isPad, useLayoutMode } from '@/lib/twoPane';
import { READABLE_COLUMN, TWO_PANE_MIN_WIDTH } from '@/lib/twoPaneRule';

/**
 * The screen's own left and right safe-area insets. On iPhone Duo (the outer display, and the inner
 * display in landscape) iOS moves the status bar, tab bar, toolbar and back button to a vertical
 * strip on the side and reports it as a side inset. Elsewhere both are 0 (iPhone in portrait, iPad).
 */
export interface SideInsets {
  left: number;
  right: number;
  /** The wrapper below already pads the screen by `left` and `right`. */
  padded: boolean;
  /** iOS shows its bars vertically on a side (iPhone Duo): toolbar items need an icon to go there. */
  barsOnSide: boolean;
}

const SideInsetsContext = createContext<SideInsets>({
  left: 0,
  right: 0,
  padded: false,
  barsOnSide: false,
});

export const useSideInsets = () => useContext(SideInsetsContext);

const relayoutListeners = new Set<() => void>();

/**
 * Calls `listener` when a screen's side insets change after it first measured them: iOS laid the
 * bars on the side out again (iPhone Duo). Returns the unsubscribe function.
 */
export const onSideBarsRelayout = (listener: () => void) => {
  relayoutListeners.add(listener);
  return () => {
    relayoutListeners.delete(listener);
  };
};

/** Reports the safe area of the native view it's mounted in. */
const Probe: React.FC<{ onChange: (left: number, right: number) => void }> = ({ onChange }) => {
  const { left, right } = useSafeAreaInsets();
  React.useEffect(() => onChange(left, right), [left, right, onChange]);
  return null;
};

/**
 * Routes not to pad: the tabs (a navigator whose own stacks pad their screens, and whose bar must
 * reach the edge), and screens that apply the side insets themselves to let a picture run edge to
 * edge under the bars (Apple: "a background image or header can span the full width while
 * scrollable content stays inset").
 */
const UNPADDED_ROUTES = new Set(['(tabs)', 'groups/[groupId]']);

/**
 * Pads a screen by its own side insets, so lists, amounts and chevrons never sit under bars on the
 * side. Measured inside the screen, not taken from the window: a sheet that doesn't reach the
 * window's edge (a centered form sheet on the inner display) has no inset there.
 */
export const ScreenInsets: React.FC<{ children: React.ReactNode; fullBleed?: boolean }> = ({
  children,
  fullBleed,
}) => {
  const window = useSafeAreaInsets();
  // Start from the window's insets so the first frame is already laid out right in most cases.
  const [measured, setMeasured] = useState({ left: window.left, right: window.right });
  const probed = useRef<{ left: number; right: number }>(undefined);
  const onChange = useCallback((left: number, right: number) => {
    const previous = probed.current;
    probed.current = { left, right };
    if (previous && (previous.left !== left || previous.right !== right)) {
      relayoutListeners.forEach((listener) => listener());
    }
    setMeasured((old) => (old.left === left && old.right === right ? old : { left, right }));
  }, []);
  // iPad in portrait: one readable column, centered. Measured on the screen itself: a sheet
  // narrower than the window (a form) keeps its own width.
  const mode = useLayoutMode();
  const { width: windowWidth } = useWindowDimensions();
  const [screenWidth, setScreenWidth] = useState(windowWidth);
  const column =
    !fullBleed && isPad && 'column' === mode && TWO_PANE_MIN_WIDTH <= screenWidth
      ? Math.max(0, (screenWidth - READABLE_COLUMN) / 2)
      : 0;
  // Stable: header items read it, and a new object on every render would loop through setOptions.
  const value = useMemo<SideInsets>(
    () => ({
      ...measured,
      padded: !fullBleed,
      barsOnSide: 'ios' === Platform.OS && (0 < measured.left || 0 < measured.right),
    }),
    [measured, fullBleed],
  );

  return (
    <View
      style={styles.fill}
      onLayout={isPad ? (event) => setScreenWidth(event.nativeEvent.layout.width) : undefined}
    >
      <View
        style={[
          styles.fill,
          fullBleed
            ? null
            : { paddingLeft: measured.left + column, paddingRight: measured.right + column },
        ]}
      >
        <SideInsetsContext.Provider value={value}>{children}</SideInsetsContext.Provider>
      </View>
      {/*
        A provider measures the safe area of its own native view: this full-size one, unpadded.
        Last, so the screen's scroll view stays first in line: react-native-screens finds it by
        following first children (header scroll edge effects, scroll to top on tab re-tap).
        It lies over the whole screen, so a plain View around it makes it ignore touches:
        Android's SafeAreaProvider drops `pointerEvents` (its view manager doesn't apply the prop)
        and would take every touch, the tab bar's too.
      */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none" collapsable={false}>
        <SafeAreaProvider style={styles.fill}>
          <Probe onChange={onChange} />
        </SafeAreaProvider>
      </View>
    </View>
  );
};

/**
 * A right pane (two panes): the screen around it is already padded and the pane is clear of the
 * bars, so what it shows has no side insets. Bars stay on the side for the pane's header buttons.
 */
export const PaneSideInsets: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { barsOnSide } = useSideInsets();
  const value = useMemo<SideInsets>(
    () => ({ left: 0, right: 0, padded: true, barsOnSide }),
    [barsOnSide],
  );
  return <SideInsetsContext.Provider value={value}>{children}</SideInsetsContext.Provider>;
};

/** Every Stack's `screenLayout` (app/**\/_layout.tsx): pads each screen by its side insets. */
export const screenLayout = ({
  children,
  route,
}: {
  children: React.ReactNode;
  route: { name: string };
}) => <ScreenInsets fullBleed={UNPADDED_ROUTES.has(route.name)}>{children}</ScreenInsets>;

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
