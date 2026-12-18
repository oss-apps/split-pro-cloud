/**
 * Raw brand colors behind the semantic roles in `tokens.ts`: cool grey, near-black ink and signal
 * orange, in light and dark. Kept free of React Native imports so `palette.test.ts` can check their
 * contrast.
 *
 * Each entry has a light and a dark value, plus Increased Contrast variants for iOS where the
 * plain one is close to the line.
 */
export interface SchemeColor {
  light: string;
  dark: string;
  highContrastLight?: string;
  highContrastDark?: string;
}

/** The signal orange. Fills only: as text it is too light on the grey. */
export const SIGNAL = '#ff602a';

/** Near-black ink: text in light mode, and on the signal orange in both. */
export const INK = '#202221';

/** Off-white: text in dark mode. */
export const PAPER = '#f6f7f5';

/** Launch surfaces are also embedded in the installed native splash screen. */
export const SURFACES = {
  /** The page: plain and inset-grouped screens alike. */
  background: { light: '#e9ebea', dark: '#242626' },
  /** Cards, cells and sheets on the page. */
  cell: { light: '#f8f9f8', dark: '#323534' },
  /** Something inside a cell (a field on a card): the brand's "key" grey. */
  inset: { light: '#e1e3e1', dark: '#414543' },
  /** Row highlight while pressed. */
  highlight: { light: '#dcdedc', dark: '#414543' },
  /** Hairlines between rows. */
  separator: { light: '#d2d4d3', dark: '#535755' },
} satisfies Record<string, SchemeColor>;

/** System-grouped pages on iOS; warm Material surfaces on Android. */
export const NATIVE_SURFACES = {
  ios: {
    background: { light: '#f2f2f7', dark: '#000000' },
    cell: { light: '#ffffff', dark: '#1c1c1e' },
    separator: { light: '#c6c6c8', dark: '#38383a' },
  },
  android: {
    background: { light: '#fff9f6', dark: '#151311' },
    cell: { light: '#f6f0ec', dark: '#25221f' },
    separator: { light: '#ded6d0', dark: '#49433f' },
  },
};

export const COVER = { light: '#f2ded2', dark: '#412d25' };
export const COVER_INK = { light: '#6d381e', dark: '#ffdac6' };

/** Text, from the mocks. */
export const TEXT = {
  label: { light: '#111113', dark: '#ffffff' },
  secondaryLabel: {
    light: '#5c615e',
    dark: '#b7bbb8',
    highContrastLight: '#4a4e4c',
    highContrastDark: '#d0d3d1',
  },
  /** Chevrons, disabled text: like iOS tertiary label, not meant to pass 4.5:1. */
  tertiaryLabel: {
    light: '#abaeac',
    dark: '#767977',
    highContrastLight: '#7e8280',
    highContrastDark: '#a3a7a4',
  },
  placeholder: { light: '#585d5a', dark: '#b7bbb8' },
} satisfies Record<string, SchemeColor>;

/** Fills behind controls (gray buttons, segmented controls, skeletons): ink at low opacity. */
export const FILLS = {
  fill: { light: 'rgba(32, 34, 33, 0.12)', dark: 'rgba(246, 247, 245, 0.16)' },
  secondaryFill: { light: 'rgba(32, 34, 33, 0.09)', dark: 'rgba(246, 247, 245, 0.12)' },
  tertiaryFill: { light: 'rgba(32, 34, 33, 0.06)', dark: 'rgba(246, 247, 245, 0.09)' },
} satisfies Record<string, SchemeColor>;

/**
 * The tint for text and icons: links, plain buttons, selection, the active tab. The signal orange
 * is too light to read as text on the grey, so light mode uses the web app’s darker brand tone;
 * dark mode uses its brighter counterpart.
 */
export const BRAND: SchemeColor = {
  light: '#ad3b0d',
  dark: '#ff8762',
  highContrastLight: '#a83210',
  highContrastDark: '#ff916c',
};

/** Fills behind `onTint` (ink): filled buttons, the FAB. The signal orange itself. */
export const BRAND_FILL: SchemeColor = { light: SIGNAL, dark: SIGNAL };

