import { DarkTheme, DefaultTheme, type NativeStackNavigationOptions } from 'expo-router';
import { type NativeTabsProps } from 'expo-router/native-tabs';
import { Platform, useColorScheme } from 'react-native';

import { colors, fontWeights, navigationBarColors } from './tokens';

/** Native headers, tab bars and back buttons take their colors from the semantic tokens. */
const navigationColors = {
  primary: colors.tint,
  background: colors.background,
  card: colors.background,
  text: colors.label,
  border: colors.separator,
};

export const useNavigationTheme = () => {
  const base = 'dark' === useColorScheme() ? DarkTheme : DefaultTheme;
  return { ...base, colors: { ...base.colors, ...navigationColors } };
};

/**
 * The tab bar. The tint marks the selected tab; on Android the bar, its indicator and ripple are in
 * the brand palette too (`navigationBarColors`), and Material labels every destination (iOS always
 * does). On iOS the bar is Liquid Glass over the content.
 */
export const tabBarOptions: Partial<NativeTabsProps> = {
  tintColor: colors.tabIcon,
  iconColor: { default: colors.secondaryLabel, selected: colors.tabIcon },
  labelStyle: {
    default: { color: colors.secondaryLabel },
    selected: { color: colors.label, fontWeight: fontWeights.semibold },
  },
  ...Platform.select<Partial<NativeTabsProps>>({
    android: {
      backgroundColor: navigationBarColors.background,
      indicatorColor: navigationBarColors.indicator,
      rippleColor: navigationBarColors.ripple,
      labelVisibilityMode: 'labeled',
    },
    default: {},
  }),
};

/**
 * Defaults for every native stack: system back button and tint. On iOS 26 headers are transparent
 * (Liquid Glass) by default, so scroll views need `contentInsetAdjustmentBehavior="automatic"`.
 */
export const stackScreenOptions: NativeStackNavigationOptions = {
  headerTintColor: colors.tint,
  // A chevron only, like iOS 26 system apps; the previous title is often a route group name.
  headerBackButtonDisplayMode: 'minimal',
  // The tint colors the bar buttons; titles stay the label color, like system apps.
  headerTitleStyle: { color: colors.label },
  headerLargeTitleStyle: { color: colors.label },
  contentStyle: { backgroundColor: colors.background },
};

/** A tab's root screen: a large title that collapses into the bar as the content scrolls. */
export const tabRootOptions: NativeStackNavigationOptions = {
  headerShadowVisible: false,
  headerLargeTitleEnabled: true,
  headerLargeTitleShadowVisible: false,
};

/** Inset-grouped screens (forms, settings-style and detail screens): the grouped background. */
export const groupedScreenOptions: NativeStackNavigationOptions = {
  contentStyle: { backgroundColor: colors.groupedBackground },
};

/**
 * An opaque header without a hairline, for inset-grouped page-sheet modals whose content starts
 * with a large picture (edit profile): a transparent header there covers its top. It takes the
 * grouped background so it doesn't show as a white band above the content in light mode.
 */
export const opaqueHeaderOptions: NativeStackNavigationOptions = {
  headerTransparent: false,
  headerShadowVisible: false,
  headerStyle: { backgroundColor: colors.groupedBackground },
};

/**
 * A tab root showing two panes: no title in the bar (the list shows it), the bar transparent over
 * both panes. Its buttons are the right pane's (iPhone Duo shows them on the side).
 */
export const twoPaneRootOptions: NativeStackNavigationOptions = {
  title: '',
  headerLargeTitleEnabled: false,
  headerTransparent: true,
  headerShadowVisible: false,
};

/**
 * An iPad tab root with its own title row (two panes, or the one column): its lists start below
 * that row, so UIKit's scroll edge effect (meant for content under the bar) would only blur them.
 */
export const ownTitleIPadOptions: NativeStackNavigationOptions = {
  scrollEdgeEffects: { top: 'hidden', bottom: 'hidden', left: 'hidden', right: 'hidden' },
};
