/**
 * The release logic that decides what reaches users' phones: an over-the-air update only when the
 * native code matches the store builds (else a store build, also whenever in doubt), store notes
 * that skip "none", the version taken from the tag, and secrets never logged.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { FLOWS, PARTS } from '../smoke/config.mjs';
import {
  EXPECTED_EXPENSES,
  EXPECTED_GROUPS,
  compareState,
  expectedAfter,
} from '../smoke/expectations.mjs';
import { describeError, redact } from './api.mjs';
import { extractWhatsNew, versionFromTag } from './notes.mjs';
import { decideFromBuildsFile, decideRelease, latestStoreBuilds } from './ota.mjs';
import {
  checkSmoke,
  newestRecords,
  readMarker,
  recordDigest,
  recordsFromMarker,
  recordsFromStatuses,
  writeMarker,
} from './smoke-gate.mjs';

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
  const hoursAgo = (hours) => new Date(now.getTime() - hours * 3_600_000).toISOString();
  const result = (state, hours) => ({ state, at: hoursAgo(hours) });
  const marked = (platform, state, hours) => {
    const at = hoursAgo(hours);
    return { state, at, digest: recordDigest({ commit, platform, state, at }) };
  };

  it('should pass only when the latest run on both platforms passed within the window', () => {
    const records = { android: result('success', 1), ios: result('success', 5) };
    assert.deepEqual(checkSmoke({ commit, records, now }), { ok: true, problems: [] });
    const onlyAndroid = checkSmoke({ commit, records: { android: records.android }, now });
    assert.equal(onlyAndroid.ok, false);
    assert.match(onlyAndroid.problems.join(), /iOS: no smoke test result for aaaaaaaaaaaa/);
    const stale = checkSmoke({ commit, records: { ...records, ios: result('success', 7) }, now });
    assert.match(stale.problems.join(), /iOS: the smoke test passed 7\.0 hours ago/);
    assert.equal(checkSmoke({ commit, records, now, maxAge: 4 }).ok, false);
    const failed = checkSmoke({
      commit,
      records: { ...records, android: result('failure', 0.5) },
      now,
    });
    assert.match(failed.problems.join(), /Android: the latest smoke test run .* didn't pass/);
    const future = { ...records, android: result('success', -2) };
    assert.equal(checkSmoke({ commit, records: future, now }).ok, false);
  });

  it('should take the newest result per platform, so a newer failure beats an older pass', () => {
    const local = recordsFromMarker(commit, {
      platforms: { android: marked('android', 'success', 2), ios: marked('ios', 'success', 1) },
    });
    const remote = recordsFromStatuses([
      { context: 'mobile-smoke/android', state: 'failure', created_at: hoursAgo(1) },
      { context: 'mobile-smoke/android', state: 'success', created_at: hoursAgo(3) },
      { context: 'mobile-smoke/ios', state: 'failure', created_at: hoursAgo(4) },
      { context: 'ci/other', state: 'success', created_at: hoursAgo(0) },
    ]);
    const newest = newestRecords(local, remote);
    assert.equal(newest.android.state, 'failure');
    assert.equal(newest.ios.state, 'success');
    assert.equal(checkSmoke({ commit, records: newest, now }).ok, false);
    // A fresh local pass after CI's failure counts.
    const rerun = recordsFromMarker(commit, {
      platforms: { android: marked('android', 'success', 0.2) },
    });
    assert.equal(newestRecords(local, remote, rerun).android.state, 'success');
    assert.deepEqual(recordsFromStatuses(null), {});
  });

  it('should ignore marker records for another commit, platform, result or time', () => {
    const record = marked('android', 'success', 1);
    for (const platforms of [
      { android: { ...record, at: hoursAgo(0.5) } },
      // A failure edited into a pass.
      { android: { ...marked('android', 'failure', 1), state: 'success' } },
      { ios: record },
    ]) {
      assert.deepEqual(recordsFromMarker(commit, { platforms }), {});
    }
    assert.deepEqual(recordsFromMarker('b'.repeat(40), { platforms: { android: record } }), {});
    assert.equal(
      recordsFromMarker(commit, { platforms: { android: record } }).android.state,
      'success',
    );
  });

  it('should reject an unknown, misspelled or missing platform instead of checking nothing', () => {
    const records = { android: result('success', 1), ios: result('success', 1) };
    [['iOS'], ['android', 'iOS'], ['android', ''], []].forEach((platforms) =>
      assert.throws(
        () => checkSmoke({ commit, records, now, platforms }),
        /platforms are android and ios, not/,
        platforms.join(),
      ),
    );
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
    const smoke = readFileSync(
      fileURLToPath(new URL('../../../.github/workflows/mobile-smoke.yml', import.meta.url)),
      'utf8',
    );
    assert.match(smoke, /group: mobile-smoke-\$\{\{ github\.event\.pull_request\.number &&/);
    assert.match(smoke, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
    // The two parts cover every flow, and only the job that needs both posts the result.
    assert.deepEqual([...new Set(Object.values(PARTS).flat())].sort(), FLOWS);
    assert.deepEqual(Object.keys(PARTS), ['1', '2']);
    assert.match(smoke, /part: \[1, 2\]/);
    assert.match(smoke, / android:\n\s+needs: \[build, flows\]/);
    assert.match(
      smoke,
      /PASSED: \$\{\{ needs\.build\.result == 'success' && needs\.flows\.result == 'success' \}\}/,
    );
  });

  it('should stop `ota.mjs publish` and `ota.mjs gate` without a pass on both platforms', (t) => {
    // The real scripts in a throwaway repo, with a `gh` that finds no statuses. --dry-run throughout.
    const repo = mkdtempSync(path.join(tmpdir(), 'splitpro-gate-'));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    const at = (...parts) => path.join(repo, ...parts);
    const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
    cpSync(fileURLToPath(new URL('.', import.meta.url)), at('mobile/scripts/release'), {
      recursive: true,
    });
    writeFileSync(at('mobile/eas.json'), '{}');
    writeFileSync(at('notes.txt'), 'Faster.');
    writeFileSync(at('gh'), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'app');
    const head = git('rev-parse', 'HEAD');
    const ota = (...args) => {
      const run = spawnSync(process.execPath, [at('mobile/scripts/release/ota.mjs'), ...args], {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${repo}${path.delimiter}${process.env.PATH}`,
          GITHUB_REPOSITORY: 'test/test',
          GOOGLE_SERVICES_JSON: at('notes.txt'),
        },
      });
      return { status: run.status, output: run.stdout + run.stderr };
    };
    const publish = () =>
      ota('publish', '--version', '1.0.2', '--notes-file', at('notes.txt'), '--dry-run');
    const gate = (...args) => ota('gate', '--commit', head, '--github', ...args);
    const refused = ({ status, output }, why) => {
      assert.equal(status, 1, output);
      assert.match(output, why);
      assert.doesNotMatch(output, /Would run|Smoke test passed/);
    };

    refused(publish(), /Android: no smoke test result[^]*iOS: no smoke test result/);
    refused(gate(), /Android: no smoke test result[^]*iOS: no smoke test result/);
    writeMarker(head, 'android', 'success', {}, { cwd: repo });
    refused(publish(), /iOS: no smoke test result/);
    refused(gate(), /iOS: no smoke test result/);
    refused(gate('--platforms', 'iOS'), /not "iOS"/);
    assert.equal(gate('--platforms', 'android').status, 0);
    writeMarker(head, 'ios', 'success', {}, { cwd: repo });
    assert.equal(gate().status, 0);
    assert.match(publish().output, /Would run .*"eas-cli@latest" "update"/);
  });
});

describe('smoke test: what the server saved', () => {
  const person = (email) => ({ user: { email } });
  const saved = () => ({
    me: { currency: 'USD' },
    groups: Object.entries(EXPECTED_GROUPS).map(([name, members]) => ({
      name,
      groupUsers: members.map(person),
    })),
    expenses: Object.entries(EXPECTED_EXPENSES).map(([name, want]) => ({
      name,
      amount: want.amount,
      splitType: want.splitType,
      deletedAt: want.deleted ? '2026-12-20T12:00:00Z' : null,
      paidByUser: { email: want.payer ?? Object.keys(want.shares)[0] },
      // Reversed: the order the server returns people in doesn't matter.
      expenseParticipants: Object.entries(want.shares)
        .map(([email, amount]) => ({ ...person(email), amount, paid: want.paid?.[email] ?? null }))
        .reverse(),
    })),
  });

  it('should expect everything after all flows, and each part to settle what it saved', () => {
    const all = expectedAfter();
    assert.deepEqual(all, { owed: 18300, expenses: EXPECTED_EXPENSES, groups: EXPECTED_GROUPS });
    const parts = Object.values(PARTS).map((flows) => expectedAfter(flows));
    assert.deepEqual(
      parts.map((part) => [part.owed, part.expenses['Settle up'].amount]),
      [
        [16800, 16800],
        [1500, 1500],
      ],
    );
  });

  it('should accept exactly the expected people and amounts, no one missing or extra', () => {
    assert.deepEqual(compareState(saved()), []);
    const problemsAfter = (name, change) => {
      const state = saved();
      change(state.expenses.find((e) => name === e.name).expenseParticipants);
      return compareState(state).join('\n');
    };
    const extra = { ...person('extra@splitpro.test'), amount: 0, paid: null };
    assert.match(
      problemsAfter('Smoke equal', (people) => people.push(extra)),
      /^"Smoke equal": shares is .*extra@/,
    );
    assert.match(
      problemsAfter('Smoke two payers edited', (people) => people.push({ ...extra, paid: 500 })),
      /payers is .*extra@/,
    );
    assert.match(
      problemsAfter('Smoke equal', (people) => (people[0].paid = 3000)),
      /^"Smoke equal": payers is /,
    );
    assert.match(
      problemsAfter('Smoke equal', (people) => people.pop()),
      /^"Smoke equal": shares is /,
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
    for (const line of [
      'None of the screens freeze anymore.',
      'No-fee settle ups.',
      'No-one gets left out of a group invite.',
      'No more freezing on launch.',
    ]) {
      assert.deepEqual(extractWhatsNew(`## What's new\n\n- ${line}\n`), [line]);
    }
  });
});

describe('smoke test: --skip-build', () => {
  it('should record a pass only for the commit the app was built from', (t) => {
    // The real smoke.mjs in a throwaway repo, with stand-ins for the build, server and devices.
    const repo = mkdtempSync(path.join(tmpdir(), 'splitpro-smoke-'));
    t.after(() => rmSync(repo, { recursive: true, force: true }));
    const write = (file, text) => {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), text);
    };
    const scripts = fileURLToPath(new URL('..', import.meta.url));
    cpSync(scripts, path.join(repo, 'mobile/scripts'), { recursive: true });
    const apk = 'mobile/android/app/build/outputs/apk/release/app-release.apk';
    write(
      'mobile/scripts/smoke/native.mjs',
      `import { cpSync, mkdirSync } from 'node:fs';
      import path from 'node:path';
      export const buildApp = (mobileDir) => {
        const artifact = path.join(mobileDir, '..', '${apk}');
        mkdirSync(path.dirname(artifact), { recursive: true });
        cpSync(path.join(mobileDir, 'app.txt'), artifact);
        return { artifact };
      };`,
    );
    write(
      'mobile/scripts/smoke/server.mjs',
      'export const startServer = async () => ({ stop() {} });',
    );
    write('mobile/scripts/smoke/seed.mjs', '');
    write(
      'mobile/scripts/smoke/expectations.mjs',
      `export const verifyServerState = () => [];
      export const expectedAfter = () => ({ owed: 0 });`,
    );
    write(
      'mobile/scripts/smoke/devices.mjs',
      `export const androidHome = () => process.env.ANDROID_HOME;
      export const androidDevice = async () => ({ serial: 'fake', stop() {} });
      export const installAndroid = () => {};
      export const iosDevice = () => {};
      export const installIos = () => {};`,
    );
    write('sdk/platform-tools/adb', '');
    write('node_modules/x', '');
    write('mobile/node_modules/x', '');
    write('.gitignore', 'node_modules\nmobile/android\nsdk\nout\n');

    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
        cwd: repo,
        encoding: 'utf8',
      }).trim();
    const commitApp = (text) => {
      write('mobile/app.txt', text);
      git('add', '.');
      git('commit', '-qm', text);
      return git('rev-parse', 'HEAD');
    };
    const smoke = (...args) => {
      const run = spawnSync(
        process.execPath,
        [
          path.join(repo, 'mobile/scripts/smoke/smoke.mjs'),
          '--platform',
          'android',
          '--no-report',
          ...args,
        ],
        {
          cwd: repo,
          encoding: 'utf8',
          env: {
            ...process.env,
            ANDROID_HOME: path.join(repo, 'sdk'),
            JAVA_HOME: repo,
            MAESTRO_BIN: '/usr/bin/true',
            SMOKE_DATABASE_URL: 'unused',
            SMOKE_OUT_DIR: path.join(repo, 'out'),
            GITHUB_STEP_SUMMARY: '',
          },
        },
      );
      return run.stdout + run.stderr;
    };
    const recorded = (commit) => readMarker(commit, { cwd: repo })?.platforms.android.state;
    const refused = (commit) => {
      assert.match(smoke('--skip-build'), /isn't known to be from/);
      assert.equal(recorded(commit), undefined);
    };

    git('init', '-q');
    const built = commitApp('one');
    smoke('--build-only');
    assert.equal(recorded(built), undefined);
    const log = smoke('--skip-build');
    assert.equal(recorded(built), 'success', log);

    // A part of the flows isn't the commit's result, and doesn't pass for a changed checkout on CI.
    const part = commitApp('part');
    smoke('--build-only');
    assert.match(smoke('--skip-build', '--ci', '--part', '1'), /android: PASSED/);
    write('mobile/app.txt', 'uncommitted');
    assert.match(smoke('--skip-build', '--ci', '--part', '1'), /android: FAILED/);
    git('checkout', '-q', '.');
    assert.equal(recorded(part), undefined);

    // The app is still the last commit's.
    refused(commitApp('two'));
    // Built with uncommitted changes that are gone now.
    write('mobile/app.txt', 'uncommitted');
    smoke('--build-only');
    git('checkout', '-q', '.');
    refused(git('rev-parse', 'HEAD'));
    // Built from this commit, then replaced by another build.
    const replaced = commitApp('three');
    smoke('--build-only');
    write(apk, 'another build');
    refused(replaced);
    smoke();
    assert.equal(recorded(replaced), 'success');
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
