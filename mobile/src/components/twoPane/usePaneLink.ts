import { type PaneEntry, sameEntry, usePaneStore } from '@/store/paneStore';

import { useListPane, usePane } from './paneContext';
import { openDetail } from './paneNavigation';

/**
 * For a row that opens a friend, group or expense, with two panes: in the list pane it opens in
 * the right pane (`selected` while it's shown there); in the right pane it opens over what the
 * pane shows. `onLinkPress` is for the row's `Link`: preventing the default stops it pushing the
 * route. In the phone layout all are unset, and the row works as before.
 */
export const usePaneLink = (entry: PaneEntry | undefined) => {
  const listPane = useListPane();
  // iPad's one column has a list title of its own, but its rows open as before.
  const list = listPane?.panes ? listPane : null;
  const pane = usePane();
  const selected = usePaneStore(
    (state) => !!list && !!entry && sameEntry(state.stacks[list.tab][0], entry),
  );

  if ((!list && !pane) || !entry) {
    return { inList: false, selected: false, open: undefined, onLinkPress: undefined };
  }

  const open = () =>
    pane
      ? openDetail(entry, { from: 'pane', tab: pane.tab })
      : openDetail(entry, { from: 'list', tab: list?.tab });
  return {
    inList: !!list,
    selected,
    open,
    /**
     * For the row's `Link`, which also calls the row's own `onPress` (`open`): stops the Link
     * pushing its route. It does unless `defaultPrevented`, which React Native's press events
     * don't set (they aren't cancelable) and only read: shadow it. If that fails, the route still
     * moves into the pane (see `useFoldIntoPane`).
     */
    onLinkPress: (event: object) => {
      try {
        Object.defineProperty(event, 'defaultPrevented', { value: true });
      } catch {
        // Not extensible: the fold takes over.
      }
    },
  };
};
