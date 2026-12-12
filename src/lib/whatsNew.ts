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
  highlight: boolean;
  platforms: ChangelogPlatform[];
  /** One or two iPhone screenshots (site paths); the first is shown in the app and the popover. */
  images: string[];
  /** Web path for "Try it"; the app maps supported destinations. */
  tryPath: string | null;
  /** The bullet points of a "Fixes and polish" entry. */
  items: string[];
}

export interface WhatsNewState {
  /** Entries dated on or before this day (YYYY-MM-DD) count as seen: set when someone signs in. */
  since: string | null;
  /** Opened in the list or the popover. */
  seen: string[];
  /** Already announced automatically, independent of the unread dot. */
  announced: string[];
  firstLaunchAt: number;
  lastShownAt: number | null;
}

const DAY = 24 * 60 * 60 * 1000;
const MAX_HIGHLIGHTS = 3;

const localDay = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => 'string' === typeof item) : [];

export const parseWhatsNew = (raw: string | null, now = Date.now()): WhatsNewState => {
  let value: Partial<WhatsNewState> | null = null;
  try {
    value = JSON.parse(raw ?? 'null') as Partial<WhatsNewState> | null;
  } catch {
    // Treat invalid storage as the first launch.
  }
  return {
    since: 'string' === typeof value?.since ? value.since : null,
    seen: strings(value?.seen),
    announced: strings(value?.announced),
    firstLaunchAt: 'number' === typeof value?.firstLaunchAt ? value.firstLaunchAt : now,
    lastShownAt: 'number' === typeof value?.lastShownAt ? value.lastShownAt : null,
  };
};

/** Someone who just signed in has nothing new yet: everything up to today is seen. */
export const freshWhatsNew = (): WhatsNewState => ({ ...parseWhatsNew(null), since: localDay() });

const isNew = (entry: ChangelogItem, state: WhatsNewState, slugs: string[]) =>
  !(state.since && entry.date <= state.since) && !slugs.includes(entry.slug);

export const unseenEntries = (entries: ChangelogItem[], state: WhatsNewState) =>
  entries.filter((entry) => isNew(entry, state, state.seen));

/** Only automatic announcements are throttled. The dot and manual list stay available. */
export const entriesToAnnounce = (
  entries: ChangelogItem[],
  state: WhatsNewState,
  platform: ChangelogPlatform,
  createdAt?: string | null,
  now = Date.now(),
) => {
  const signup = createdAt ? Date.parse(createdAt) : NaN;
  const start = Number.isFinite(signup) ? signup : state.firstLaunchAt;
  if (now - start < 7 * DAY || (null !== state.lastShownAt && now - state.lastShownAt < 14 * DAY)) {
    return [];
  }
  return unseenEntries(entries, state)
    .filter(
      (entry) =>
        true === entry.highlight &&
        'Fixed' !== entry.tag &&
        entry.platforms.includes(platform) &&
        isNew(entry, state, state.announced),
    )
    .slice(0, MAX_HIGHLIGHTS);
};

/** Only the current entries are kept, so the stored lists stay small. */
export const markSeen = (state: WhatsNewState, entries: ChangelogItem[]): WhatsNewState => ({
  ...state,
  seen: entries.map((entry) => entry.slug),
  announced: entries.map((entry) => entry.slug),
});

export const markAnnounced = (
  state: WhatsNewState,
  cards: ChangelogItem[],
  now = Date.now(),
): WhatsNewState => ({
  ...state,
  lastShownAt: now,
  announced: [...state.announced, ...cards.map((entry) => entry.slug)],
});
