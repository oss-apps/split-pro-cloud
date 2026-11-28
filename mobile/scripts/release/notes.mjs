// Release notes and version helpers shared by the mobile release workflows. No dependencies, no I/O.

/** Google Play's limit for "What's new" text, per language. App Store allows 4000. */
export const MAX_NOTES_LENGTH = 500;

export const TAG_PREFIX = 'mobile-v';

const BOOKKEEPING_RE = /<!--\s*mobile-release:([\s\S]*?)-->/;
const NONE_RE = /^(none|n\/?a|no|nothing|-+|—)\.?$/i;

/** Removes HTML comments, including an unclosed one at the end. */
export const stripHtmlComments = (text) =>
  (text ?? '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!--[\s\S]*$/, '');

/** Turns a markdown-ish line into a plain sentence a phone user can read. */
const cleanLine = (line) =>
  line
    .trim()
    .replace(/^([-*+•]|\d+[.)])\s+/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The user-facing lines from a PR body's "## What's new" section. Empty when the section is
 * missing, empty, or says "none".
 */
export const extractWhatsNew = (prBody) => {
  const lines = stripHtmlComments(prBody).replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((line) => /^#{1,6}\s*what['’]?s\s+new\s*:?\s*$/i.test(line.trim()));
  if (-1 === start) {
    return [];
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line.trim()));
  return (-1 === end ? rest : rest.slice(0, end))
    .map(cleanLine)
    .filter((line) => '' !== line && !NONE_RE.test(line));
};

const normalize = (line) =>
  cleanLine(line)
    .toLowerCase()
    .replace(/[.!]+$/, '');

/** Splits a draft body into the store text and the PR numbers already collected. */
export const parseDraft = (body) => {
  const text = (body ?? '').replace(/\r\n?/g, '\n');
  const match = BOOKKEEPING_RE.exec(text);
  const prs = match ? [...match[1].matchAll(/#(\d+)/g)].map((m) => Number(m[1])) : [];
  return { notes: stripHtmlComments(text).trim(), prs };
};

export const renderDraft = ({ notes, prs }) => {
  const list = [...new Set(prs)].sort((a, b) => a - b);
  const comment = `<!-- mobile-release: included PRs ${list.map((n) => `#${n}`).join(', ')} -->`;
  return `${notes.trim()}\n\n${comment}\n`;
};

/**
 * Adds a PR's lines to a draft body. Keeps any wording the owner already edited, skips lines that
 * are already there, and records the PR so a re-run doesn't add it twice.
 */
export const addToDraft = (body, prNumber, lines) => {
  const draft = parseDraft(body);
  if (draft.prs.includes(prNumber)) {
    return { body: renderDraft(draft), added: [] };
  }
  const existing = new Set(draft.notes.split('\n').map(normalize).filter(Boolean));
  const added = lines.filter((line) => {
    const key = normalize(line);
    if (existing.has(key)) {
      return false;
    }
    existing.add(key);
    return true;
  });
  const notes = [draft.notes, ...added.map((line) => `- ${line}`)].filter(Boolean).join('\n');
  return { body: renderDraft({ notes, prs: [...draft.prs, prNumber] }), added };
};

/** The text to send to the stores: the release body without comments, trimmed. */
export const storeNotes = (body) =>
  stripHtmlComments((body ?? '').replace(/\r\n?/g, '\n'))
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Throws a message meant for the release owner when the notes can't go to the stores. */
export const validateNotes = (notes) => {
  if ('' === notes) {
    throw new Error(
      'The release notes are empty. Write what changed for app users in the GitHub release description, then re-run.',
    );
  }
  const length = [...notes].length;
  if (length > MAX_NOTES_LENGTH) {
    throw new Error(
      `The release notes are ${length} characters; Google Play allows ${MAX_NOTES_LENGTH}. ` +
        `Shorten the GitHub release description by ${length - MAX_NOTES_LENGTH} characters, then re-run.`,
    );
  }
  return notes;
};

const parseSemver = (version) => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  return match ? match.slice(1).map(Number) : null;
};

const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** "mobile-v1.2.3" -> "1.2.3"; throws on anything else. */
export const versionFromTag = (tag) => {
  const version = (tag ?? '').startsWith(TAG_PREFIX) ? tag.slice(TAG_PREFIX.length) : '';
  if (!parseSemver(version)) {
    throw new Error(`"${tag}" is not a mobile release tag. Use ${TAG_PREFIX}<major>.<minor>.<patch>.`);
  }
  return version;
};

/** The next app version: the latest published mobile-v* patch + 1, or 1.0.1 when there is none. */
export const nextVersion = (tags) => {
  const latest = tags
    .filter((tag) => tag.startsWith(TAG_PREFIX))
    .map((tag) => parseSemver(tag.slice(TAG_PREFIX.length)))
    .filter(Boolean)
    .sort(compare)
    .at(-1);
  return latest ? `${latest[0]}.${latest[1]}.${latest[2] + 1}` : '1.0.1';
};
