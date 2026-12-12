import { useQuery } from '@tanstack/react-query';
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

/** Account > API & AI is web-only. Open just that page in the in-app browser. */
const APP_PATHS = ['/add', '/groups', '/balances', '/activity', '/account'];
export const API_SETTINGS_URL = `${API_URL}/account/api`;
export const appTryPath = ({ tryPath }: ChangelogItem) => {
  if ('/account/api' === tryPath) {
    return API_SETTINGS_URL;
  }
  return tryPath && APP_PATHS.includes(tryPath) ? tryPath : null;
};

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

export const useWhatsNewStore = create<{ key: string; state: WhatsNewState | null }>(() => ({
  key: STORAGE_KEY,
  state: null,
}));

export const saveWhatsNew = (state: WhatsNewState) => {
  useWhatsNewStore.setState({ state });
  storage.setItem(useWhatsNewStore.getState().key, JSON.stringify(state)).catch(console.warn);
};

/** Preserve the cooldown across sign-ins; migrate the old device-wide state on upgrade. */
export const loadWhatsNew = async (userId: number, signingIn = false) => {
  const key = `${STORAGE_KEY}.${userId}`;
  useWhatsNewStore.setState({ key, state: null });
  const raw = await storage.getItem(key);
  const legacy = !raw && !signingIn ? await storage.getItem(STORAGE_KEY) : null;
  if (key === useWhatsNewStore.getState().key) {
    saveWhatsNew(!raw && signingIn ? freshWhatsNew() : parseWhatsNew(raw ?? legacy));
  }
};

export const useWhatsNewState = () => useWhatsNewStore((store) => store.state);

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
