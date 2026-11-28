// Keeps one draft GitHub release ("SplitPro <next>") holding the store notes for the next app
// release. Run from actions/github-script; see .github/workflows/mobile-release-draft.yml.
import { addToDraft, nextVersion, parseDraft, TAG_PREFIX, extractWhatsNew } from './notes.mjs';

const LABEL = 'mobile';
const BASE = 'main';

const hasLabel = (pr) => pr.labels.some((label) => LABEL === label.name);

/** Merged mobile PRs into main after `since` (ISO date, or null for all), oldest first. */
const mergedMobilePrsSince = async (github, repo, since) => {
  const prs = await github.paginate(
    github.rest.pulls.list,
    { ...repo, state: 'closed', base: BASE, sort: 'updated', direction: 'desc', per_page: 100 },
    (response, done) => {
      if (since && response.data.some((pr) => pr.updated_at < since)) {
        done();
      }
      return response.data;
    },
  );
  return prs
    .filter((pr) => pr.merged_at && (!since || pr.merged_at > since) && hasLabel(pr))
    .sort((a, b) => a.merged_at.localeCompare(b.merged_at));
};

/** The PR whose merge produced `sha`, if any. */
const prForCommit = async (github, repo, sha) => {
  const { data } = await github.rest.repos.listPullRequestsAssociatedWithCommit({
    ...repo,
    commit_sha: sha,
  });
  return data.find((pr) => pr.merged_at && BASE === pr.base.ref) ?? null;
};

export const collect = async ({ github, context, core, rebuild = false }) => {
  const repo = { owner: context.repo.owner, repo: context.repo.repo };
  const releases = (await github.paginate(github.rest.repos.listReleases, { ...repo, per_page: 100 }))
    .filter((release) => release.tag_name.startsWith(TAG_PREFIX));
  const draft = releases.find((release) => release.draft) ?? null;
  const published = releases.filter((release) => !release.draft);

  let prs;
  if (rebuild) {
    const since = published
      .map((release) => release.published_at)
      .filter(Boolean)
      .sort()
      .at(-1);
    prs = await mergedMobilePrsSince(github, repo, since ?? null);
  } else {
    const pr = await prForCommit(github, repo, context.sha);
    if (!pr || !hasLabel(pr)) {
      core.info(pr ? `PR #${pr.number} has no "${LABEL}" label; nothing to do.` : 'No merged PR for this commit.');
      return;
    }
    prs = [pr];
  }

  if (0 === prs.length && !draft) {
    core.info('No mobile PRs since the last app release; no draft needed.');
    return;
  }

  let body = rebuild || !draft ? '' : draft.body ?? '';
  const lines = [];
  prs.forEach((pr) => {
    const result = addToDraft(body, pr.number, extractWhatsNew(pr.body));
    body = result.body;
    lines.push(...result.added.map((line) => `#${pr.number}: ${line}`));
    if (0 === result.added.length) {
      core.info(`PR #${pr.number}: no new user-facing lines.`);
    }
  });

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
      lines.length
        ? `Added ${lines.length} line(s) from ${prs.map((pr) => `#${pr.number}`).join(', ')}.`
        : 'Nothing new to add to the notes.',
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
