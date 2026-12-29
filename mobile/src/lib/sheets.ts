/** The routes of `(app)/_layout.tsx` that open as a sheet or full-screen form (`presentation`). */
export const SHEET_ROUTES: ReadonlySet<string> = new Set([
  'groups/new',
  'groups/[groupId]/add-members',
  'groups/[groupId]/default-split',
  'add',
  'edit-profile',
  'feedback',
  'delete-account',
  'settle-up',
]);

type Route = { key: string; name: string; state?: NavState };
export type NavState = { routes: readonly Route[] };

/** Whether a sheet is open, at any depth of the navigation state. */
export const isSheetOpen = (state: NavState | undefined): boolean =>
  !!state?.routes.some((route) => SHEET_ROUTES.has(route.name) || isSheetOpen(route.state));

/**
 * Whether a screen that isn't a sheet itself is open over one in its stack, e.g. a group opened
 * from a notification while adding an expense.
 */
export const isOverSheet = (routes: readonly { key: string; name: string }[], key: string) => {
  const index = routes.findIndex((route) => route.key === key);
  const route = routes[index];
  return (
    !!route &&
    !SHEET_ROUTES.has(route.name) &&
    routes.slice(0, index).some(({ name }) => SHEET_ROUTES.has(name))
  );
};
