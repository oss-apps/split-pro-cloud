import {
  Appearance,
  type ColorValue,
  DynamicColorIOS,
  Platform,
  type TextStyle,
  useColorScheme,
} from 'react-native';

import {
  ANDROID_NAVIGATION_BAR,
  BRAND,
  BRAND_CONTAINER,
  BRAND_FILL,
  BRAND_PROMINENT,
  BRAND_STRONG,
  CATEGORY_COLORS,
  COVER,
  COVER_INK,
  DESTRUCTIVE,
  FILLS,
  NEGATIVE,
  NATIVE_SURFACES,
  ON_TINT,
  POSITIVE,
  PRESSED_STATE_LAYER_OPACITY,
  type SchemeColor,
  SURFACES,
  TAB_ICON,
  TEXT,
  withOpacity,
} from './palette';

/**
 * Semantic colors, in the brand palette (cool grey, near-black ink, signal orange; `palette.ts`).
 * On iOS they are dynamic colors, so they follow light/dark mode and Increased Contrast by
 * themselves. Android and web resolve them for the scheme the app launched in.
 *
 * Never use raw hex values in screens: pick the role (`label`, `secondaryLabel`, `separator`, …).
 */
type ColorRole =
  | 'cover'
  | 'coverInk'
  /** Plain lists and full-screen content. */
  | 'background'
  /** Tiles and cards on a plain `background`. */
  | 'secondaryBackground'
  /** Behind inset-grouped sections (forms, settings, detail screens). */
  | 'groupedBackground'
  /** Cells inside an inset-grouped section, cards. */
  | 'secondaryGroupedBackground'
  /** Something inside a grouped cell (e.g. a field on a card). */
  | 'tertiaryGroupedBackground'
  /** Primary text. */
  | 'label'
  /** Subtitles, captions, values in rows. */
  | 'secondaryLabel'
  /** Disabled text, chevrons, timestamps of low importance. */
  | 'tertiaryLabel'
  | 'placeholder'
  /** Hairlines between rows. */
  | 'separator'
  /** Thin fills behind controls: search fields, gray buttons, skeletons. */
  | 'fill'
  | 'secondaryFill'
  | 'tertiaryFill'
  /** Row highlight while pressed (iOS). */
  | 'highlight'
  /** Brand accent for text and icons: links, plain buttons, selection. */
  | 'tint'
  /** Selected tab symbol, paired with a label-coloured title. */
  | 'tabIcon'
  /** Brand accent behind `onTint`: filled buttons, the FAB. */
  | 'tintFill'
  /** iOS prominent bar buttons, whose content UIKit draws white ("+", a modal's ✓). */
  | 'prominentFill'
  /** Tint text on a tint wash (tinted buttons). */
  | 'tintStrong'
  /** A light wash of the brand behind a selected item whose label keeps `label` (Android). */
  | 'tintContainer'
  /** Text and icons on `tintFill`. */
  | 'onTint'
  /** Money you get back. */
  | 'positive'
  /** Money you owe. */
  | 'negative'
  /** Delete, errors. */
  | 'destructive'
  /** Dims content behind custom overlays. */
  | 'overlay'
  /** Fixed colors for things that never change with the scheme (e.g. text on avatar colors). */
  | 'white'
  | 'black';

export type ColorName = ColorRole;
export type Colors = Record<ColorRole, ColorValue>;

/** A net balance from the current user's side. Never use for totals or shares. */
export const balanceColor = (net: number): ColorName =>
  0 < net ? 'positive' : 0 > net ? 'negative' : 'secondaryLabel';

const surfaces = 'android' === Platform.OS ? NATIVE_SURFACES.android : NATIVE_SURFACES.ios;

/** Every role as a light/dark pair. */
const BRAND_COLORS: Record<ColorRole, SchemeColor | string> = {
  cover: COVER,
  coverInk: COVER_INK,
  background: surfaces.background,
  secondaryBackground: surfaces.cell,
  groupedBackground: surfaces.background,
  secondaryGroupedBackground: surfaces.cell,
  tertiaryGroupedBackground: SURFACES.inset,
  label: TEXT.label,
  secondaryLabel: TEXT.secondaryLabel,
  tertiaryLabel: TEXT.tertiaryLabel,
  placeholder: TEXT.placeholder,
  separator: surfaces.separator,
  fill: FILLS.fill,
  secondaryFill: FILLS.secondaryFill,
  tertiaryFill: FILLS.tertiaryFill,
  highlight: SURFACES.highlight,
  tint: BRAND,
  tabIcon: TAB_ICON,
  tintFill: BRAND_FILL,
  prominentFill: BRAND_PROMINENT,
  tintStrong: BRAND_STRONG,
  tintContainer: BRAND_CONTAINER,
  onTint: ON_TINT,
  positive: POSITIVE,
  negative: NEGATIVE,
  destructive: DESTRUCTIVE,
  overlay: 'rgba(0, 0, 0, 0.4)',
  white: '#ffffff',
  black: '#000000',
};

