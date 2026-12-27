import assert from 'node:assert/strict';
import { test } from 'node:test';

import { retryFailedPrefetches } from '~/utils/routeLoader';

void test('A tap during a prefetch whose script is gone gets an answer', async () => {
  // Next's own loader, in a page where every script fails to load
  Object.assign(globalThis, {
    window: {},
    self: {
      __BUILD_MANIFEST: { '/fixed': ['fixed.js'], '/next': ['next.js'] },
      requestIdleCallback: () => 0,
    },
    document: {
      querySelector: () => null,
      createElement: () => ({}),
      body: { appendChild: (script: { onerror: () => void }) => setTimeout(script.onerror, 5) },
    },
  });
  const { createRouteLoader, isAssetError } = await import('next/dist/client/route-loader');
  const loader = createRouteLoader('');

  const tapDuringPrefetch = async (route: string) => {
    const prefetch = loader.loadRoute(route, true).catch(() => 'failed');
    const tap = loader.loadRoute(route);
    assert.equal(await prefetch, 'failed');
    return Promise.race([tap, new Promise<null>((resolve) => setTimeout(resolve, 50, null))]);
  };

  // If this stops being null, Next fixed it and retryFailedPrefetches can go
  assert.equal(await tapDuringPrefetch('/next'), null);

  retryFailedPrefetches(loader);
  const answer = await tapDuringPrefetch('/fixed');
  // An asset error makes Next open the page with a full load
  assert.ok(answer && 'error' in answer && isAssetError(answer.error as Error));
});
