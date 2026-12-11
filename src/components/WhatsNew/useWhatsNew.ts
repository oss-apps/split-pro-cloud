import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { create } from 'zustand';
import {
  type ChangelogItem,
  type WhatsNewState,
  freshWhatsNew,
  markSeen,
  parseWhatsNew,
  unseenEntries,
} from '~/lib/whatsNew';

const STORAGE_KEY = 'splitpro.whatsNew';
const HOUR = 60 * 60 * 1000;

const save = (state: WhatsNewState) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode: the dot comes back next time
  }
};

/** Shared by the sidebar and the Account page, so opening one clears the dot in both. */
const useStore = create<{ state: WhatsNewState | null }>(() => ({ state: null }));

const fetchChangelog = async () => {
  const response = await fetch('/api/changelog');
  if (!response.ok) {
    throw new Error(`GET /api/changelog: ${response.status}`);
  }
  return ((await response.json()) as { entries: ChangelogItem[] }).entries;
};

/** The changelog, and which entries this browser hasn't opened yet. */
export const useWhatsNew = () => {
  const { data: entries = [] } = useQuery(['changelog'], fetchChangelog, {
    staleTime: HOUR,
    retry: false,
  });
  const state = useStore((store) => store.state);

  useEffect(() => {
    if (null === useStore.getState().state) {
      useStore.setState({ state: parseWhatsNew(localStorage.getItem(STORAGE_KEY)) });
    }
  }, []);

  const markAllSeen = () => {
    if (!state || !entries.length) {
      return;
    }
    const next = markSeen(state, entries);
    save(next);
    useStore.setState({ state: next });
  };

  return { entries, unseen: state ? unseenEntries(entries, state) : [], markAllSeen };
};

/** On the sign-in page: nothing is new to someone signing in to this browser for the first time. */
export const startWhatsNewFresh = () => {
  try {
    if (null === localStorage.getItem(STORAGE_KEY)) {
      save(freshWhatsNew());
    }
  } catch {
    // Private mode
  }
};
