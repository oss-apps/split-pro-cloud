import { useQueryClient } from '@tanstack/react-query';
import Router from 'next/router';
import { useEffect } from 'react';

import { shouldLoadNewBuild } from '~/utils/newBuild';
import { retryFailedPrefetches } from '~/utils/routeLoader';

const CHECK_INTERVAL_MS = 60_000;
const CHECK_TIMEOUT_MS = 10_000;

/**
 * Moves a tab that stayed open during a deploy to the new build. Coming back to the tab asks the
 * server which build it runs, at most once a minute. If it's another one, the next page opens with
 * a full load. The tab never reloads by itself, and a failed check changes nothing.
 *
 * A tab that wasn't left hasn't asked. Next fully loads a page itself when its files are gone.
 */
export const useNewBuild = () => {
  const queryClient = useQueryClient();

  useEffect(() => {
    const { router } = Router;
    if (!router) {
      return;
    }

    let hasNewBuild = false;
    let lastCheckAt = Date.now();
    let isPageInUse = false;
    let { pathname } = window.location;

    const check = () => {
      if ('visible' !== document.visibilityState || Date.now() - lastCheckAt < CHECK_INTERVAL_MS) {
        return;
      }
      lastCheckAt = Date.now();
      fetch('/api/build-id', { cache: 'no-store', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) })
        .then((response) => response.json() as Promise<{ buildId?: string }>)
        .then(({ buildId }) => {
          hasNewBuild = !!buildId && buildId !== window.__NEXT_DATA__.buildId;
        })
        .catch(() => undefined);
    };

    const onUse = () => {
      isPageInUse = true;
    };
    const onRouteChange = () => {
      if (pathname !== window.location.pathname) {
        ({ pathname } = window.location);
        isPageInUse = false;
      }
    };
    const unsubscribe = queryClient
      .getMutationCache()
      .subscribe(({ type }) => ('updated' === type ? onUse() : undefined));

    // Links and useRouter() call these too. Back and Forward don't, and stay as they are.
    const push = router.push.bind(router);
    const replace = router.replace.bind(router);
    const withNewBuild =
      (open: typeof push, load: (url: string) => void): typeof push =>
      (url, as, options) => {
        const to = as ?? url;
        if (
          'string' !== typeof to ||
          !shouldLoadNewBuild({
            from: window.location.href,
            to,
            shallow: options?.shallow,
            hasNewBuild,
            isOnline: navigator.onLine,
            isPageInUse: isPageInUse || 0 < queryClient.isMutating(),
          })
        ) {
          return open(url, as, options);
        }

        load(to);
        // Like Next's own full loads: nothing waiting for the navigation runs in the old page
        return new Promise(() => undefined);
      };
    router.push = withNewBuild(push, (url) => window.location.assign(url));
    router.replace = withNewBuild(replace, (url) => window.location.replace(url));

    const stopRetrying = retryFailedPrefetches(router.pageLoader.routeLoader);

    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    document.addEventListener('input', onUse);
    Router.events.on('routeChangeComplete', onRouteChange);
    return () => {
      router.push = push;
      router.replace = replace;
      unsubscribe();
      stopRetrying();
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      document.removeEventListener('input', onUse);
      Router.events.off('routeChangeComplete', onRouteChange);
    };
  }, [queryClient]);
};