const resolve = (resolveColor: (color: SchemeColor) => ColorValue) =>
  Object.fromEntries(
    Object.entries(BRAND_COLORS).map(([role, value]) => [
      role,
      'string' === typeof value ? value : resolveColor(value),
    ]),
  ) as Colors;

const isDark = 'dark' === Appearance.getColorScheme();

/**
 * iOS colors update live. Android and web resolve for the scheme at launch: Android keeps the
 * activity across a dark-mode switch, so styles made with StyleSheet.create keep their colors
 * until the next launch. Android pins the app to that scheme, so the status bar, native views and
 * `useColorScheme` don't switch on their own and leave light text on a light screen.
 */
if ('android' === Platform.OS) {
  Appearance.setColorScheme(isDark ? 'dark' : 'light');
}

export const colors: Colors = Platform.select({
  // Functions, so only this platform's colors are built: DynamicColorIOS throws off iOS.
  ios: () => resolve((color) => DynamicColorIOS(color)),
  default: () => resolve((color) => (isDark ? color.dark : color.light)),
})();

export type CategoryColor = keyof typeof CATEGORY_COLORS;

/** The category palette (stats), dynamic like `colors`. */
export const categoryColors = Object.fromEntries(
  Object.entries(CATEGORY_COLORS).map(([key, value]) => [
    key,
    'ios' === Platform.OS ? DynamicColorIOS(value) : isDark ? value.dark : value.light,
  ]),
) as Record<CategoryColor, ColorValue>;

/**
 * The category palette as hex strings for the current scheme, for SVG and washes that need a
 * plain color. Re-renders when the scheme changes.
 */
export const useCategoryPalette = (): Record<CategoryColor, string> => {
  const dark = 'dark' === useColorScheme();
  return Object.fromEntries(
    Object.entries(CATEGORY_COLORS).map(([key, value]) => [key, dark ? value.dark : value.light]),
  ) as Record<CategoryColor, string>;
};

/** Plain hex values for the launch scheme, for APIs that can't take a dynamic color. */
export const staticColors = resolve((color) => (isDark ? color.dark : color.light));

/**
 * A role as a plain hex string for the current scheme, for native views that take only a string
 * color (no dynamic color), like the iOS bottom sheet's background. Re-renders when the scheme
 * changes.
 */
export const useSchemeColor = (role: ColorRole): string => {
  const value = BRAND_COLORS[role];
  const dark = 'dark' === useColorScheme();

  return 'string' === typeof value ? value : dark ? value.dark : value.light;
};

const androidBar = ANDROID_NAVIGATION_BAR[isDark ? 'dark' : 'light'];

/** A floating Material surface for individual controls over scrolling content. */
export const androidHeaderPill = {
  backgroundColor: withOpacity(NATIVE_SURFACES.android.cell[isDark ? 'dark' : 'light'], 0.95),
  borderRadius: 24,
  elevation: 2,
};

/**
 * The Material navigation bar (the Android tab bar): a cell surface, the selected tab `tint` on a
 * wash of the signal orange, and a press is a 10% tint state layer.
 */
export const navigationBarColors = {
  background: androidBar.background,
  indicator: androidBar.indicator,
  ripple: withOpacity(isDark ? BRAND.dark : BRAND.light, PRESSED_STATE_LAYER_OPACITY),
} as const;

/** 4pt spacing scale: `spacing[4]` is 16, the standard margin. */
export const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
} as const;

const iosVersion = 'ios' === Platform.OS ? parseInt(String(Platform.Version), 10) : 0;
/** iOS 26+ (Liquid Glass) uses rounder corners for grouped sections and controls. */
export const isLiquidGlassEra = 26 <= iosVersion;

