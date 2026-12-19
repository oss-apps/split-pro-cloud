import { type Href } from 'expo-router';
import { create } from 'zustand';

export type AddParams = {
  friendId?: string;
  groupId?: string;
  expenseId?: string;
  shortcut?: string;
};

/** One screen shown in the right pane, like a route of the phone layout. */
export type PaneEntry =
  | { kind: 'friend'; friendId: number }
  | { kind: 'group'; groupId: number }
  | { kind: 'expense'; expenseId: string }
  | { kind: 'add'; params: AddParams };

/** The tabs that show two panes. Account stays one column. */
export type PaneTab = 'balances' | 'groups' | 'activity';
export type AppTab = PaneTab | 'account';

export const isPaneTab = (tab: AppTab): tab is PaneTab => 'account' !== tab;

/** The tab an entry opens in when the current tab has no panes (Account). */
export const homeTabOf = (entry: PaneEntry): PaneTab =>
  'group' === entry.kind ? 'groups' : 'expense' === entry.kind ? 'activity' : 'balances';

/** The phone layout's route for an entry. */
export const hrefOf = (entry: PaneEntry): Href => {
  switch (entry.kind) {
    case 'friend':
      return { pathname: '/balances/[friendId]', params: { friendId: String(entry.friendId) } };
    case 'group':
      return { pathname: '/groups/[groupId]', params: { groupId: String(entry.groupId) } };
    case 'expense':
      return { pathname: '/expenses/[expenseId]', params: { expenseId: entry.expenseId } };
    case 'add':
      return { pathname: '/add', params: entry.params };
  }
};

const ADD_PARAMS = ['friendId', 'groupId', 'expenseId', 'shortcut'] as const;

/** The entry a route of the phone layout shows, if it can be shown in a right pane. */
export const entryOfRoute = (route: { name: string; params?: object }): PaneEntry | undefined => {
  const params = (route.params ?? {}) as Record<string, string | undefined>;
  const id = (value?: string) => (/^\d+$/.test(value ?? '') ? Number(value) : undefined);
  switch (route.name) {
    case 'balances/[friendId]': {
      const friendId = id(params.friendId);
      return friendId ? { kind: 'friend', friendId } : undefined;
    }
    case 'groups/[groupId]': {
      const groupId = id(params.groupId);
      return groupId ? { kind: 'group', groupId } : undefined;
    }
    case 'expenses/[expenseId]':
      return params.expenseId ? { kind: 'expense', expenseId: params.expenseId } : undefined;
    case 'add':
      return {
        kind: 'add',
        params: Object.fromEntries(
          ADD_PARAMS.filter((key) => params[key]).map((key) => [key, params[key]]),
        ),
      };
    default:
      return undefined;
  }
};

export const sameEntry = (a?: PaneEntry, b?: PaneEntry) =>
  !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

interface PaneState {
  /** What each tab's right pane shows: the last entry, with the ones under it to go back to. */
  stacks: Record<PaneTab, PaneEntry[]>;
  /** The tab on screen. */
  tab: AppTab;
  /** What's open is moving between layouts (see `moveLayouts`). */
  moving: boolean;
}

export const usePaneStore = create<PaneState>()(() => ({
  stacks: { balances: [], groups: [], activity: [] },
  tab: 'balances',
  moving: false,
}));

/** The entry a tab's right pane shows. */
export const usePaneTop = (tab: PaneTab) =>
  usePaneStore((state) => state.stacks[tab][state.stacks[tab].length - 1]);

/**
 * Moves what's open between the right pane and pushed screens (the window changed between one and
 * two panes). Forms keep what's entered and stop asking to discard while `moving`; the move waits
 * a moment for them to drop their guard (a guarded route can't be closed in the same tick).
 */
export const moveLayouts = (move: () => void) => {
  usePaneStore.setState({ moving: true });
  setTimeout(() => {
    move();
    // In case no form takes it over (see `movedForm`).
    setTimeout(movedForm, 1000);
  }, 50);
};
export const isMovingLayouts = () => usePaneStore.getState().moving;
/** A moved form took over what was entered: from now on it asks before closing again. */
export const movedForm = () => {
  if (isMovingLayouts()) usePaneStore.setState({ moving: false });
};

/**
 * Asks before the right pane's entry goes away (a form with unsaved changes): calls `proceed` if
 * the user agrees. One per tab, set by the entry on top.
 */
