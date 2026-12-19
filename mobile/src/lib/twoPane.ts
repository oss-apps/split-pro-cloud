import { Dimensions, Platform, useWindowDimensions } from 'react-native';

import { type LayoutMode, layoutModeFor, shouldShowTwoPanes } from './twoPaneRule';

const ios = 'ios' === Platform.OS;
/** An iPad (not iPhone Duo): its two panes and column get their own top rows and widths. */
export const isPad = 'ios' === Platform.OS && Platform.isPad;

/** Whether a window of this size shows two panes (see `shouldShowTwoPanes`). */
export const isTwoPaneWindow = (width: number, height: number) =>
  shouldShowTwoPanes({ width, height, ios, isPad });

/** Re-renders when the window changes size (folding, rotating, Split View). */
export const useTwoPane = () => {
  const { width, height } = useWindowDimensions();
  return isTwoPaneWindow(width, height);
};

/** For code outside React (links, notifications). */
export const isTwoPaneNow = () => {
  const { width, height } = Dimensions.get('window');
  return isTwoPaneWindow(width, height);
};

/** How the window lays the app out (see `layoutModeFor`). Re-renders when it changes. */
export const useLayoutMode = (): LayoutMode => {
  const { width, height } = useWindowDimensions();
  return layoutModeFor({ width, height, ios, isPad });
};
