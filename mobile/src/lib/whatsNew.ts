import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { create } from 'zustand';

import {
  type ChangelogItem,
  type ChangelogPlatform,
  type WhatsNewState,
  freshWhatsNew,
  parseWhatsNew,
} from '~/lib/whatsNew';

import { API_URL } from './config';
import { storage } from './storage';

/**
 * What's new: the changelog from the server's /api/changelog (so new entries need no app release)
 * and which entries this device has seen. The rules are shared with the web in ~/lib/whatsNew.
 */

const STORAGE_KEY = 'splitpro.whatsNew';
const HOUR = 60 * 60 * 1000;

export const PLATFORM: ChangelogPlatform = 'android' === Platform.OS ? 'android' : 'ios';

/** "Try it" only opens screens the app has; an entry may point at a web-only page. */
const APP_PATHS = ['/add', '/groups', '/balances', '/activity', '/account'];
export const appTryPath = (entry: ChangelogItem) =>
  entry.tryPath && APP_PATHS.includes(entry.tryPath) ? entry.tryPath : null;

export const changelogImageUrl = (path: string) => `${API_URL}${path}`;

const fetchChangelog = async () => {
  const response = await fetch(`${API_URL}/api/changelog`);
  if (!response.ok) {
    throw new Error(`GET /api/changelog: ${response.status}`);
  }
  return ((await response.json()) as { entries: ChangelogItem[] }).entries;
};

export const useChangelog = () =>
  useQuery(['changelog'], fetchChangelog, { staleTime: HOUR, cacheTime: Infinity, retry: 1 });

export const useWhatsNewStore = create<{ state: WhatsNewState | null }>(() => ({ state: null }));

export const saveWhatsNew = (state: WhatsNewState) => {
  useWhatsNewStore.setState({ state });
  storage.setItem(STORAGE_KEY, JSON.stringify(state)).catch(console.warn);
};

/** Signing in on this device: nothing is new yet, so the sheet waits for the next update. */
export const startWhatsNewFresh = () => saveWhatsNew(freshWhatsNew());

/** The seen state, read from storage once. Null until it's loaded. */
export const useWhatsNewState = () => {
  const state = useWhatsNewStore((store) => store.state);

  useEffect(() => {
    if (state) {
      return;
    }
    storage
      .getItem(STORAGE_KEY)
      .then((raw) => {
        if (!useWhatsNewStore.getState().state) {
          useWhatsNewStore.setState({ state: parseWhatsNew(raw) });
        }
      })
      .catch(console.warn);
  }, [state]);

  return state;
};

/** "Dec 9" in the app's language. */
export const formatEntryDate = (date: string, language: string) => {
  const [year = 1970, month = 1, day = 1] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }).format(
    new Date(year, month - 1, day),
  );
};

export const PLATFORM_NAMES: Record<ChangelogPlatform, string> = {
  web: 'Web',
  ios: 'iPhone',
  android: 'Android',
};