export const radii = {
  sm: 6,
  md: 10,
  lg: 14,
  /** Inset-grouped sections and cards. */
  section: Platform.select({ ios: 22, default: 20 }),
  full: 9999,
} as const;

/** Layout constants shared by rows and sections. */
export const layout = {
  /** Space between the screen edge and an inset-grouped section. */
  sectionMargin: 'ios' === Platform.OS ? spacing[5] : spacing[4],
  /** Leading/trailing padding inside rows. */
  rowPadding: spacing[4],
  /** Minimum row height: 44pt on iOS, 56dp on Android. */
  rowMinHeight: Platform.select({ ios: 44, default: 56 }),
  /** Standard avatar size in list rows. */
  rowAvatar: 40,
} as const;

/** System font weights. There are no custom fonts: SF Pro on iOS, Roboto on Android. */
export const fontWeights = {
  regular: '400',
  medium: '500',
  semibold: '600',
  bold: '700',
} as const satisfies Record<string, TextStyle['fontWeight']>;

type TypeStyle = Pick<TextStyle, 'fontSize' | 'lineHeight' | 'fontWeight' | 'letterSpacing'>;

const style = (ios: TypeStyle, android: TypeStyle): TypeStyle =>
  Platform.select({ ios, android, default: ios });

/**
 * The iOS text styles (Apple HIG, default Dynamic Type size), mapped to the closest Material 3 type
 * roles on Android. `Text` scales them with Dynamic Type through `dynamicTypeRamp`.
 */
export const typography = {
  largeTitle: style(
    { fontSize: 34, lineHeight: 41, fontWeight: '700' },
    { fontSize: 32, lineHeight: 40, fontWeight: '400' },
  ),
  title1: style(
    { fontSize: 28, lineHeight: 34, fontWeight: '700' },
    { fontSize: 28, lineHeight: 36, fontWeight: '700' },
  ),
  title2: style(
    { fontSize: 22, lineHeight: 28, fontWeight: '700' },
    { fontSize: 24, lineHeight: 32, fontWeight: '700' },
  ),
  title3: style(
    { fontSize: 20, lineHeight: 25, fontWeight: '600' },
    { fontSize: 20, lineHeight: 26, fontWeight: '600' },
  ),
  headline: style(
    { fontSize: 17, lineHeight: 22, fontWeight: '600' },
    { fontSize: 16, lineHeight: 24, fontWeight: '500', letterSpacing: 0.15 },
  ),
  body: style(
    { fontSize: 17, lineHeight: 22 },
    { fontSize: 16, lineHeight: 24, letterSpacing: 0.15 },
  ),
  callout: style({ fontSize: 16, lineHeight: 21 }, { fontSize: 16, lineHeight: 24 }),
  subheadline: style(
    { fontSize: 15, lineHeight: 20 },
    { fontSize: 14, lineHeight: 20, letterSpacing: 0.25 },
  ),
  footnote: style({ fontSize: 13, lineHeight: 18 }, { fontSize: 12, lineHeight: 16 }),
  caption1: style(
    { fontSize: 12, lineHeight: 16 },
    { fontSize: 12, lineHeight: 16, letterSpacing: 0.4 },
  ),
  caption2: style(
    { fontSize: 11, lineHeight: 13 },
    { fontSize: 11, lineHeight: 16, fontWeight: '500', letterSpacing: 0.5 },
  ),
} as const satisfies Record<string, TypeStyle>;

export type TypographyVariant = keyof typeof typography;

/** The Dynamic Type ramp for each variant (iOS scales each text style by its own curve). */
export const dynamicTypeRamps = {
  largeTitle: 'largeTitle',
  title1: 'title1',
  title2: 'title2',
  title3: 'title3',
  headline: 'headline',
  body: 'body',
  callout: 'callout',
  subheadline: 'subheadline',
  footnote: 'footnote',
  caption1: 'caption1',
  caption2: 'caption2',
} as const satisfies Record<TypographyVariant, string>;

/** Default text color per variant: small print is secondary, the rest is `label`. */
export const variantColors: Record<TypographyVariant, ColorName> = {
  largeTitle: 'label',
  title1: 'label',
  title2: 'label',
  title3: 'label',
  headline: 'label',
  body: 'label',
  callout: 'label',
  subheadline: 'label',
  footnote: 'secondaryLabel',
  caption1: 'secondaryLabel',
  caption2: 'secondaryLabel',
};

export const theme = { colors, spacing, radii, layout, fontWeights, typography } as const;
