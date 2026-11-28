// Keeps one draft GitHub release ("SplitPro <next>") holding the store notes for the next app
// release. Run from actions/github-script; see .github/workflows/mobile-release-draft.yml.
//
// Each run reconciles: it lists every PR labelled `mobile` merged into main since the last
// published app release and adds any the draft doesn't list yet (in merge order), keeping the
// draft's existing wording. So a skipped or replaced run loses nothing; the next one catches up.
import { addToDraft, extractWhatsNew, nextVersion, parseDraft, TAG_PREFIX } from './notes.mjs';

const LABEL = 'mobile';
const BASE = 'main';

/** Where collection starts before the first mobile-v* release: just after 1.0.0 shipped. */
export const RECONCILE_START = '2026-11-29T00:00:00Z';

const hasLabel = (pr) => pr.labels.some((label) => LABEL === label.name);

/** Merged mobile PRs into main after `since` (ISO date), oldest first. */
const mergedMobilePrsSince = async (github, repo, since) => {
  const prs = await github.paginate(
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
  return prs
    .filter((pr) => pr.merged_at && pr.merged_at > since && hasLabel(pr))
    .sort((a, b) => a.merged_at.localeCompare(b.merged_at) || a.number - b.number);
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

  const prs = await mergedMobilePrsSince(github, repo, since);
  const before = rebuild || !draft ? '' : draft.body ?? '';
  const known = new Set(parseDraft(before).prs);
  const missing = prs.filter((pr) => !known.has(pr.number));

  if (0 === missing.length && !(rebuild && draft)) {
    core.info(`The draft is up to date (${known.size} mobile PR(s) since ${since}).`);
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
