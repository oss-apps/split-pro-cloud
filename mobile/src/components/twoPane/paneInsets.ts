import { useHeaderHeight } from 'expo-router/react-navigation';
import { createContext, useContext } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSideInsets } from '@/components/ui/ScreenInsets';
import { spacing } from '@/theme/tokens';

/**
 * Space above and below a pane's content. With the bars on the side (iPhone Duo) nothing is above
 * the panes; otherwise (iPad) the navigation bar is, holding the right pane's buttons.
 */
export const usePaneInsets = () => {
  const safe = useSafeAreaInsets();
  const side = useSideInsets();
  const headerHeight = useHeaderHeight();
  const override = useContext(PaneInsetsContext);
  return (
    override ?? {
      top: side.barsOnSide ? safe.top + spacing[4] : headerHeight + spacing[2],
      bottom: safe.bottom + spacing[6],
    }
  );
};

/** Set by a pane with its own top row (iPad): what it shows starts just under that row. */
export const PaneInsetsContext = createContext<{ top: number; bottom: number } | null>(null);
