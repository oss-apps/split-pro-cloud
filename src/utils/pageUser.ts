/**
 * Keeps one page load to one person's data. _app asks for the session and the page's own data at
 * the same time, so answers wait here until it knows who is signed in. An answer for someone else,
 * who signed in from another tab, starts the page again instead of being shown.
 */

/** On every tRPC answer: the id of the user it is for. */
export const USER_ID_HEADER = 'x-splitpro-user';

let userId: number | undefined;
let opened: Promise<void> | undefined;
let open: (() => void) | undefined;

/** Until openFor, answers wait. Signed out, that is for good: the browser is off to sign-in. */
export const holdAnswers = () => {
  opened = new Promise((resolve) => {
    open = resolve;
  });
};

/** The page now shows this user's data. */
export const openFor = (id: number) => {
  userId = id;
  open?.();
};

export const isSomeoneElse = (id: number | undefined) =>
  undefined !== userId && undefined !== id && userId !== id;

export const fetchForPageUser = async (url: RequestInfo | URL | string, options?: RequestInit) => {
  const response = await fetch(url, options);
  await opened;
  const answeredTo = response.headers.get(USER_ID_HEADER);
  if (answeredTo && isSomeoneElse(Number(answeredTo))) {
    window.location.reload();
    return new Promise<never>(() => undefined);
  }
  return response;
};