/** Text and icons on `BRAND_FILL`: ink, 5.3:1. */
export const ON_TINT = INK;

/**
 * iOS prominent bar buttons (the header "+", a modal's ✓): UIKit draws their content white
 * whatever we ask, and white on the signal orange is only 3:1. Use the darker brand tone.
 */
export const BRAND_PROMINENT: SchemeColor = {
  light: '#ad3b0d',
  dark: '#ad3b0d',
  highContrastLight: '#a83210',
  highContrastDark: '#a83210',
};

/** Tint text on a tint wash (tinted buttons): the wash lowers contrast, so it goes deeper. */
export const BRAND_STRONG: SchemeColor = {
  light: '#a83210',
  dark: '#ff916c',
  highContrastLight: '#8c2a0d',
  highContrastDark: '#ffb294',
};

/** Opacity of the tint wash behind a tinted button's label. */
export const TINT_WASH_OPACITY = 0.12;

/** Money you get back: the mocks' green. */
export const POSITIVE: SchemeColor = {
  light: '#226746',
  dark: '#98d2b4',
  highContrastLight: '#1a5238',
  highContrastDark: '#b5e2ca',
};

/** Money you owe: the web app’s contrast-adjusted orange-red. */
export const NEGATIVE: SchemeColor = {
  light: '#b03411',
  dark: '#ff8762',
  highContrastLight: '#952b0e',
  highContrastDark: '#ffa587',
};

/** Delete and errors: a red that stays apart from the orange. */
export const DESTRUCTIVE: SchemeColor = {
  light: '#b42218',
  dark: '#ff897a',
  highContrastLight: '#a32121',
  highContrastDark: '#ff8f88',
};

/**
 * A wash of the signal orange behind selected items whose label stays `label` colored: the
 * Android tab bar's indicator, the selected segment of a segmented control (Android).
 */
export const BRAND_CONTAINER: SchemeColor = { light: '#fdd8ca', dark: '#6a3f30' };

/**
 * The category palette for stats charts: one colour per category group (`STATS_SECTIONS` in
 * ../src/utils/stats.ts), the same as the web's `--cat-*` variables. Graphics only, at 3:1 or more
 * on cells; never for money, which keeps `POSITIVE` and `NEGATIVE`.
 */
export const CATEGORY_COLORS = {
  food: { light: '#c27c1a', dark: '#e6a64c' },
  travel: { light: '#3b72b3', dark: '#7fade4' },
  home: { light: '#7660b0', dark: '#ad9fe4' },
  utilities: { light: '#1d8494', dark: '#5fc0d0' },
  entertainment: { light: '#b05b8a', dark: '#e09ac2' },
  life: { light: '#998158', dark: '#cfbb8f' },
  general: { light: '#7d8482', dark: '#9ca2a0' },
} satisfies Record<string, SchemeColor>;

/** Signal orange, deepened on pale selection backgrounds for 3:1 icon contrast. */
export const TAB_ICON = { light: '#f3531d', dark: SIGNAL };

/** Android's Material navigation bar (the tab bar): a cell surface with the orange indicator. */
export const ANDROID_NAVIGATION_BAR = {
  light: { background: SURFACES.cell.light, indicator: '#fff2ed' },
  dark: { background: SURFACES.cell.dark, indicator: '#4b362e' },
};

/** Material 3 pressed state layer opacity (ripples). */
export const PRESSED_STATE_LAYER_OPACITY = 0.1;

/** `#rrggbb` at `opacity`, as `#rrggbbaa`. */
export const withOpacity = (hex: string, opacity: number) =>
  `${hex}${Math.round(opacity * 255)
    .toString(16)
    .padStart(2, '0')}`;

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

const toRgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
};

const luminance = (hex: string) => {
  const [r, g, b] = toRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};

/** `color` at `alpha` over `background`, like a tinted button's 12% fill. */
export const blend = (color: string, background: string, alpha: number) => {
  const top = toRgb(color);
  const bottom = toRgb(background);
  return `#${top
    .map((c, i) => Math.round(c * alpha + (bottom[i] ?? 0) * (1 - alpha)))
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`;
};

/** WCAG 2 contrast ratio between two opaque hex colors. */
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
