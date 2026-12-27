/**
 * The app's pages whose HTML can be the same empty shell for everyone. Which of them are, the build
 * decides: a page with getServerSideProps is not, and always comes from the server.
 */
const APP_PAGES = [
  '/balances',
  '/balances/[friendId]',
  '/balances/[friendId]/expenses/[expenseId]',
  '/groups',
  '/groups/[groupId]',
  '/groups/[groupId]/stats',
  '/groups/[groupId]/expenses/[expenseId]',
  '/expenses/[expenseId]',
  '/activity',
  '/activity/stats',
  '/add',
  '/account',
  '/account/api',
  '/import-splitwise',
];

/** Any address of a page gets the same shell. 0 stands in for its ids. */
export const SHELL_PATHS = APP_PAGES.map((page) => page.replace(/\[\w+\]/g, '0'));

const PATTERNS = APP_PAGES.map(
  (page) =>
    // Friend and group ids are numbers: /balances/expenses is a page of its own
    new RegExp(`^${page.replace('[expenseId]', '[^/]+').replace(/\[\w+Id\]/g, '\\d+')}$`),
);

export const shellPathOf = (pathname: string) =>
  SHELL_PATHS[PATTERNS.findIndex((pattern) => pattern.test(pathname))];

/** The build this HTML belongs to, if it is a shell. */
export const shellBuildOf = (html: string) =>
  html.includes('"nextExport":true') ? /"buildId":"([^"]+)"/.exec(html)?.[1] : undefined;
