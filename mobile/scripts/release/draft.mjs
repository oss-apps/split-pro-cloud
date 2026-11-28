// Keeps one draft GitHub release ("SplitPro <next>") holding the store notes for the next app
// release. Run from actions/github-script; see .github/workflows/mobile-release-draft.yml.
//
// Each run reconciles: it lists every PR labelled `mobile` merged into main since the last
// published app release and adds any the draft doesn't list yet (in merge order), keeping the
// draft's existing wording. So a skipped or replaced run loses nothing; the next one catches up.
import { addToDraft, extractWhatsNew, nextVersion, parseDraft, TAG_PREFIX } from './notes.mjs';

const LABEL = 'mobile';
const BASE = 'main';

/**
 * Where collection starts before the first mobile-v* release: the day 1.0.0 went live (UTC).
 * No mobile PR merged between this and the 1.0.0 build.
 */
export const RECONCILE_START = '2026-11-28T00:00:00Z';

const hasLabel = (pr) => pr.labels.some((label) => LABEL === label.name);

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

const skipReason = (pr, since, known) => {
  if (!pr.merged_at) {
    return 'not merged';
  }
  if (!hasLabel(pr)) {
    return `no "${LABEL}" label`;
  }
  if (pr.merged_at <= since) {
    return `merged ${pr.merged_at}, before ${since}`;
  }
  if (known.has(pr.number)) {
    return 'already in the draft';
  }
  return null;
};

/**
 * Splits closed PRs into the ones to add (merged mobile PRs after `since` that aren't in
 * `known`, oldest first) and the skipped ones with a reason each.
 */
export const classifyPrs = (prs, since, known) => {
  const reasons = prs.map((pr) => ({ pr, reason: skipReason(pr, since, known) }));
  return {
    add: reasons
      .filter(({ reason }) => null === reason)
      .map(({ pr }) => pr)
      .sort((a, b) => a.merged_at.localeCompare(b.merged_at) || a.number - b.number),
    skipped: reasons
      .filter(({ reason }) => null !== reason)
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
      return { body: result.body, added: [...acc.added, ...result.added.map((line) => ({ pr: pr.number, line }))] };
    },
    { body, added: [] },
  );

export const collect = async ({ github, context, core, rebuild = false }) => {
  const repo = { owner: context.repo.owner, repo: context.repo.repo };
  const releases = (await github.paginate(github.rest.repos.listReleases, { ...repo, per_page: 100 }))
    .filter((release) => release.tag_name.startsWith(TAG_PREFIX));
  const draft = releases.find((release) => release.draft) ?? null;
  const published = releases.filter((release) => !release.draft);
  const since =
    published
      .map((release) => release.published_at)
      .filter(Boolean)
      .sort()
      .at(-1) ?? RECONCILE_START;

  const before = rebuild || !draft ? '' : draft.body ?? '';
  const known = new Set(parseDraft(before).prs);
  const prs = await closedPrsSince(github, repo, since);
  const { add: missing, skipped } = classifyPrs(prs, since, known);

  core.info(
    `Collecting mobile PRs merged after ${since} ` +
      `(${published.length ? 'the last mobile-v* release' : 'no mobile-v* release yet; fallback start'}).`,
  );
  core.info(`Draft: ${draft ? `${draft.tag_name}, lists ${[...known].map((n) => `#${n}`).join(', ') || 'no PRs'}` : 'none yet'}.`);
  core.info(`Considered ${prs.length} closed PR(s).`);
  core.info(`To add: ${missing.map((pr) => `#${pr.number}`).join(', ') || 'none'}.`);
  skipped.forEach(({ number, reason }) => core.info(`Skipped #${number}: ${reason}.`));

  if (0 === missing.length && !(rebuild && draft)) {
    core.info('The draft is up to date; nothing to change.');
    return;
  }

  const { body, added } = reconcileDraft(before, missing);

  let release;
  if (draft) {
    ({ data: release } = await github.rest.repos.updateRelease({ ...repo, release_id: draft.id, body }));
  } else {
    const version = nextVersion(published.map((r) => r.tag_name));
    ({ data: release } = await github.rest.repos.createRelease({
      ...repo,
      tag_name: `${TAG_PREFIX}${version}`,
      target_commitish: BASE,
      name: `SplitPro ${version}`,
      body,
      draft: true,
    }));
  }

  const notes = parseDraft(body).notes;
  await core.summary
    .addHeading(`Draft app release: ${release.name}`)
    .addRaw(
      `<p>Added ${missing.map((pr) => `#${pr.number}`).join(', ') || 'no PRs'}` +
        ` with ${added.length} new line(s).</p>`,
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
