// Keeps one draft GitHub release ("SplitPro <next>") holding the store notes for the next app
// release. Run from actions/github-script; see .github/workflows/mobile-release-draft.yml.
//
// Each run reconciles: it lists every PR merged into main since the last published app release
// that is labelled `mobile` or changes the app under mobile/, and adds any the draft doesn't list
// yet (in merge order), keeping the draft's existing wording. So a skipped or replaced run loses
// nothing; the next one catches up.
//
// GitHub reports a draft's tag as `untagged-<hash>` once an update leaves out tag_name, because
// the tag doesn't exist until the release is published. So the intended tag is also kept in the
// draft's bookkeeping comment, every update sends it again, and drafts are recognised by that
// comment or by their "SplitPro <version>" name too.
import {
  addToDraft,
  extractWhatsNew,
  hasMarker,
  mergeDraftBodies,
  nextVersion,
  parseDraft,
  TAG_PREFIX,
  withTag,
} from './notes.mjs';

const LABEL = 'mobile';
const BASE = 'main';
const NAME_RE = /^SplitPro (\d+\.\d+\.\d+)$/;
const TAG_RE = /^mobile-v\d+\.\d+\.\d+$/;

/**
 * Where collection starts before the first mobile-v* release: the day 1.0.0 went live (UTC).
 * No mobile PR merged between this and the 1.0.0 build.
 */
export const RECONCILE_START = '2026-11-28T00:00:00Z';

const hasLabel = (pr) => pr.labels.some((label) => LABEL === label.name);

/**
 * Whether a changed file is part of the app. The release scripts and the docs directly under
 * mobile/ (README, RELEASING, AGENTS) don't ship to phones.
 */
export const isAppFile = (path) =>
  path.startsWith('mobile/') &&
  !path.startsWith('mobile/scripts/release/') &&
  !/^mobile\/[^/]+\.md$/.test(path);

/**
 * A draft app release: a draft with a mobile-v* tag, or a draft whose tag GitHub reports as
 * untagged-*, named "SplitPro X.Y.Z", whose body ends with our exact bookkeeping comment.
 */
export const isAppDraft = (release) =>
  true === release.draft &&
  ((release.tag_name ?? '').startsWith(TAG_PREFIX) ||
    ((release.tag_name ?? '').startsWith('untagged-') &&
      NAME_RE.test(release.name ?? '') &&
      hasMarker(release.body)));

/**
 * The tag a draft is meant for: its real tag if GitHub still has one (the owner may have changed
 * it), else the one in its bookkeeping comment, else the one in its name. Never untagged-*.
 */
export const intendedTag = (release) => {
  if (TAG_RE.test(release.tag_name)) {
    return release.tag_name;
  }
  const fromBody = parseDraft(release.body).tag;
  if (fromBody) {
    return fromBody;
  }
  const fromName = NAME_RE.exec(release.name ?? '')?.[1];
  return fromName ? `${TAG_PREFIX}${fromName}` : null;
};

/** Closed PRs into main, newest update first, down to the first page reaching `since`. */
const closedPrsSince = (github, repo, since) =>
  github.paginate(
    github.rest.pulls.list,
    { ...repo, state: 'closed', base: BASE, sort: 'updated', direction: 'desc', per_page: 100 },
    (response, done) => {
      // Sorted by last update, and a PR is updated when merged, so older pages can't matter.
      if (response.data.some((pr) => pr.updated_at < since)) {
        done();
      }
      return response.data;
    },
  );

/**
 * Splits closed PRs into the ones to add (merged after `since`, not in `known`, and labelled
 * `mobile` or changing app files under mobile/), oldest first, and the skipped ones with a
 * reason each. `filesFor(number)` lists a PR's changed paths; it's only called for merged,
 * unlabelled PRs that are otherwise candidates.
 */
export const classifyPrs = async (prs, since, known, filesFor) => {
  const results = await Promise.all(
    prs.map(async (pr) => {
      if (!pr.merged_at) {
        return { pr, reason: 'not merged' };
      }
      if (pr.merged_at <= since) {
        return { pr, reason: `merged before ${since}` };
      }
      if (known.has(pr.number)) {
        return { pr, reason: 'already in the draft' };
      }
      if (hasLabel(pr)) {
        return { pr, via: 'label' };
      }
      const files = await filesFor(pr.number);
      return files.some(isAppFile)
        ? { pr, via: 'files' }
        : { pr, reason: `no "${LABEL}" label and no app changes under mobile/` };
    }),
  );
  return {
    add: results
      .filter(({ via }) => via)
      .map(({ pr, via }) => ({ ...pr, via }))
      .sort((a, b) => a.merged_at.localeCompare(b.merged_at) || a.number - b.number),
    skipped: results
      .filter(({ reason }) => reason)
      .map(({ pr, reason }) => ({ number: pr.number, reason }))
      .sort((a, b) => a.number - b.number),
  };
};

/**
 * Adds every PR to the body that it doesn't list yet. Returns the new body and the lines added
 * per PR.
 */
export const reconcileDraft = (body, prs) =>
  prs.reduce(
    (acc, pr) => {
      const result = addToDraft(acc.body, pr.number, extractWhatsNew(pr.body));
      return {
        body: result.body,
        added: [...acc.added, ...result.added.map((line) => ({ pr: pr.number, line }))],
      };
    },
    { body, added: [] },
  );

