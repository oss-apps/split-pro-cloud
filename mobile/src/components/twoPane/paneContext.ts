import { createContext, useContext } from 'react';

import { type HeaderAction } from '@/components/ui/HeaderActions';
import { type PaneEntry, type PaneTab } from '@/store/paneStore';

/**
 * Header buttons of the screen shown in a right pane. The pane isn't a route, so its
 * `HeaderActions` can't set a navigation bar of their own: they hand their buttons to the
 * two-pane screen, which shows them in its navigation bar (on iPhone Duo, the bar on the side).
 */
export interface PaneToolbar {
  set: (id: string, placement: 'left' | 'right', actions: HeaderAction[]) => void;
  remove: (id: string) => void;
}

export interface Pane {
  tab: PaneTab;
  /** What this pane screen shows. */
  entry: PaneEntry;
  toolbar: PaneToolbar;
}

export const PaneContext = createContext<Pane | null>(null);

/** Inside a right pane: its tab and toolbar. `null` in the phone layout and in the list pane. */
export const usePane = () => useContext(PaneContext);

export interface ListPane {
  tab: PaneTab;
  toolbar: PaneToolbar;
}

export const ListPaneContext = createContext<ListPane | null>(null);

/** Inside a list pane (two panes): its tab and toolbar. `null` elsewhere. */
export const useListPane = () => useContext(ListPaneContext);
