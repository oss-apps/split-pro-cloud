/**
 * What's new: the changelog entries the web and the app get from /api/changelog, and which of them
 * someone has seen. Pure, so the app (mobile/) shares it.
 */

export type ChangelogTag = 'New' | 'Improved' | 'Fixed';
export type ChangelogPlatform = 'web' | 'ios' | 'android';

export interface ChangelogItem {
  slug: string;
  title: string;
  /** One short line for the app's sheet, its list and the web popover. */
  summary: string;
  /** YYYY-MM-DD */
  date: string;
  tag: ChangelogTag;
  platforms: ChangelogPlatform[];
  /** Site paths; the first is the one shown in the app and the popover. */
  images: string[];
  /** Where "Try it" goes, a path that exists in both the web app and the app. */
  tryPath: string | null;
  /** How many people asked for it in feedback, when we know. */
  requestedBy: number | null;
  /** The bullet points of a "Fixes and polish" entry. */
  items: string[];
}

export interface WhatsNewState {
  /** Entries dated on or before this day (YYYY-MM-DD) count as seen: set when someone signs in. */
  since: string | null;
  /** Opened in the list or the popover. */
  seen: string[];
  /** Shown in the app's "What's new" sheet, which only shows each entry once. */
  announced: string[];
}

export const EMPTY_WHATS_NEW: WhatsNewState = { since: null, seen: [], announced: [] };

const MAX_HIGHLIGHTS = 3;

const localDay = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => 'string' === typeof item) : [];

export const parseWhatsNew = (raw: string | null): WhatsNewState => {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<WhatsNewState> | null;
    if (!value || 'object' !== typeof value) {
      return EMPTY_WHATS_NEW;
    }
    return {
      since: 'string' === typeof value.since ? value.since : null,
      seen: strings(value.seen),
      announced: strings(value.announced),
    };
  } catch {
    return EMPTY_WHATS_NEW;
  }
};

/** Someone who just signed in has nothing new yet: everything up to today is seen. */
export const freshWhatsNew = (): WhatsNewState => ({ ...EMPTY_WHATS_NEW, since: localDay() });

const isNew = (entry: ChangelogItem, state: WhatsNewState, slugs: string[]) =>
  !(state.since && entry.date <= state.since) && !slugs.includes(entry.slug);

export const unseenEntries = (entries: ChangelogItem[], state: WhatsNewState) =>
  entries.filter((entry) => isNew(entry, state, state.seen));

/** The app's sheet: up to three of the newest features for this platform not shown yet. */
export const entriesToAnnounce = (
  entries: ChangelogItem[],
  state: WhatsNewState,
  platform: ChangelogPlatform,
) =>
  unseenEntries(entries, state)
    .filter(
      (entry) =>
        'Fixed' !== entry.tag &&
        entry.platforms.includes(platform) &&
        isNew(entry, state, state.announced),
    )
    .slice(0, MAX_HIGHLIGHTS);

/** Only the current entries are kept, so the stored lists stay small. */
export const markSeen = (state: WhatsNewState, entries: ChangelogItem[]): WhatsNewState => ({
  ...state,
  seen: entries.map((entry) => entry.slug),
  announced: entries.map((entry) => entry.slug),
});

export const markAnnounced = (state: WhatsNewState, entries: ChangelogItem[]): WhatsNewState => ({
  ...state,
  seen: state.seen.filter((slug) => entries.some((entry) => entry.slug === slug)),
  announced: entries.map((entry) => entry.slug),
});
