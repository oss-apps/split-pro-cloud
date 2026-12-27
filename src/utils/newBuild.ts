type Navigation = {
  /** Where the person is, an absolute URL */
  from: string;
  /** Where they are going: absolute, or relative to `from` */
  to: string;
  shallow?: boolean;
  hasNewBuild: boolean;
  isOnline: boolean;
  /** They typed or saved something on this page */
  isPageInUse: boolean;
};

/**
 * Whether to open a page with a full load, which moves the tab to the newly deployed build. Only
 * when it leaves the page (not for a new query, filter or hash) and can't cost the person anything:
 * what they entered, or a save's request, message or form reset. The Add form is left alone however
 * little is in it. A navigation skipped here is harmless, a later one gets the new build.
 */
export const shouldLoadNewBuild = ({
  from,
  to,
  shallow,
  hasNewBuild,
  isOnline,
  isPageInUse,
}: Navigation) => {
  if (!hasNewBuild || !isOnline || isPageInUse || shallow) {
    return false;
  }

  const current = new URL(from);
  const next = new URL(to, from);
  return (
    '/add' !== current.pathname &&
    next.origin === current.origin &&
    next.pathname !== current.pathname
  );
};
