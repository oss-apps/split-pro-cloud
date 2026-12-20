// The release gate: nothing is published unless the smoke test (mobile/scripts/smoke) passed on
// Android and iOS for the exact commit being published, within the last few hours.
//
// A passing run leaves a record per platform in two places:
// - a marker file in the repo's git directory (shared by its worktrees, never committed):
//   <git common dir>/splitpro-smoke/<commit>.json, which `ota.mjs publish` reads locally;
// - a GitHub commit status, `mobile-smoke/android` or `mobile-smoke/ios`, on that commit, which
//   the release workflow and pull requests read. CI posts the Android one; the iOS one comes from
//   the run on a Mac (see RELEASING.md).
// Each marker record holds when it passed and a digest over the commit, platform and time, so a
// marker copied or edited for another commit or time doesn't pass by accident (it's a guard
// against mistakes, not a signature). No dependencies.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SMOKE_PLATFORMS = ['android', 'ios'];
export const STATUS_CONTEXT = (platform) => `mobile-smoke/${platform}`;
/** How long a pass counts, unless SMOKE_MAX_AGE_HOURS says otherwise. */
export const DEFAULT_MAX_AGE_HOURS = 6;
export const RUN_COMMAND = 'node mobile/scripts/smoke/smoke.mjs';

const NAMES = { android: 'Android', ios: 'iOS' };

export const maxAgeHours = (env = process.env) => {
  const hours = Number(env.SMOKE_MAX_AGE_HOURS);
  return Number.isFinite(hours) && 0 < hours ? hours : DEFAULT_MAX_AGE_HOURS;
};

/** Digest of what a record vouches for; changing the commit, platform or time breaks it. */
export const recordDigest = ({ commit, platform, passedAt }) =>
  createHash('sha256').update(`splitpro-smoke:${commit}:${platform}:${passedAt}`).digest('hex');

export const gitCommonDir = (cwd = process.cwd()) =>
  path.resolve(
    cwd,
    execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim(),
  );

/** "owner/repo" of the `origin` remote, for gh; GITHUB_REPOSITORY in Actions. */
export const originRepo = (cwd = process.cwd(), env = process.env) => {
  if (env.GITHUB_REPOSITORY) return env.GITHUB_REPOSITORY;
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], {
    cwd,
    encoding: 'utf8',
  }).trim();
  const match = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!match) throw new Error(`The origin remote isn't a GitHub repo: ${url}`);
  return match[1];
};

export const markerPath = (commit, cwd) =>
  path.join(gitCommonDir(cwd), 'splitpro-smoke', `${commit}.json`);

export const readMarker = (commit, { cwd, readFile = readFileSync } = {}) => {
  try {
    return JSON.parse(readFile(markerPath(commit, cwd), 'utf8'));
  } catch {
    return null;
  }
};

/** Records a passing platform for `commit` in the marker file, keeping the other platform's. */
export const writeMarker = (commit, platform, details, { cwd, now = new Date() } = {}) => {
  const file = markerPath(commit, cwd);
  const marker = readMarker(commit, { cwd }) ?? { commit, platforms: {} };
  const passedAt = now.toISOString();
  marker.platforms[platform] = {
    ...details,
    passedAt,
    digest: recordDigest({ commit, platform, passedAt }),
  };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(marker, null, 2)}\n`);
  return file;
};

/**
 * Whether each platform passed for `commit` within `maxAgeHours`. `records` maps platform to
 * { passedAt, digest? } (a marker entry or a commit status); `requireDigest` for marker files.
 * Returns { ok, problems: string[] }.
 */
export const checkSmoke = ({
  commit,
  records = {},
  now = new Date(),
  maxAge = DEFAULT_MAX_AGE_HOURS,
  requireDigest = false,
  platforms = SMOKE_PLATFORMS,
}) => {
  const problems = platforms.flatMap((platform) => {
    const name = NAMES[platform];
    const record = records[platform];
    if (!record?.passedAt) {
      return [`${name}: no passing smoke test for ${commit.slice(0, 12)}.`];
    }
    if (requireDigest && record.digest !== recordDigest({ commit, platform, ...record })) {
      return [`${name}: the smoke test record for ${commit.slice(0, 12)} doesn't check out.`];
    }
    const age = (now.getTime() - Date.parse(record.passedAt)) / 3_600_000;
    if (!Number.isFinite(age) || age < -0.1) {
      return [`${name}: the smoke test record has a bad time (${record.passedAt}).`];
    }
    if (age > maxAge) {
      return [
        `${name}: the smoke test passed ${age.toFixed(1)} hours ago; it has to be within ${maxAge}.`,
      ];
    }
    return [];
  });
  return { ok: 0 === problems.length, problems };
};

/** Records from GitHub commit statuses (`gh api .../commits/<sha>/statuses`, newest first). */
export const recordsFromStatuses = (statuses) =>
  Object.fromEntries(
    SMOKE_PLATFORMS.flatMap((platform) => {
      const latest = (Array.isArray(statuses) ? statuses : []).find(
        (s) => STATUS_CONTEXT(platform) === s?.context,
      );
      return latest && 'success' === latest.state
        ? [[platform, { passedAt: latest.created_at ?? latest.updated_at }]]
        : [];
    }),
  );

export const howToRun = (commit) =>
  [
    `Run the smoke test on this commit (${commit.slice(0, 12)}) on a Mac with the Android SDK, Xcode and Docker:`,
    `  git checkout ${commit} && ${RUN_COMMAND}`,
    'It builds release apps locally, runs every main flow on an Android emulator and an iOS simulator',
    'against a seeded local server (about 30 minutes the first time, 18 after), and records the pass. See',
    'mobile/RELEASING.md, "Smoke test".',
  ].join('\n');
