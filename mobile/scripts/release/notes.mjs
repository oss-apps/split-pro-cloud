// Release notes and version helpers shared by the mobile release workflows. No dependencies, no I/O.

/** Google Play's limit for "What's new" text, per language. App Store allows 4000. */
export const MAX_NOTES_LENGTH = 500;

export const TAG_PREFIX = 'mobile-v';

/**
 * The bookkeeping comment, exactly as renderDraft writes it, and only at the very end of the body.
 * Anything marker-like elsewhere (e.g. text pasted by the owner) is ignored.
 */
const MARKER_RE =
  /<!-- mobile-release: (?:tag=(mobile-v\d+\.\d+\.\d+); )?included PRs ?((?:#\d+(?:, )?)*) -->\s*$/;

/** Text that could open or close an HTML comment, or the marker. */
const COMMENT_SYNTAX_RE = /<!--|-->|--!>|<!-|mobile-release:/i;
/**
 * "No note" in any form: none, n/a, no, nothing or a dash, alone or followed by a remark in
 * parentheses or after a separator ("none (flagged off)", "N/A - internal only", "None: tests").
 * A sentence that merely starts with the word ("None of the screens freeze anymore", "No-fee
 * settle ups") is a note.
 */
const NONE_RE = /^(none|n\/?a|no|nothing|-+|—)(?![-–]\w)\.?\s*(?:\(.*\)|[:;,–—-].*)?\s*\.?$/i;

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
 * missing, empty, or says "none". Lines that could form an HTML comment or the bookkeeping marker
 * (even after link cleanup, e.g. `<[!--](u) ...`) are dropped, so PR text can't hijack the draft.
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
    .filter((line) => !COMMENT_SYNTAX_RE.test(line))
    .map((line) => stripHtmlComments(line).trim())
    .filter((line) => '' !== line && !NONE_RE.test(line));
};

const normalize = (line) =>
  cleanLine(line)
    .toLowerCase()
    .replace(/[.!]+$/, '');

/**
 * Splits a draft body into the store text, the PR numbers already collected and the release tag
 * the draft is meant for. The bookkeeping comment looks like
 * `<!-- mobile-release: tag=mobile-v1.0.1; included PRs #12, #15 -->`.
 */
export const parseDraft = (body) => {
  const text = (body ?? '').replace(/\r\n?/g, '\n');
  const match = MARKER_RE.exec(text);
  const prs = match ? [...match[2].matchAll(/#(\d+)/g)].map((m) => Number(m[1])) : [];
  const tag = match?.[1];
  return { notes: stripHtmlComments(text).trim(), prs, ...(tag ? { tag } : {}) };
};

/** Whether the body ends with our bookkeeping comment, in exactly our format. */
export const hasMarker = (body) => MARKER_RE.test((body ?? '').replace(/\r\n?/g, '\n'));

export const renderDraft = ({ notes, prs, tag }) => {
  const list = [...new Set(prs)].sort((a, b) => a - b);
  const fields = [tag && `tag=${tag}`, `included PRs ${list.map((n) => `#${n}`).join(', ')}`];
  const comment = `<!-- mobile-release: ${fields.filter(Boolean).join('; ')} -->`;
  return `${notes.trim()}\n\n${comment}\n`;
};

/** The same draft body with its bookkeeping comment pointing at `tag`. */
export const withTag = (body, tag) => renderDraft({ ...parseDraft(body), tag });

/**
 * Folds a duplicate draft into `primary`: adds its note lines that `primary` doesn't have yet
 * and the PRs it listed. Keeps `primary`'s tag.
 */
export const mergeDraftBodies = (primary, other) => {
  const into = parseDraft(primary);
  const from = parseDraft(other);
  const existing = new Set(into.notes.split('\n').map(normalize).filter(Boolean));
  const extra = from.notes.split('\n').filter((line) => {
    const key = normalize(line);
    if ('' === key || existing.has(key) || COMMENT_SYNTAX_RE.test(line)) {
      return false;
    }
    existing.add(key);
    return true;
  });
  return renderDraft({
    ...into,
    notes: [into.notes, ...extra].filter(Boolean).join('\n'),
    prs: [...into.prs, ...from.prs],
  });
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
  return { body: renderDraft({ ...draft, notes, prs: [...draft.prs, prNumber] }), added };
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
