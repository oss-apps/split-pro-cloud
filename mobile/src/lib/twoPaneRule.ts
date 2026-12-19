/**
 * Two panes (a list and what's open from it, side by side) need a wide window. Narrower windows
 * keep the phone layout: phones, iPhone Duo's outer display and its open display held upright,
 * Split View and Stage Manager windows under 700pt.
 */
export const TWO_PANE_MIN_WIDTH = 700;

/** iPad in landscape gets two panes too. `false` keeps iPad on the phone layout everywhere. */
export const TWO_PANE_ON_IPAD = true;

/** The width of the one column iPad shows when it isn't in two panes (portrait). */
export const READABLE_COLUMN = 640;

/**
 * A summary column in an iPad pane (a group's cover and buttons, a friend's balance): as wide as
 * iPhone 17 Pro, so the group cover keeps the phone's 402:260.
 */
export const PHONE_COLUMN = 402;

/**
 * How wide a pane must be for a summary column beside a list: the column with its margins, and a
 * list at least as wide as a small phone's.
 */
export const WIDE_PANE = PHONE_COLUMN + 32 + 320;

/**
 * Whether a window shows two panes: wide and landscape-shaped. Decided from the window's own size
 * (it follows folding, rotating and Split View), not the device or its orientation. iOS only:
 * Android keeps the phone layout.
 */
export const shouldShowTwoPanes = ({
  width,
  height,
  ios,
  isPad,
}: {
  width: number;
  height: number;
  ios: boolean;
  isPad: boolean;
}) => ios && (TWO_PANE_ON_IPAD || !isPad) && TWO_PANE_MIN_WIDTH <= width && width > height;

/**
 * How a window lays the app out:
 * - `panes`: two panes (see `shouldShowTwoPanes`).
 * - `column`: iPad otherwise, at least 700pt wide (portrait): one column of `READABLE_COLUMN`.
 * - `phone`: everything else (every iPhone, iPhone Duo upright and folded, narrow iPad windows,
 *   Android), as before.
 */
export type LayoutMode = 'phone' | 'panes' | 'column';

export const layoutModeFor = (window: {
  width: number;
  height: number;
  ios: boolean;
  isPad: boolean;
}): LayoutMode => {
  if (shouldShowTwoPanes(window)) return 'panes';
  return window.ios && window.isPad && TWO_PANE_MIN_WIDTH <= window.width ? 'column' : 'phone';
};
