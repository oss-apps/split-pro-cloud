import fs from 'fs';
import path from 'path';
import { Marked, type Tokens } from 'marked';
import { normalizeDate, parseFrontmatter } from './blog';
import { type ChangelogItem, type ChangelogPlatform, type ChangelogTag } from './whatsNew';

/**
 * Server-only: reads the changelog from src/content/changelog, one Markdown file per entry. The
 * page, its RSS feed and /api/changelog (for the app and the web's "What's new") all read it.
 */

const CHANGELOG_DIR = path.join(process.cwd(), 'src/content/changelog');
const TAGS: readonly ChangelogTag[] = ['New', 'Improved', 'Fixed'];
const PLATFORMS: readonly ChangelogPlatform[] = ['web', 'ios', 'android'];

export interface ChangelogEntry extends ChangelogItem {
  html: string;
}

/** `[a, b]` or `a` */
const parseList = (value: string | undefined) =>
  (value ?? '')
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((item) => item.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);

const isExternal = (href: string) =>
  /^https?:\/\//.test(href) && !href.startsWith('https://splitpro.app');

const marked = new Marked({
  gfm: true,
  renderer: {
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      const target = isExternal(href) ? ' target="_blank" rel="noreferrer"' : '';
      return `<a href="${href}"${target}>${text}</a>`;
    },
    // A paragraph of nothing but links is the entry's row of links
    paragraph({ tokens }) {
      const onlyLinks = tokens.every(
        (token) => 'link' === token.type || ('text' === token.type && !token.raw.trim()),
      );
      return `<p${onlyLinks ? ' class="links"' : ''}>${this.parser.parseInline(tokens)}</p>\n`;
    },
  },
});

const toEntry = (file: string): ChangelogEntry => {
  const slug = file.replace(/\.md$/, '');
  const { data, body } = parseFrontmatter(fs.readFileSync(path.join(CHANGELOG_DIR, file), 'utf8'));
  const tag = TAGS.find((value) => value === data.tag);
  const platforms = parseList(data.platforms);
  const unknown = platforms.filter((value) => !PLATFORMS.includes(value as ChangelogPlatform));
  if (!data.title || !tag || unknown.length) {
    throw new Error(
      `Changelog entry "${slug}" needs a title, a tag (${TAGS.join(', ')}) and platforms from ${PLATFORMS.join(', ')}`,
    );
  }
  const requestedBy = Number.parseInt(data.requestedBy ?? '', 10);
  const list = marked.lexer(body).find((token): token is Tokens.List => 'list' === token.type);

  return {
    slug,
    title: data.title,
    summary: data.summary ?? '',
    date: normalizeDate(data.date, slug),
    tag,
    platforms: platforms as ChangelogPlatform[],
    images: parseList(data.image),
    tryPath: data.tryPath ?? null,
    requestedBy: 0 < requestedBy ? requestedBy : null,
    items: list?.items.map((item) => item.text) ?? [],
    html: marked.parse(body, { async: false }),
  };
};

let cache: ChangelogEntry[] | null = null;

/** Newest first; on the same day, fixes come after the features. */
export const getChangelog = (): ChangelogEntry[] => {
  if (cache) {
    return cache;
  }
  const entries = fs
    .readdirSync(CHANGELOG_DIR)
    .filter((file) => file.endsWith('.md'))
    .map(toEntry)
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        Number('Fixed' === a.tag) - Number('Fixed' === b.tag) ||
        a.title.localeCompare(b.title),
    );
  if ('production' === process.env.NODE_ENV) {
    cache = entries;
  }
  return entries;
};

export const toChangelogItem = ({ html: _html, ...item }: ChangelogEntry): ChangelogItem => item;
