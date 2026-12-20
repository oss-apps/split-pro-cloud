/**
 * The release logic that decides what reaches users' phones: an over-the-air update only when the
 * native code matches the store builds (else a store build, also whenever in doubt), store notes
 * that skip "none", the version taken from the tag, and secrets never logged.
 */
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { describeError, redact } from './api.mjs';
import { extractWhatsNew, versionFromTag } from './notes.mjs';
import { decideFromBuildsFile, decideRelease, latestStoreBuilds } from './ota.mjs';
import { checkSmoke, recordDigest, recordsFromStatuses } from './smoke-gate.mjs';

describe('over-the-air or store build', () => {
  const build = (platform, overrides = {}) => ({
    id: `${platform}-1`,
    status: 'FINISHED',
    distribution: 'STORE',
    buildProfile: 'production',
    platform,
    appVersion: '1.0.2',
    appBuildVersion: '11',
    createdAt: '2026-12-01T10:00:00.000Z',
    runtime: { id: 'r', version: `fp-${platform.toLowerCase()}` },
    updateChannel: { id: 'c', name: 'production' },
    ...overrides,
  });
  const builds = latestStoreBuilds([build('IOS'), build('ANDROID')]);
  const same = { IOS: 'fp-ios', ANDROID: 'fp-android' };

  it('should publish an update only when both fingerprints match the newest production store builds', () => {
    assert.equal(decideRelease({ local: same, builds }).mode, 'update');
    // Either JSON shape of the builds list
    const flat = latestStoreBuilds([
      build('IOS', {
        runtime: undefined,
        updateChannel: undefined,
        runtimeVersion: 'fp-ios',
        channel: 'production',
      }),
      build('ANDROID'),
    ]);
    assert.equal(decideRelease({ local: same, builds: flat }).mode, 'update');

    const builds_ = (list) => decideRelease({ local: same, builds: latestStoreBuilds(list) }).mode;
    for (const [why, mode] of [
      [
        'native code changed',
        decideRelease({ local: { ...same, ANDROID: 'fp-new' }, builds }).mode,
      ],
      ['forced', decideRelease({ force: true, local: same, builds }).mode],
      [
        'missing fingerprint',
        decideRelease({ local: { IOS: 'fp-ios', ANDROID: '' }, builds }).mode,
      ],
      ['no store build', builds_([build('IOS')])],
      [
        'predates expo-updates',
        builds_([build('IOS', { runtime: null, updateChannel: null }), build('ANDROID')]),
      ],
      [
        'another channel',
        builds_([build('IOS', { updateChannel: { name: 'preview' } }), build('ANDROID')]),
      ],
      [
        'the newest finished production build changed',
        builds_([
          build('IOS', { id: 'old', createdAt: '2026-11-01T00:00:00Z' }),
          build('IOS', {
            id: 'new',
            createdAt: '2026-12-02T00:00:00Z',
            runtime: { version: 'fp-new' },
          }),
          build('IOS', { id: 'errored', status: 'ERRORED', createdAt: '2026-12-03T00:00:00Z' }),
          build('IOS', {
            id: 'internal',
            distribution: 'INTERNAL',
            createdAt: '2026-12-03T00:00:00Z',
          }),
          build('IOS', {
            id: 'preview',
            buildProfile: 'preview',
            createdAt: '2026-12-03T00:00:00Z',
          }),
          build('ANDROID'),
        ]),
      ],
    ]) {
      assert.equal(mode, 'build', why);
    }
  });

  it('should take the store path when the builds list is missing or broken, from the CLI too', () => {
    const enoent = () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };
    [enoent, () => '', () => '{"error":"Unauthorized"}', () => '[{"id":', () => 'null'].forEach(
      (readFile) => {
        assert.equal(
          decideFromBuildsFile({ buildsPath: 'builds.json', local: same, readFile }).mode,
          'build',
        );
      },
    );
    assert.equal(
      decideFromBuildsFile({
        force: true,
        buildsPath: '/nonexistent/builds.json',
        local: { IOS: '', ANDROID: '' },
        readFile: () => assert.fail('read the builds list'),
      }).mode,
      'build',
    );
    const run = (...extra) =>
      execFileSync(
        process.execPath,
        [
          fileURLToPath(new URL('./ota.mjs', import.meta.url)),
          'decide',
          '--builds',
          '/nonexistent/builds.json',
          '--ios',
          'fp-ios',
          '--android',
          '',
          ...extra,
        ],
        { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '' } },
      );
    assert.match(run(), /^mode=build\n/);
    assert.match(run('--force-store-build'), /^mode=build\n/);
  });

  it('should be wired so only a decided "update" skips the store build, and the tag sets the version', () => {
    const workflow = readFileSync(
      fileURLToPath(new URL('../../../.github/workflows/mobile-release.yml', import.meta.url)),
      'utf8',
    );
    const decide = workflow.slice(workflow.indexOf('  decide:'), workflow.indexOf('  ota-update:'));
    assert.match(decide, /mode: \$\{\{ steps\.decide\.outputs\.mode \|\| 'build' \}\}/);
    const ota = workflow.slice(
      workflow.indexOf('  ota-update:'),
      workflow.indexOf('  build-and-test-tracks:'),
    );
    assert.match(ota, /if: needs\.decide\.outputs\.mode == 'update'/);
    assert.doesNotMatch(ota, /eas build|eas submit|play\.mjs|appstore\.mjs/);
    assert.match(
      workflow,
      /build-and-test-tracks:\n\s+needs: \[prepare, decide, smoke-gate\]\n(\s+# [^\n]+\n)+\s+if: \$\{\{ !cancelled\(\) && needs\.prepare\.result == 'success' && needs\.smoke-gate\.result == 'success' && needs\.decide\.outputs\.mode != 'update' \}\}/,
    );
    assert.match(workflow, /versionFromTag\(process\.env\.TAG\)/);
    assert.equal(versionFromTag('mobile-v1.0.1'), '1.0.1');
    ['v1.0.1', 'untagged-0a1b2c', 'mobile-v1.0'].forEach((tag) =>
      assert.throws(() => versionFromTag(tag), /not a mobile release tag/, tag),
    );
  });
});

