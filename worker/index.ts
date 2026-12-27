import { type PushMessage } from '~/types';

import { SHELL_PATHS, shellBuildOf, shellPathOf } from './pages';

declare let self: ServiceWorkerGlobalScope;

/*
 * The app's pages open from their empty HTML shells, kept here without asking the server. Shells
 * belong to one build, like the scripts next-pwa keeps for it, and are gone as soon as the server
 * is known to have another: pages then come from the server until the new version is installed.
 */

const BUILD_ID = process.env.BUILD_ID!;
const SHELLS_PREFIX = 'shells-';
const SHELLS = SHELLS_PREFIX + BUILD_ID;
/** Longer than a page takes to ask for its scripts. */
const PAGE_LOAD = 2000;

// Signed out, so a shell can't hold anything personal. Redirects aren't followed: one to another
// site would fail like a lost connection, and the old shells would stay.
const fetchShell = (path: string) =>
  fetch(path, { cache: 'no-store', credentials: 'omit', redirect: 'manual' });

const keepShell = async (path: string, response: Response) => {
  if (500 <= response.status) {
    return; // A server in trouble doesn't tell which version it has
  }
  const isOurs =
    response.ok && !response.redirected && BUILD_ID === shellBuildOf(await response.clone().text());
  if (isOurs) {
    await (await caches.open(SHELLS)).put(path, response);
  } else {
    // Another build, whatever its page is now: a shell, server-rendered, redirected or gone
    await caches.delete(SHELLS);
  }
};

const openPage = async (event: FetchEvent, path: string) => {
  const { cache, referrer } = event.request;
  const shell = await caches.match(path, { cacheName: SHELLS }).catch(() => undefined);
  // Full page loads from inside the app, location.reload() too, always get the current version. So do
  // the browser's own reloads, except in Safari: there they look like opening the page.
  const wantsServer = 'no-cache' === cache || referrer.startsWith(self.location.origin);
  if (shell && !wantsServer) {
    event.waitUntil(
      fetchShell(path)
        .then((response) => keepShell(path, response))
        .catch(console.error),
    );
    return shell;
  }
  try {
    const response = await fetch(event.request);
    event.waitUntil(keepShell(path, response.clone()).catch(console.error));
    return response;
  } catch (error) {
    if (shell) {
      return shell;
    }
    throw error;
  }
};

self.addEventListener('install', (event) => {
  const keepAll = async () => {
    for (const path of SHELL_PATHS) {
      // One we miss comes from the server
      await fetchShell(path)
        .then((response) => keepShell(path, response))
        .catch(console.error);
    }
  };
  event.waitUntil(keepAll());
});

self.addEventListener('fetch', (event) => {
  const { origin, pathname } = new URL(event.request.url);
  const path =
    'navigate' === event.request.mode && self.location.origin === origin && shellPathOf(pathname);
  if (!path) {
    return;
  }
  event.respondWith(openPage(event, path));
  // A new version can't take over, and delete this one's scripts, until the page has loaded them
  event.waitUntil(new Promise((resolve) => setTimeout(resolve, PAGE_LOAD)));
});

self.addEventListener('activate', () => {
  caches
    .keys()
    .then((names) =>
      names
        .filter((name) => name.startsWith(SHELLS_PREFIX) && SHELLS !== name)
        .map((name) => caches.delete(name)),
    )
    .catch(console.error);
});

// Earlier versions kept API answers, profile pictures and the app consent page (it shows your
// email). No waitUntil: every page would wait for a slow delete.
self.addEventListener('activate', () => {
  Promise.all([
    caches.delete('apis'),
    caches.delete('cross-origin'),
    caches
      .open('others')
      .then((cache) => cache.delete('/oauth/authorize', { ignoreSearch: true, ignoreVary: true })),
  ]).catch(console.error);
});

self.addEventListener('push', function (event) {
  if (!event) return;
  const data = JSON.parse(event?.data?.text() ?? '{}') as PushMessage;
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.message,
      icon: '/icons/android-chrome-192x192.png',
    }),
  );
});

self.addEventListener('notificationclick', function (event) {
  if (!event) return;

  event.notification.close();
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (clientList) {
        if (clientList.length > 0) {
          let client = clientList[0];
          for (const _client of clientList) {
            if (_client.focused) {
              client = _client;
            }
          }

          return client?.focus();
        }
        return self.clients?.openWindow('/');
      }),
  );
});