const prList = (numbers) => numbers.map((n) => `#${n}`).join(', ') || 'none';

export const collect = async ({ github, context, core, rebuild = false }) => {
  const repo = { owner: context.repo.owner, repo: context.repo.repo };
  const all = await github.paginate(github.rest.repos.listReleases, { ...repo, per_page: 100 });
  const published = all.filter((r) => !r.draft && r.tag_name.startsWith(TAG_PREFIX));
  // Newest first, so duplicates fold into the most recent draft.
  const drafts = all
    .filter(isAppDraft)
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || b.id - a.id);
  const draft = drafts[0] ?? null;
  const duplicates = drafts.slice(1);
  const since =
    published
      .map((release) => release.published_at)
      .filter(Boolean)
      .sort()
      .at(-1) ?? RECONCILE_START;
  const tag =
    (draft && intendedTag(draft)) ??
    duplicates.map(intendedTag).find(Boolean) ??
    `${TAG_PREFIX}${nextVersion(published.map((r) => r.tag_name))}`;

  let before = rebuild || !draft ? '' : draft.body ?? '';
  if (!rebuild) {
    before = duplicates.reduce((body, dup) => mergeDraftBodies(body, dup.body), before);
  }
  const known = new Set(parseDraft(before).prs);
  const prs = await closedPrsSince(github, repo, since);
  const filesFor = async (number) =>
    (
      await github.paginate(github.rest.pulls.listFiles, {
        ...repo,
        pull_number: number,
        per_page: 100,
      })
    ).map((file) => file.filename);
  const { add: missing, skipped } = await classifyPrs(prs, since, known, filesFor);

  core.info(
    `Collecting app PRs merged after ${since} ` +
      `(${published.length ? 'the last mobile-v* release' : 'no mobile-v* release yet; fallback start'}).`,
  );
  core.info(
    draft
      ? `Draft: release ${draft.id}, GitHub tag ${draft.tag_name}, intended tag ${tag}, lists ${prList([...known])}.`
      : `Draft: none yet; would be ${tag}.`,
  );
  if (duplicates.length) {
    core.info(
      `Found ${duplicates.length} duplicate draft(s): release ${duplicates.map((d) => d.id).join(', ')}; ` +
        `folding them into release ${draft.id}.`,
    );
  }
  core.info(`Considered ${prs.length} closed PR(s).`);
  missing.forEach((pr) =>
    core.info(
      'files' === pr.via
        ? `Added #${pr.number}: touches mobile/ but had no "${LABEL}" label.`
        : `Added #${pr.number}: labelled "${LABEL}".`,
    ),
  );
  // One line per reason, so old PRs before the cutoff don't flood the log.
  Object.entries(Object.groupBy(skipped, ({ reason }) => reason)).forEach(([reason, list]) =>
    core.info(`Skipped ${prList(list.map(({ number }) => number))}: ${reason}.`),
  );

  const { body: reconciled, added } = reconcileDraft(before, missing);
  const body = withTag(reconciled, tag);

  if (!draft && 0 === missing.length) {
    core.info('No app PRs since the last release; no draft needed.');
    return;
  }
  const unchanged =
    draft &&
    0 === duplicates.length &&
    body === draft.body &&
    tag === draft.tag_name &&
    BASE === draft.target_commitish;
  if (unchanged) {
    core.info('The draft is up to date; nothing to change.');
    return;
  }

  let release;
  if (draft) {
    // Always send tag_name; leaving it out turns the draft's tag into untagged-*.
    ({ data: release } = await github.rest.repos.updateRelease({
      ...repo,
      release_id: draft.id,
      tag_name: tag,
      target_commitish: BASE,
      body,
    }));
    core.info(`Updated draft release ${draft.id} (${tag}).`);
  } else {
    ({ data: release } = await github.rest.repos.createRelease({
      ...repo,
      tag_name: tag,
      target_commitish: BASE,
      name: `SplitPro ${tag.slice(TAG_PREFIX.length)}`,
      body,
      draft: true,
    }));
    core.info(`Created draft release ${release.id} (${tag}).`);
  }
  // Only after the surviving draft holds everything they had, and only if each one is still an
  // unpublished app draft when looked up again. Published releases are never deleted.
  for (const dup of duplicates) {
    const { data: current } = await github.rest.repos.getRelease({ ...repo, release_id: dup.id });
    if (!isAppDraft(current)) {
      core.info(`Kept release ${dup.id}: it is no longer an unpublished app draft.`);
      continue;
    }
    await github.rest.repos.deleteRelease({ ...repo, release_id: dup.id });
    core.info(`Deleted duplicate draft release ${dup.id}.`);
  }

  const notes = parseDraft(body).notes;
  await core.summary
    .addHeading(`Draft app release: ${release.name}`)
    .addRaw(
      `<p>Added ${prList(missing.map((pr) => pr.number))} with ${added.length} new line(s).</p>`,
      true,
    )
    .addRaw(`<p>Notes are ${[...notes].length}/500 characters.</p>`, true)
    .addCodeBlock(notes || '(empty)', 'text')
    .addRaw(
      `<p>Edit the wording in the <a href="${release.html_url}">draft release</a> if needed. ` +
        'Publish it when you want to ship the apps.</p>',
      true,
    )
    .write();
};

