/**
 * Where to go after signing in, when it is a page on this site that sent the user here: connecting
 * an app (/oauth/authorize). Only relative paths, so it can't send anyone elsewhere.
 */
export const getSafeCallbackPath = (value: unknown) =>
  'string' === typeof value && /^\/oauth\/[^\\\s]*$/.test(value) && !value.startsWith('//')
    ? value
    : null;