type Guard = (proceed: () => void) => void;
const guards = new Map<PaneTab, Guard>();

/** Sets the tab's guard. Returns a function that removes it (if it's still the one set). */
export const setPaneGuard = (tab: PaneTab, guard: Guard) => {
  guards.set(tab, guard);
  return () => {
    if (guards.get(tab) === guard) guards.delete(tab);
  };
};

const guarded = (tab: PaneTab, action: () => void) => {
  const guard = guards.get(tab);
  if (!guard) {
    action();
    return;
  }
  guard(() => {
    guards.delete(tab);
    action();
  });
};

const setStack = (tab: PaneTab, update: (stack: PaneEntry[]) => PaneEntry[]) =>
  usePaneStore.setState((state) => ({
    stacks: { ...state.stacks, [tab]: update(state.stacks[tab]) },
  }));

const PANE_TABS: readonly PaneTab[] = ['balances', 'groups', 'activity'];
const topOf = (tab: PaneTab) => usePaneStore.getState().stacks[tab].at(-1);

/**
 * There's one add form at a time, like the phone layout's single modal: before opening one, close
 * another tab's (asking first if it has changes), then `then()`.
 */
const withOneAddForm = (tab: PaneTab, entry: PaneEntry, then: () => void) => {
  const other =
    'add' === entry.kind
      ? PANE_TABS.find(
          (each) =>
            each !== tab && usePaneStore.getState().stacks[each].some((e) => 'add' === e.kind),
        )
      : undefined;
  if (!other) {
    then();
    return;
  }
  guarded(other, () => {
    setStack(other, (stack) =>
      stack.slice(
        0,
        stack.findIndex((e) => 'add' === e.kind),
      ),
    );
    withOneAddForm(tab, entry, then);
  });
};

export const paneActions = {
  setTab: (tab: AppTab) => {
    if (usePaneStore.getState().tab !== tab) usePaneStore.setState({ tab });
  },
  /** Opens `entry` on its own, like picking it in the list. */
  select: (tab: PaneTab, entry: PaneEntry) => {
    const stack = usePaneStore.getState().stacks[tab];
    if (1 === stack.length && sameEntry(stack[0], entry)) return;
    guarded(tab, () => withOneAddForm(tab, entry, () => setStack(tab, () => [entry])));
  },
  /** Opens `entry` over what the pane shows, like pushing a screen. */
  push: (tab: PaneTab, entry: PaneEntry) =>
    withOneAddForm(tab, entry, () =>
      setStack(tab, (stack) =>
        sameEntry(stack[stack.length - 1], entry) ? stack : [...stack, entry],
      ),
    ),
  /** Goes back to what was under the pane's last entry. */
  pop: (tab: PaneTab) => guarded(tab, () => setStack(tab, (stack) => stack.slice(0, -1))),
  /**
   * `pop`, if the pane still shows `entry`: something that finishes later (a removal, a save)
   * doesn't close what was opened since.
   */
  popIf: (tab: PaneTab, entry: PaneEntry) => {
    if (sameEntry(topOf(tab), entry)) paneActions.pop(tab);
  },
  /** Swaps the pane's last entry, if it's still `entry` (no guard: the entry asks itself). */
  replaceIf: (tab: PaneTab, entry: PaneEntry, next: PaneEntry) => {
    if (sameEntry(topOf(tab), entry)) setStack(tab, (stack) => [...stack.slice(0, -1), next]);
  },
  /** Closes, in every pane, what's gone (a deleted group) and anything opened over it. */
  forget: (gone: (entry: PaneEntry) => boolean) =>
    usePaneStore.setState((state) => ({
      stacks: Object.fromEntries(
        Object.entries(state.stacks).map(([tab, stack]) => {
          const index = stack.findIndex(gone);
          return [tab, 0 > index ? stack : stack.slice(0, index)];
        }),
      ) as PaneState['stacks'],
    })),
  /** Sets what the pane shows, without asking (moving it between layouts). */
  set: (tab: PaneTab, entries: PaneEntry[]) => setStack(tab, () => entries),
  /** Forgets every pane (signing out: the next account starts from its own lists). */
  reset: () => {
    guards.clear();
    usePaneStore.setState({
      stacks: { balances: [], groups: [], activity: [] },
      tab: 'balances',
      moving: false,
    });
  },
};
