/**
 * Two panes (a list and what's open from it, side by side) need a wide window. Narrower windows
 * keep the phone layout: phones, iPhone Duo's outer display and its open display held upright,
 * Split View at half width, iPad in portrait.
 */
export const TWO_PANE_MIN_WIDTH = 700;

/** iPad in landscape gets two panes too. `false` keeps iPad on the phone layout everywhere. */
export const TWO_PANE_ON_IPAD = true;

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
