import { type RouteLoader } from 'next/dist/client/route-loader';

/**
 * A tap on a link whose page is still being prefetched waits for that prefetch. If it then fails
 * (its files are gone after a deploy, or it takes over 3.8 s), Next never answers the tap, which
 * does nothing. Here the tap starts its own load instead. When that fails too, Next opens the page
 * with a full load.
 */
export const retryFailedPrefetches = (loader: Pick<RouteLoader, 'loadRoute'>) => {
  const loadRoute = loader.loadRoute.bind(loader);
  const prefetches = new Map<string, ReturnType<typeof loadRoute>>();

  loader.loadRoute = (route, isPrefetch) => {
    const running = prefetches.get(route);
    if (running) {
      return isPrefetch ? running : running.catch(() => loadRoute(route));
    }
    if (!isPrefetch) {
      return loadRoute(route);
    }

    const prefetch = loadRoute(route, true).finally(() => prefetches.delete(route));
    prefetches.set(route, prefetch);
    return prefetch;
  };

  return () => {
    loader.loadRoute = loadRoute;
  };
};
