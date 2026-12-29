import catalog from '~/lib/paperScenes.json';
import backgrounds from '~/lib/paperHeaders.json';

export const PAPER_ROOT = '/paper/v3';
// Feather the top, then ease out to near-full strength behind the title.
export const paperScrimStops = [
  { offset: '0%', opacity: 0 },
  { offset: '8%', opacity: 0.08 },
  { offset: '20%', opacity: 0.27 },
  { offset: '32%', opacity: 0.43 },
  { offset: '44%', opacity: 0.56 },
  { offset: '56%', opacity: 0.64 },
  { offset: '68%', opacity: 0.68 },
  { offset: '82%', opacity: 0.696 },
  { offset: '100%', opacity: 0.7 },
];

// Dominant paper under the title, sampled separately from each day/night header.
export const headerColors: Record<string, { light: string; dark: string }> = backgrounds;
export const scenes = catalog.map(({ id, title }) => ({ id, title, key: `scenes/${id}` }));
const sceneKeys = new Set(scenes.map(({ key }) => key));
const defaults = 64;

// Keep these seeds in sync with the paper-cut generator (src/catalog.mjs).
const hashId = (id: number | string) => {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

const padded = (n: number) => String(n).padStart(2, '0');
// Columns in each half of the avatars-v2 manifest: reds, greens/deep blues,
// golds/peach, blues. Separate repeated base colours between the two halves.
const portraits = [
  [
    [9, 2, 15],
    [14, 1, 6],
    [3, 8, 11],
    [4, 5, 10],
  ],
  [
    [20, 21, 23],
    [22, 16, 0],
    [17, 19, 13],
    [12, 18, 7],
  ],
] as const;

// A seeded permutation, not independent draws with replacement. Neighbouring
// blocks have disjoint portraits, so even a run crossing a boundary has 12
// different faces. Each block reshuffles both the palette and its editions.
const portraitEdition = (id: number) => {
  const block = Math.floor((id - 1) / 12);
  const index = id - 1 - block * 12;
  const palette = portraits[block & 1]!;
  const rank = (key: number) => hashId(`face:${block}:${key}`);
  const order = [0, 1, 2, 3].sort((a, b) => rank(a + 24) - rank(b + 24));
  const column = palette[order[index % 4]!]!;
  return [...column].sort((a, b) => rank(a) - rank(b))[Math.floor(index / 4) % 3]!;
};

// Physical pixels, including high-density screens and browser zoom.
export const portraitCuts = [32, 48, 96, 128, 192, 288, 384] as const;
export const portraitCut = (size: number, scale: number) =>
  portraitCuts.find((cut) => cut >= size * scale) ?? 384;

export const paperFace = (id: number, theme: 'light' | 'dark') =>
  `avatars-v2/${padded(portraitEdition(id))}/${theme}`;
export const defaultArt = (id: number) => `defaults/${padded(hashId(id) % defaults)}`;
export const isArtKey = (key: string) =>
  sceneKeys.has(key) || /^defaults\/(?:[0-5]\d|6[0-3])$/.test(key);
export const nextLandscape = (id: number, current: string) =>
  current.startsWith('defaults/')
    ? `defaults/${padded((Number(current.slice(-2)) + 1) % defaults)}`
    : defaultArt(id);

const normalize = (text: string) =>
  text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f\ufe0f\u20e3]+/gu, '')
    .replace(/[^\p{L}\p{M}]+/gu, ' ')
    .trim();

// Stable sort preserves manifest order for ties. Han phrases don't require word breaks.
const rules = [...catalog]
  .sort((a, b) => b.priority - a.priority)
  .map(({ id, keywords }) => ({
    key: `scenes/${id}`,
    words: keywords
      .map(normalize)
      .filter(Boolean)
      .map((word) => (/\p{Script=Han}/u.test(word) ? word : ` ${word} `)),
  }));

export const keywordArt = (name: string) => {
  const text = ` ${normalize(name)} `;
  return rules.find(({ words }) => words.some((word) => text.includes(word)))?.key;
};

export type PaperGroup = {
  id: number;
  name: string;
  artKey?: string | null;
  /** A link to the group's own photo, shown instead of the art. */
  image?: string | null;
};

/** Older servers and rows waiting for the background migration have no stored picture yet. */
export const groupArt = ({ id, name, artKey }: PaperGroup) =>
  artKey && isArtKey(artKey) ? artKey : keywordArt(name) ?? defaultArt(id);