describe('release gate: the smoke test', () => {
  const commit = 'a'.repeat(40);
  const now = new Date('2026-12-20T12:00:00Z');
  const passed = (platform, hoursAgo) => {
    const passedAt = new Date(now.getTime() - hoursAgo * 3_600_000).toISOString();
    return { passedAt, digest: recordDigest({ commit, platform, passedAt }) };
  };

  it('should pass only when both platforms passed for this commit within the window', () => {
    const records = { android: passed('android', 1), ios: passed('ios', 5) };
    assert.deepEqual(checkSmoke({ commit, records, now, requireDigest: true }), {
      ok: true,
      problems: [],
    });
    const onlyAndroid = checkSmoke({ commit, records: { android: records.android }, now });
    assert.equal(onlyAndroid.ok, false);
    assert.match(onlyAndroid.problems.join(), /iOS: no passing smoke test for aaaaaaaaaaaa/);
    const stale = checkSmoke({ commit, records: { ...records, ios: passed('ios', 7) }, now });
    assert.match(stale.problems.join(), /iOS: the smoke test passed 7\.0 hours ago/);
    assert.equal(checkSmoke({ commit, records, now, maxAge: 4 }).ok, false);
  });

  it('should not take a marker for another commit, platform or time', () => {
    const other = { ...passed('ios', 1), passedAt: new Date(now.getTime() - 1000).toISOString() };
    const swapped = { android: passed('ios', 1), ios: passed('ios', 1) };
    for (const records of [{ android: passed('android', 1), ios: other }, swapped]) {
      const result = checkSmoke({ commit, records, now, requireDigest: true });
      assert.equal(result.ok, false);
      assert.match(result.problems.join(), /doesn't check out/);
    }
    const future = { android: passed('android', -2), ios: passed('ios', 1) };
    assert.equal(checkSmoke({ commit, records: future, now }).ok, false);
  });

  it('should read passes from the newest mobile-smoke commit statuses only', () => {
    assert.deepEqual(
      recordsFromStatuses([
        { context: 'mobile-smoke/android', state: 'failure', created_at: '2026-12-20T11:00:00Z' },
        { context: 'mobile-smoke/android', state: 'success', created_at: '2026-12-20T10:00:00Z' },
        { context: 'mobile-smoke/ios', state: 'success', created_at: '2026-12-20T09:00:00Z' },
        { context: 'ci/other', state: 'success', created_at: '2026-12-20T11:30:00Z' },
      ]),
      { ios: { passedAt: '2026-12-20T09:00:00Z' } },
    );
    assert.deepEqual(recordsFromStatuses(null), {});
  });

  it('should be required before either way of publishing, in the workflow and by hand', () => {
    const workflow = readFileSync(
      fileURLToPath(new URL('../../../.github/workflows/mobile-release.yml', import.meta.url)),
      'utf8',
    );
    assert.match(workflow, /ota-update:\n\s+needs: \[prepare, decide, smoke-gate\]/);
    assert.match(workflow, /smoke-gate:\n\s+needs: \[prepare, smoke-android\]/);
    assert.match(workflow, /ota\.mjs gate --commit "\$\(git rev-parse HEAD\)" --github\n/);
    assert.match(workflow, /uses: \.\/\.github\/workflows\/mobile-smoke\.yml/);
    const ota = readFileSync(fileURLToPath(new URL('./ota.mjs', import.meta.url)), 'utf8');
    const publish = ota.slice(ota.indexOf('const publish ='), ota.indexOf('const main ='));
    assert.ok(
      publish.indexOf('gateCommit(') < publish.indexOf("'update'"),
      'publish checks the gate before running eas update',
    );
  });
});

describe('store notes', () => {
  it('should skip "none" and its variants, but keep real lines', () => {
    assert.deepEqual(
      extractWhatsNew(
        `## What's new\n\n<!-- One line for app users, or "none". -->\n- The save button works.\n\n## Testing\n\n- Ran it.\n`,
      ),
      ['The save button works.'],
    );
    for (const body of [
      '## What’s new\n\nNone.\n',
      '## What’s new\n\n<!-- guidance -->\n\n## Other',
      'No sections here',
      null,
      ...[
        'none (flagged off)',
        'None (still flagged off).',
        '- none (flagged off)',
        'N/A (internal)',
        'n/a - server only',
        'NA: tests only',
        'None — behind a flag',
        'nothing, tests only',
      ].map((line) => `## What's new\n\n${line}\n`),
    ]) {
      assert.deepEqual(extractWhatsNew(body), [], String(body));
    }
    assert.deepEqual(extractWhatsNew("## What's new\n\nNone of the screens freeze anymore.\n"), [
      'None of the screens freeze anymore.',
    ]);
  });
});

describe('error logging', () => {
  it('should redact tokens and keys', () => {
    const jwt = 'eyJhbGciOiJFUzI1NiJ9.eyJpc3MiOiJ4eHh4eHgifQ.c2lnbmF0dXJlc2lnbmF0dXJl';
    const out = redact(
      `bad ${jwt} ya29.a0AfB_token -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY----- ${'A'.repeat(50)}`,
    );
    assert.ok(!/eyJ|ya29|BEGIN|AAAAAAAAAA/.test(out), out);
    assert.equal(
      describeError(
        JSON.stringify({ error: { status: 'UNAUTHENTICATED', message: `token ${jwt} expired` } }),
      ),
      'UNAUTHENTICATED: token [redacted] expired',
    );
  });
});
