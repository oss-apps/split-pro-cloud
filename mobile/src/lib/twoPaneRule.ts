/**
 * Two panes (a list and what's open from it, side by side) need a wide window. Narrower windows
 * keep the phone layout: phones, iPhone Duo's outer display and its open display held upright,
 * Split View at half width. iPad keeps it too (see `TWO_PANE_ON_IPAD`).
 */
export const TWO_PANE_MIN_WIDTH = 700;

/**
 * `true` gives iPad in landscape two panes too. Off until they're designed for iPad: its tab bar
 * sits over the top of the right pane, and the number pad is a popover there.
 */
export const TWO_PANE_ON_IPAD = false;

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
