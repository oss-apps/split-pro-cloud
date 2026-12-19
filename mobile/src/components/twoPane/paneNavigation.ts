import { router } from 'expo-router';
import { useMemo } from 'react';

import { goBackOr } from '@/lib/navigation';
import { isTwoPaneNow } from '@/lib/twoPane';
import {
  type PaneEntry,
  type PaneTab,
  homeTabOf,
  hrefOf,
  isPaneTab,
  paneActions,
  usePaneStore,
} from '@/store/paneStore';

import { usePane } from './paneContext';

const TAB_HREF = { balances: '/balances', groups: '/groups', activity: '/activity' } as const;

/**
 * Switches to a tab's root (its list and right pane). On the next tick: right after closing a
 * route (`router.back()`), navigating in the same tick is dropped.
 */
export const navigateToTab = (tab: PaneTab) => setTimeout(() => router.navigate(TAB_HREF[tab]), 0);

/**
 * Opens a friend, group, expense or the add form. With two panes it opens in the right pane: on
 * its own when picked in a list (`from: 'list'`), over what the pane shows when opened from the
 * pane. From Account, which has no panes, it opens in the tab it belongs to. In the phone layout,
 * and from a screen pushed over the tabs (`from: 'screen'`), it pushes the screen as before.
 */
export const openDetail = (
  entry: PaneEntry,
  { from, tab: paneTab }: { from: 'list' | 'pane' | 'screen'; tab?: PaneTab },
) => {
  if ('screen' === from || !isTwoPaneNow()) {
    router.push(hrefOf(entry));
    return;
  }

  const tab = paneTab ?? usePaneStore.getState().tab;
  if (!isPaneTab(tab)) {
    const home = homeTabOf(entry);
    paneActions.select(home, entry);
    navigateToTab(home);
    return;
  }

  if ('list' === from) paneActions.select(tab, entry);
  else paneActions.push(tab, entry);
};

/**
 * Navigation for a screen that can be a route or what a right pane shows: `open` opens from it,
 * `close` goes back (in the pane: to what was under it), `replace` swaps it for another.
 */
export const usePaneNavigation = () => {
  const pane = usePane();
  return useMemo(
    () => ({
      inPane: !!pane,
      /** In an iPad pane: its top row shows the title and buttons, the page lays out wide. */
      row: !!pane?.row,
      /** In an iPad pane with room for a summary column beside a list. */
      wide: !!pane?.wide,
      open: (entry: PaneEntry) =>
        openDetail(entry, pane ? { from: 'pane', tab: pane.tab } : { from: 'screen' }),
      close: () => (pane ? paneActions.popIf(pane.tab, pane.entry) : goBackOr()),
      replace: (entry: PaneEntry) =>
        pane ? paneActions.replaceIf(pane.tab, pane.entry, entry) : router.replace(hrefOf(entry)),
    }),
    [pane],
  );
};
