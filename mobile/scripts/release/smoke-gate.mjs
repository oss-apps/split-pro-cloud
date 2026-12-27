// The release gate: nothing is published unless the latest smoke test run (mobile/scripts/smoke)
// passed on Android and on iOS for the exact commit being published, within the last few hours.
//
// Every run on a clean checkout records its result (success or failure) per platform in two
// places:
// - a marker file in the repo's git directory (shared by its worktrees, never committed):
//   <git common dir>/splitpro-smoke/<commit>.json;
// - a GitHub commit status, `mobile-smoke/android` or `mobile-smoke/ios`, on that commit. CI posts
//   the Android one (pull requests and Mobile release); a run on a Mac posts both.
// The gate takes the newest result per platform from either place, so a newer failure beats an
// older pass, and a fresh local pass counts as much as one from CI (for when CI's emulator
// misbehaves). Each marker record has a digest over the commit, platform, result and time, so a
// marker copied or edited for another commit doesn't count by accident (a guard against
// mistakes, not a signature). No dependencies.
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

/** Digest of what a marker record says; changing the commit, platform, result or time breaks it. */
export const recordDigest = ({ commit, platform, state, at }) =>
  createHash('sha256').update(`splitpro-smoke:${commit}:${platform}:${state}:${at}`).digest('hex');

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

/** Records a run's result (`success` or `failure`) for `commit` on `platform` in the marker. */
export const writeMarker = (commit, platform, state, details, { cwd, now = new Date() } = {}) => {
  const file = markerPath(commit, cwd);
  const marker = readMarker(commit, { cwd }) ?? { commit, platforms: {} };
  const at = now.toISOString();
  marker.platforms[platform] = {
    ...details,
    state,
    at,
    digest: recordDigest({ commit, platform, state, at }),
  };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(marker, null, 2)}\n`);
  return file;
};

/** The marker's records whose digest checks out, as { platform: { state, at, source } }. */
export const recordsFromMarker = (commit, marker) =>
  Object.fromEntries(
    Object.entries(marker?.platforms ?? {}).flatMap(([platform, record]) =>
      record?.digest === recordDigest({ commit, platform, ...record })
        ? [[platform, { state: record.state, at: record.at, source: 'this machine' }]]
        : [],
    ),
  );

/**
 * The newest `mobile-smoke/*` result per platform from GitHub commit statuses (`gh api
 * .../commits/<sha>/statuses`, newest first), as { platform: { state, at, source } }.
 */
export const recordsFromStatuses = (statuses) =>
  Object.fromEntries(
    SMOKE_PLATFORMS.flatMap((platform) => {
      const latest = (Array.isArray(statuses) ? statuses : [])
        .filter((s) => STATUS_CONTEXT(platform) === s?.context)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
      return latest
        ? [[platform, { state: latest.state, at: latest.created_at, source: 'GitHub' }]]
        : [];
    }),
  );

/** Per platform, the newer of two sets of records. */
export const newestRecords = (...sets) =>
  Object.fromEntries(
    SMOKE_PLATFORMS.flatMap((platform) => {
      const newest = sets
        .map((records) => records?.[platform])
        .filter((record) => record?.at)
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
      return newest ? [[platform, newest]] : [];
    }),
  );

/**
 * Whether the latest run on each platform passed for `commit` within `maxAge` hours. `records`
 * maps platform to its newest { state, at }. Returns { ok, problems: string[] }. Throws unless
 * `platforms` names at least one platform and only known ones, so a typo can't check nothing.
 */
export const checkSmoke = ({
  commit,
  records = {},
  now = new Date(),
  maxAge = DEFAULT_MAX_AGE_HOURS,
  platforms = SMOKE_PLATFORMS,
}) => {
  if (!platforms.length || !platforms.every((p) => SMOKE_PLATFORMS.includes(p))) {
    throw new Error(
      `The smoke test's platforms are ${SMOKE_PLATFORMS.join(' and ')}, not "${platforms.join(',')}".`,
    );
  }
  const problems = platforms.flatMap((platform) => {
    const name = NAMES[platform];
    const record = records[platform];
    if (!record?.at) {
      return [`${name}: no smoke test result for ${commit.slice(0, 12)}.`];
    }
    const age = (now.getTime() - Date.parse(record.at)) / 3_600_000;
    if (!Number.isFinite(age) || age < -0.1) {
      return [`${name}: the smoke test result has a bad time (${record.at}).`];
    }
    if ('success' !== record.state) {
      return [
        `${name}: the latest smoke test run (${record.source ?? 'recorded'}, ${age.toFixed(1)} hours ago) didn't pass.`,
      ];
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

export const howToRun = (commit) =>
  [
    `Run the smoke test on this commit (${commit.slice(0, 12)}) on a Mac with the Android SDK, Xcode and Docker:`,
    `  git checkout ${commit} && ${RUN_COMMAND}`,
    '(add --platform android or --platform ios for one). It builds release apps locally, runs every',
    'main flow on an emulator and a simulator against a seeded local server (about 30 minutes the',
    'first time, 18 after) and records the result. See mobile/RELEASING.md, "Smoke test".',
  ].join('\n');
