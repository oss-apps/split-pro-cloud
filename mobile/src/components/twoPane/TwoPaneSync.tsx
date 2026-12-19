import {
  type Href,
  router,
  useIsPreview,
  useNavigation,
  useNavigationContainerRef,
  useRoute,
} from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { isSavingExpense } from '@/components/add-expense/useSaveExpense';
import { useTwoPane } from '@/lib/twoPane';
import {
  type PaneEntry,
  entryOfRoute,
  homeTabOf,
  hrefOf,
  isPaneTab,
  moveLayouts,
  paneActions,
  usePaneStore,
} from '@/store/paneStore';
import { colors } from '@/theme/tokens';

import { navigateToTab } from './paneNavigation';

type Route = { key: string; name: string; params?: object; state?: NavState };
type NavState = { routes: Route[] };

/** The first route named `name`, at any depth (the root wraps the app in a route of its own). */
const findRoute = (state: NavState | undefined, name: string): Route | undefined =>
  state?.routes.reduce<Route | undefined>(
    (found, route) => found ?? (name === route.name ? route : findRoute(route.state, name)),
    undefined,
  );

/**
 * A friend, group, expense or add route opened right over the tabs while the window shows two
 * panes (a link, a notification, a quick action, a peek that was tapped): the route closes and
 * what it shows opens in the right pane of its tab instead. Over another screen (Stats, a form) it stays a
 * screen. Returns whether it's moving: render `FoldedPlaceholder` instead of the screen then.
 */
export const useFoldIntoPane = (entry: PaneEntry | undefined) => {
  const twoPane = useTwoPane();
  const isPreview = useIsPreview();
  const navigation = useNavigation();
  const { key } = useRoute();
  const [moved, setMoved] = useState(false);
  // Only a route opened while showing two panes: one that was already open when the window
  // widened moves with what's under it, in `useTwoPaneSync`.
  const [openedInTwoPanes] = useState(twoPane);
  const entryKey = entry ? JSON.stringify(entry) : undefined;

  useEffect(() => {
    if (!openedInTwoPanes || !twoPane || isPreview || !entry || moved) return;
    // The route can render before it's in its navigator's state: check again when that changes.
    const check = () => {
      const routes = (navigation.getState() as NavState | undefined)?.routes ?? [];
      const index = routes.findIndex((route) => route.key === key);
      if (1 > index || '(tabs)' !== routes[index - 1]?.name) return false;
      setMoved(true);
      // A friend, group or expense shows in its own tab, where the list has it; the add form
      // opens over what's on screen.
      const { tab } = usePaneStore.getState();
      const target = 'add' === entry.kind && isPaneTab(tab) ? tab : homeTabOf(entry);
      router.back();
      paneActions.select(target, entry);
      if (target !== tab) navigateToTab(target);
      return true;
    };
    if (check()) return;
    const unsubscribe = navigation.addListener('state', () => {
      if (check()) unsubscribe();
    });
    return unsubscribe;
    // `entryKey` stands for `entry`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedInTwoPanes, twoPane, isPreview, entryKey, key, moved]);

  return moved;
};

/** What a route moving into the right pane shows for the moment before it closes. */
export const FoldedPlaceholder: React.FC = () => <View style={styles.placeholder} />;

/**
 * Keeps what's open when the window changes between one and two panes (folding, unfolding,
 * rotating, Split View). Two panes → one: what the right pane shows opens as pushed screens, so
 * Back goes through them to the list. One → two: friend, group, expense and add screens pushed
 * over the tabs move into the right pane. Call once, in the signed-in layout.
 */
export const useTwoPaneSync = () => {
  const twoPane = useTwoPane();
  const previous = useRef(twoPane);
  const navigation = useNavigationContainerRef();

  useEffect(() => {
    if (previous.current === twoPane) return;
    previous.current = twoPane;
    const { tab, stacks } = usePaneStore.getState();

    // A form that's saving closes on its own once saved: leave it where it is.
    const saving = isSavingExpense();
    const root = navigation.getRootState() as NavState | undefined;
    const routes = findRoute(root, '(app)')?.state?.routes ?? [];
    const tabsIndex = routes.findIndex((route) => '(tabs)' === route.name);
    const above = 0 > tabsIndex ? [] : routes.slice(tabsIndex + 1);

    if (!twoPane) {
      if (!isPaneTab(tab)) return;
      const entries = stacks[tab].filter((entry) => !saving || 'add' !== entry.kind);
      moveLayouts(() => {
        paneActions.set(tab, []);
        if (!entries.length) return;
        // Screens already pushed over the tabs (Stats opened from the pane) stay on top.
        if (above.length) router.dismissAll();
        entries.forEach((entry) => router.push(hrefOf(entry)));
        above.forEach((route) =>
          router.push({ pathname: `/${route.name}`, params: route.params } as Href),
        );
      });
      return;
    }

    if (!above.length) return;
    const entries = above.map(entryOfRoute);
    // Something that can't go in a pane (a form, settings) stays as it is, with what's under it.
    if (entries.some((entry) => !entry || (saving && 'add' === entry.kind))) return;
    const folded = entries as PaneEntry[];
    const target = isPaneTab(tab) ? tab : homeTabOf(folded[0]!);
    moveLayouts(() => {
      paneActions.set(target, folded);
      router.dismissAll();
      if (target !== tab) navigateToTab(target);
    });
  }, [twoPane, navigation]);
};

const styles = StyleSheet.create({
  placeholder: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
});
