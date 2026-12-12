import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import {
  type ChangelogItem,
  type WhatsNewState,
  entriesToAnnounce,
  freshWhatsNew,
  markAnnounced,
  markSeen,
  parseWhatsNew,
  unseenEntries,
} from '~/lib/whatsNew';

const STORAGE_KEY = 'splitpro.whatsNew';
const HOUR = 60 * 60 * 1000;

const save = (key: string, state: WhatsNewState) => {
  try {
    localStorage.setItem(key, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
};

/** Shared by the sidebar and the Account page, so opening one clears the dot in both. */
const useStore = create<{ key: string; state: WhatsNewState | null }>(() => ({
  key: '',
  state: null,
}));

const fetchChangelog = async () => {
  const response = await fetch('/api/changelog');
  if (!response.ok) {
    throw new Error(`GET /api/changelog: ${response.status}`);
  }
  return ((await response.json()) as { entries: ChangelogItem[] }).entries;
};

/** The changelog, and which entries this browser hasn't opened yet. */
export const useWhatsNew = () => {
  const user = useSession().data?.user;
  const key = user ? `${STORAGE_KEY}.${user.id}` : null;
  const { data: entries = [] } = useQuery(['changelog'], fetchChangelog, {
    staleTime: HOUR,
    retry: false,
  });
  const state = useStore((store) => (key === store.key ? store.state : null));

  useEffect(() => {
    if (!key || key === useStore.getState().key) {
      return;
    }
    try {
      const initial = parseWhatsNew(localStorage.getItem(key) ?? localStorage.getItem(STORAGE_KEY));
      save(key, initial);
      useStore.setState({ key, state: initial });
    } catch {
      useStore.setState({ key, state: parseWhatsNew(null) });
    }
  }, [key]);

  const takeHighlights = useCallback(() => {
    if (!key || !state || !entries.length) {
      return [];
    }
    // Another tab may have opened the popover. Don't interrupt if we can't store the cooldown.
    try {
      const current = parseWhatsNew(localStorage.getItem(key));
      const cards = entriesToAnnounce(entries, current, 'web', user?.createdAt);
      if (cards.length) {
        const next = markAnnounced(current, cards);
        if (save(key, next)) {
          useStore.setState({ state: next });
          return cards;
        }
      }
    } catch {
      // Private mode: dot only.
    }
    return [];
  }, [entries, key, state, user?.createdAt]);

  const markAllSeen = () => {
    if (!key || !state || !entries.length) {
      return;
    }
    const next = markSeen(state, entries);
    save(key, next);
    useStore.setState({ state: next });
  };

  return {
    entries,
    unseen: state ? unseenEntries(entries, state) : [],
    markAllSeen,
    takeHighlights,
  };
};

/** On the sign-in page: nothing is new to someone signing in to this browser for the first time. */
export const startWhatsNewFresh = () => {
  try {
    if (null === localStorage.getItem(STORAGE_KEY)) {
      save(STORAGE_KEY, freshWhatsNew());
    }
  } catch {
    // Private mode
  }
};
