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
const hashId = (id: number) => {
  let h = 2166136261;
  for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

const padded = (n: number) => String(n).padStart(2, '0');
// avatars-v2/src/portrait.mjs hashes numeric user IDs too. The small cuts have heavier features.
export const paperFace = (id: number, theme: 'light' | 'dark', size: number) => {
  const edition = padded(hashId(id) % 24);
  const cut = size <= 28 ? 28 : size <= 40 ? 40 : 80;
  return `avatars-v2/${edition}/${theme}-${cut}.webp`;
};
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

export type PaperGroup = { id: number; name: string; artKey?: string | null };

/** Older servers and rows waiting for the background migration have no stored picture yet. */
export const groupArt = ({ id, name, artKey }: PaperGroup) =>
  artKey && isArtKey(artKey) ? artKey : keywordArt(name) ?? defaultArt(id);
