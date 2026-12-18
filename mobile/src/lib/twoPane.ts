import { Dimensions, Platform, useWindowDimensions } from 'react-native';

import { shouldShowTwoPanes } from './twoPaneRule';

const ios = 'ios' === Platform.OS;
const isPad = 'ios' === Platform.OS && Platform.isPad;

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
