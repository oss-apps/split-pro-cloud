import { createContext, useContext } from 'react';

import { type HeaderAction } from '@/components/ui/HeaderActions';
import { type PaneEntry, type PaneTab } from '@/store/paneStore';

/**
 * Header buttons of the screen shown in a right pane. The pane isn't a route, so its
 * `HeaderActions` can't set a navigation bar of their own: they hand their buttons to the
 * two-pane screen, which shows them in its navigation bar (on iPhone Duo, the bar on the side).
 */
export interface PaneToolbar {
  set: (id: string, placement: PanePlacement, actions: PaneItem[]) => void;
  remove: (id: string) => void;
}

/** Where a pane item goes: the bar's left or right, or (iPad) the title of the pane's top row. */
export type PanePlacement = 'left' | 'right' | 'title';

/** A header button, or (placement `title`) the pane's title: text, or a person's name pill. */
export type PaneItem = HeaderAction & {
  subtitle?: string;
  person?: { id: number; name?: string | null; email?: string | null; image?: string | null };
};

export interface Pane {
  tab: PaneTab;
  /** What this pane screen shows. */
  entry: PaneEntry;
  toolbar: PaneToolbar;
  /**
   * The pane has its own top row (iPad), holding its title and buttons, so the screen shows
   * neither. On iPhone Duo they go in the bars on the side instead.
   */
  row: boolean;
  /**
   * The pane has room for a phone-wide summary column beside a list (an iPad pane in a full-size
   * window). A narrow window (Stage Manager) keeps one column, under the row.
   */
  wide: boolean;
}

export const PaneContext = createContext<Pane | null>(null);

/** Inside a right pane: its tab and toolbar. `null` in the phone layout and in the list pane. */
export const usePane = () => useContext(PaneContext);

export interface ListPane {
  tab: PaneTab;
  toolbar: PaneToolbar;
  /** Its rows open in the right pane (two panes). `false` for iPad's one column. */
  panes: boolean;
}

export const ListPaneContext = createContext<ListPane | null>(null);

/** Inside a list pane (two panes): its tab and toolbar. `null` elsewhere. */
export const useListPane = () => useContext(ListPaneContext);
