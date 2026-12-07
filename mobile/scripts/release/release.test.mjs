import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { describeError, redact, signJwt } from './api.mjs';
import { createVersionBody, planVersion, submit, writeOrVerify } from './appstore.mjs';
import {
  classifyPrs,
  collect,
  intendedTag,
  isAppDraft,
  isAppFile,
  RECONCILE_START,
} from './draft.mjs';
import {
  addToDraft,
  extractWhatsNew,
  mergeDraftBodies,
  nextVersion,
  parseDraft,
  storeNotes,
  validateNotes,
  versionFromTag,
  withTag,
} from './notes.mjs';
import {
  decideFromBuildsFile,
  decideRelease,
  latestStoreBuilds,
  profileEnv,
  updateMessage,
} from './ota.mjs';
import { internalTrack, productionTrack } from './play.mjs';

const PR_BODY = `Fixes the save button.

## What's new

<!-- One line for app users, or "none". -->
- The save button now tells you what's missing instead of staying greyed out.
* You can change your default currency from **Account**.

## Testing

- Ran it on iOS.
`;

describe('extractWhatsNew', () => {
  it('should return the cleaned lines of the section', () => {
    assert.deepEqual(extractWhatsNew(PR_BODY), [
      "The save button now tells you what's missing instead of staying greyed out.",
      'You can change your default currency from Account.',
    ]);
  });

  it('should skip "none", empty sections and missing sections', () => {
    assert.deepEqual(extractWhatsNew('## What’s new\n\nNone.\n'), []);
    assert.deepEqual(extractWhatsNew('## What’s new\n\n<!-- guidance -->\n\n## Other'), []);
    assert.deepEqual(extractWhatsNew('No sections here'), []);
    assert.deepEqual(extractWhatsNew(null), []);
  });

  it('should skip "none" or "n/a" with a remark, but keep sentences that start with "none"', () => {
    for (const line of [
      'none (flagged off)',
      'None (still flagged off).',
      '- none (flagged off)',
      'N/A (internal)',
      'n/a - server only',
      'NA: tests only',
      'None — behind a flag',
      'nothing, tests only',
    ]) {
      assert.deepEqual(extractWhatsNew(`## What's new\n\n${line}\n`), [], line);
    }
    assert.deepEqual(extractWhatsNew("## What's new\n\nNone of the screens freeze anymore.\n"), [
      'None of the screens freeze anymore.',
    ]);
    assert.deepEqual(extractWhatsNew("## What's new\n\nNo more waiting for receipts.\n"), [
      'No more waiting for receipts.',
    ]);
  });

  it('should strip links and handle CRLF', () => {
    assert.deepEqual(extractWhatsNew('### whats new\r\n1. See [receipts](https://x.y) faster\r\n'), [
      'See receipts faster',
    ]);
  });
});

describe('draft body', () => {
  it('should append lines, record the PR and skip duplicates', () => {
    const first = addToDraft('', 12, ['Faster sync.']);
    assert.equal(
      first.body,
      '- Faster sync.\n\n<!-- mobile-release: included PRs #12 -->\n',
    );
    const second = addToDraft(first.body, 15, ['faster sync', 'Dark mode fixes.']);
    assert.deepEqual(second.added, ['Dark mode fixes.']);
    assert.deepEqual(parseDraft(second.body), {
      notes: '- Faster sync.\n- Dark mode fixes.',
      prs: [12, 15],
    });
  });

  it('should not add a PR twice and should keep the owner edits', () => {
    const edited = 'Sync is now much faster.\n\n<!-- mobile-release: included PRs #12 -->\n';
    const again = addToDraft(edited, 12, ['Faster sync.']);
    assert.deepEqual(again.added, []);
    assert.equal(parseDraft(again.body).notes, 'Sync is now much faster.');
  });

  it('should record PRs with no user-facing lines', () => {
    assert.deepEqual(parseDraft(addToDraft('', 3, []).body), { notes: '', prs: [3] });
  });
});

describe('storeNotes and validateNotes', () => {
  it('should strip comments and trim', () => {
    const body = '- One.\r\n- Two.\n\n\n\n<!-- mobile-release: included PRs #1 -->\n<!-- unclosed';
    assert.equal(storeNotes(body), '- One.\n- Two.');
  });

  it('should reject empty and long notes with a clear message', () => {
    assert.throws(() => validateNotes(''), /empty/);
    assert.equal(validateNotes('x'.repeat(500)).length, 500);
    assert.throws(() => validateNotes('x'.repeat(501)), /501 characters; Google Play allows 500/);
  });

  it('should count characters, not UTF-16 units', () => {
    assert.doesNotThrow(() => validateNotes('🎉'.repeat(500)));
  });
});

describe('versions', () => {
  it('should bump the latest published patch', () => {
    assert.equal(nextVersion([]), '1.0.1');
    assert.equal(nextVersion(['v2.0.0', 'mobile-v1.0.1', 'mobile-v1.0.10', 'mobile-v1.0.9']), '1.0.11');
    assert.equal(nextVersion(['mobile-v1.2.0', 'mobile-v1.10.0', 'mobile-vbad']), '1.10.1');
  });

  it('should parse tags', () => {
    assert.equal(versionFromTag('mobile-v1.2.3'), '1.2.3');
    assert.throws(() => versionFromTag('v1.2.3'), /not a mobile release tag/);
    assert.throws(() => versionFromTag('mobile-v1.2'), /not a mobile release tag/);
  });
});

describe('Play tracks', () => {
  it('should build the internal and production releases', () => {
    assert.deepEqual(internalTrack({ version: '1.0.1', versionCode: 9, notes: 'n' }), {
      track: 'internal',
      releases: [
        {
          name: '1.0.1 (9)',
          versionCodes: ['9'],
          status: 'completed',
          releaseNotes: [{ language: 'en-US', text: 'n' }],
        },
      ],
    });
    // Production goes to everyone: completed, never a staged userFraction.
    assert.deepEqual(productionTrack({ version: '1.0.1', versionCode: 9, notes: 'n' }), {
      track: 'production',
      releases: [
        {
          name: '1.0.1 (9)',
          versionCodes: ['9'],
          status: 'completed',
          releaseNotes: [{ language: 'en-US', text: 'n' }],
        },
      ],
    });
  });
});

describe('App Store versions', () => {
  const v = (id, versionString, appVersionState) => ({ id, attributes: { versionString, appVersionState } });

  it('should reuse, rename, create or stop', () => {
    assert.deepEqual(planVersion([v('a', '1.0.1', 'PREPARE_FOR_SUBMISSION')], '1.0.1'), {
      action: 'reuse',
      id: 'a',
    });
    assert.deepEqual(planVersion([v('a', '1.0.1', 'WAITING_FOR_REVIEW')], '1.0.1'), {
      action: 'done',
      id: 'a',
      state: 'WAITING_FOR_REVIEW',
    });
    assert.deepEqual(
      planVersion([v('r', '1.0.0', 'READY_FOR_DISTRIBUTION'), v('b', '1.0.2', 'PREPARE_FOR_SUBMISSION')], '1.0.1'),
      { action: 'rename', id: 'b', from: '1.0.2' },
    );
    assert.deepEqual(planVersion([v('r', '1.0.0', 'READY_FOR_DISTRIBUTION')], '1.0.1'), {
      action: 'create',
    });
  });

  it('should release automatically after approval', () => {
    assert.equal(createVersionBody('1.0.1').data.attributes.releaseType, 'AFTER_APPROVAL');
  });
});

describe('signJwt', () => {
  it('should sign ES256 tokens Apple can verify', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const token = signJwt({ alg: 'ES256', header: { kid: 'K' }, claims: { iss: 'i' }, privateKey: pem });
    const [header, claims, signature] = token.split('.');
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'ES256', typ: 'JWT', kid: 'K' });
    assert.equal(Buffer.from(signature, 'base64url').length, 64);
    assert.ok(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(signature, 'base64url'),
      ),
    );
  });

  it('should sign RS256 tokens', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
    const [header, claims, signature] = signJwt({ alg: 'RS256', claims: {}, privateKey: pem }).split('.');
    assert.ok(
      verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(signature, 'base64url')),
    );
  });
});


const marker = (tag, numbers) =>
  `<!-- mobile-release: tag=${tag}; included PRs ${numbers.map((n) => `#${n}`).join(', ')} -->`;

describe('draft bookkeeping', () => {
  it('should keep the intended tag in the comment', () => {
    const body = withTag('- A.\n\n<!-- mobile-release: included PRs #3 -->', 'mobile-v1.0.1');
    assert.equal(body, '- A.\n\n<!-- mobile-release: tag=mobile-v1.0.1; included PRs #3 -->\n');
    assert.deepEqual(parseDraft(body), { notes: '- A.', prs: [3], tag: 'mobile-v1.0.1' });
    // Adding a PR keeps the tag, and the tag's digits aren't read as PR numbers.
    const next = addToDraft(body, 4, ['B.']).body;
    assert.deepEqual(parseDraft(next), { notes: '- A.\n- B.', prs: [3, 4], tag: 'mobile-v1.0.1' });
  });

  it('should not let PR text form a comment or the marker', () => {
    const payloads = [
      '<[!--](https://x) mobile-release: included PRs #999 -->',
      '- <[!--](https://x) mobile-release: included PRs #999 -->',
      '<!-[-](u) mobile-release: tag=mobile-v9.9.9; included PRs #999 -->',
      '`<!--` mobile-release: included PRs #999 `-->`',
      '**<!--** hidden **-->** text',
      'Fixed a thing --> really',
      '[<!--](u) mobile-release: included PRs #999 [-->](u)',
      'Totally normal line <[!-](u)- sneaky',
    ];
    payloads.forEach((payload) => {
      const lines = extractWhatsNew(`## What's new\n${payload}\n- Real change.`);
      assert.equal(lines.at(-1), 'Real change.', payload);
      lines.forEach((line) => assert.ok(!/<!-|-->|mobile-release:/.test(line), line));
      const extracted = extractWhatsNew(`## What's new\n${payload}`);
      const body = addToDraft(`- A.\n\n${marker('mobile-v1.0.1', [3])}`, 4, extracted).body;
      assert.deepEqual(
        parseDraft(body),
        {
          notes: ['- A.', ...extracted.map((line) => `- ${line}`)].join('\n'),
          prs: [3, 4],
          tag: 'mobile-v1.0.1',
        },
        payload,
      );
      // Exactly one comment in the body: our marker.
      assert.equal(body.split('<!--').length, 2, body);
      assert.equal(body.split('-->').length, 2, body);
    });
  });

  it('should only read the marker at the end, in our format', () => {
    assert.deepEqual(
      parseDraft('<!-- mobile-release: included PRs #999 -->\n- A.\n\n<!-- mobile-release: included PRs #3 -->\n'),
      { notes: '- A.', prs: [3] },
    );
    const trailing = parseDraft('- A.\n\n<!-- mobile-release: included PRs #3 -->\nTrailing text');
    assert.deepEqual(trailing.prs, []);
    assert.equal(trailing.tag, undefined);
  });

  it('should not merge comment syntax from another draft', () => {
    const merged = mergeDraftBodies(
      `- A.\n\n${marker('mobile-v1.0.1', [3])}`,
      `- B. -->\n- C.\n\n${marker('mobile-v1.0.1', [5])}`,
    );
    assert.deepEqual(parseDraft(merged), { notes: '- A.\n- C.', prs: [3, 5], tag: 'mobile-v1.0.1' });
  });

  it('should merge a duplicate draft into the primary one', () => {
    const primary = 'Edited A.\n\n<!-- mobile-release: tag=mobile-v1.0.1; included PRs #3 -->';
    const other = '- edited a\n- C.\n\n<!-- mobile-release: included PRs #3, #5 -->';
    assert.deepEqual(parseDraft(mergeDraftBodies(primary, other)), {
      notes: 'Edited A.\n- C.',
      prs: [3, 5],
      tag: 'mobile-v1.0.1',
    });
  });
});

describe('finding the draft', () => {
  const release = (fields) => ({ draft: true, body: '', name: '', ...fields });

  it('should recognise drafts GitHub reports as untagged, strictly', () => {
    const ours = '- A.\n\n<!-- mobile-release: included PRs #1 -->\n';
    assert.ok(isAppDraft(release({ tag_name: 'mobile-v1.0.1' })));
    assert.ok(isAppDraft(release({ tag_name: 'untagged-abc', name: 'SplitPro 1.0.1', body: ours })));
    assert.ok(
      isAppDraft(
        release({
          tag_name: 'untagged-abc',
          name: 'SplitPro 1.0.1',
          body: '<!-- mobile-release: tag=mobile-v1.0.1; included PRs  -->',
        }),
      ),
    );
    // Needs both the name and our exact marker at the end.
    assert.ok(!isAppDraft(release({ tag_name: 'untagged-abc', body: ours })));
    assert.ok(!isAppDraft(release({ tag_name: 'untagged-abc', name: 'SplitPro 1.0.1' })));
    assert.ok(!isAppDraft(release({ tag_name: 'untagged-abc', name: 'SplitPro next', body: ours })));
    const unrelated = [
      'Notes about mobile-release: later',
      '<!-- mobile-release: included PRs #1 -->\nMore text after the marker.',
      '<!-- mobile-release: something else -->',
      '<!--mobile-release: included PRs #1-->',
    ];
    unrelated.forEach((body) =>
      assert.ok(!isAppDraft(release({ tag_name: 'untagged-abc', name: 'SplitPro 1.0.1', body })), body),
    );
    assert.ok(!isAppDraft(release({ tag_name: 'v2.1.7', name: 'SplitPro 1.0.1', body: ours })));
    assert.ok(!isAppDraft({ ...release({ tag_name: 'mobile-v1.0.0' }), draft: false }));
  });

  it('should never use an untagged-* value as the tag', () => {
    assert.equal(intendedTag(release({ tag_name: 'mobile-v1.1.0', name: 'SplitPro 1.0.1' })), 'mobile-v1.1.0');
    assert.equal(
      intendedTag(
        release({
          tag_name: 'untagged-abc',
          name: 'SplitPro 1.0.1',
          body: '<!-- mobile-release: tag=mobile-v1.2.0; included PRs #1 -->',
        }),
      ),
      'mobile-v1.2.0',
    );
    assert.equal(intendedTag(release({ tag_name: 'untagged-abc', name: 'SplitPro 1.0.1' })), 'mobile-v1.0.1');
    assert.equal(intendedTag(release({ tag_name: 'untagged-abc', name: 'Notes' })), null);
  });

  it('should tell app files from release tooling and docs', () => {
    assert.ok(isAppFile('mobile/src/app/index.tsx'));
    assert.ok(isAppFile('mobile/app.config.ts'));
    assert.ok(isAppFile('mobile/docs/notes.md'));
    assert.ok(!isAppFile('mobile/scripts/release/play.mjs'));
    assert.ok(!isAppFile('mobile/RELEASING.md'));
    assert.ok(!isAppFile('src/server/api.ts'));
  });
});

describe('collect (draft release reconcile)', () => {
  const pr = (number, labels, body, merged_at) => ({
    number,
    body,
    merged_at,
    updated_at: merged_at,
    labels: labels.map((name) => ({ name })),
  });
  // `current` overrides what getRelease returns, e.g. a draft published meanwhile.
  const mockGithub = ({ releases, prs, files = {}, current = {} }) => {
    const calls = [];
    const fileLookups = [];
    const rest = {
      repos: {
        listReleases: 'listReleases',
        createRelease: async (args) => {
          calls.push(['create', args]);
          return { data: { id: 900, name: args.name, html_url: 'u' } };
        },
        updateRelease: async (args) => {
          calls.push(['update', args]);
          return { data: { id: args.release_id, name: 'SplitPro x', html_url: 'u' } };
        },
        deleteRelease: async (args) => {
          calls.push(['delete', args]);
          return {};
        },
        getRelease: async ({ release_id }) => ({
          data: current[release_id] ?? releases.find((r) => r.id === release_id),
        }),
      },
      pulls: { list: 'pulls.list', listFiles: 'pulls.listFiles' },
    };
    const paginate = async (fn, args, map) => {
      if ('listReleases' === fn) {
        return releases;
      }
      if ('pulls.listFiles' === fn) {
        fileLookups.push(args.pull_number);
        return (files[args.pull_number] ?? []).map((filename) => ({ filename }));
      }
      return map({ data: prs }, () => {});
    };
    return { github: { rest, paginate }, calls, fileLookups };
  };
  const quietCore = {
    info: () => {},
    summary: new Proxy({}, { get: (_t, key, proxy) => ('write' === key ? async () => {} : () => proxy) }),
  };
  const loggingCore = () => {
    const logs = [];
    return { logs, core: { ...quietCore, info: (line) => logs.push(line) } };
  };
  const core = quietCore;
  const context = { repo: { owner: 'o', repo: 'r' } };
  const published = { id: 1, tag_name: 'mobile-v1.0.3', draft: false, published_at: '2026-12-01T00:00:00Z' };
  const prs = [
    pr(14, ['mobile'], "## What's new\n- Third.", '2026-12-04T00:00:00Z'),
    pr(12, ['mobile'], "## What's new\n- Second.", '2026-12-03T00:00:00Z'),
    pr(11, ['mobile'], "## What's new\n- First.", '2026-12-02T00:00:00Z'),
    pr(10, ['mobile'], "## What's new\n- Already shipped.", '2026-11-30T00:00:00Z'),
    pr(13, [], "## What's new\n- Server only.", '2026-12-03T12:00:00Z'),
    pr(15, ['mobile'], null, null),
  ];

  it('should create the next draft from every app PR since the last release, in merge order', async () => {
    const { github, calls } = mockGithub({ releases: [published], prs });
    await collect({ github, context, core });
    assert.equal(calls.filter(([kind]) => 'create' === kind).length, 1);
    const [, created] = calls.find(([kind]) => 'create' === kind);
    assert.equal(created.tag_name, 'mobile-v1.0.4');
    assert.equal(created.target_commitish, 'main');
    assert.equal(created.name, 'SplitPro 1.0.4');
    assert.equal(created.draft, true);
    assert.equal(created.body, `- First.\n- Second.\n- Third.\n\n${marker('mobile-v1.0.4', [11, 12, 14])}\n`);
  });

  it('should always send the tag and main when updating, even if GitHub says untagged', async () => {
    // The live bug: an update without tag_name left the draft as untagged-*.
    const draft = {
      id: 7,
      tag_name: 'untagged-0a1b2c',
      name: 'SplitPro 1.0.4',
      draft: true,
      body: 'Opening the app is quicker.\n- Third.\n\n<!-- mobile-release: included PRs #11, #14 -->',
    };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core });
    assert.deepEqual(
      calls.map(([kind]) => kind),
      ['update'],
    );
    const [, update] = calls[0];
    assert.equal(update.release_id, 7);
    assert.equal(update.tag_name, 'mobile-v1.0.4');
    assert.equal(update.target_commitish, 'main');
    assert.equal(
      update.body,
      `Opening the app is quicker.\n- Third.\n- Second.\n\n${marker('mobile-v1.0.4', [11, 12, 14])}\n`,
    );
  });

  it("should keep the owner's tag when it was changed on GitHub", async () => {
    const draft = { id: 7, tag_name: 'mobile-v1.1.0', name: 'SplitPro 1.1.0', draft: true, body: marker('mobile-v1.0.4', [11]) };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core });
    assert.equal(calls[0][1].tag_name, 'mobile-v1.1.0');
    assert.match(calls[0][1].body, /tag=mobile-v1\.1\.0;/);
  });

  it('should leave an up-to-date draft alone', async () => {
    const draft = {
      id: 7,
      tag_name: 'mobile-v1.0.4',
      target_commitish: 'main',
      draft: true,
      body: `x\n\n${marker('mobile-v1.0.4', [11, 12, 14])}\n`,
    };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core });
    assert.equal(calls.length, 0);
  });

  it('should still fix a draft whose tag was lost, even with nothing to add', async () => {
    const draft = {
      id: 7,
      tag_name: 'untagged-0a1b2c',
      name: 'SplitPro 1.0.4',
      target_commitish: 'main',
      draft: true,
      body: `x\n\n${marker('mobile-v1.0.4', [11, 12, 14])}\n`,
    };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].tag_name, 'mobile-v1.0.4');
  });

  it('should fold duplicate drafts into the newest and delete the rest', async () => {
    const newest = {
      id: 9,
      created_at: '2026-12-05T00:00:00Z',
      tag_name: 'untagged-new',
      name: 'SplitPro 1.0.4',
      draft: true,
      body: `- First.\n\n<!-- mobile-release: included PRs #11 -->`,
    };
    const stale = {
      id: 8,
      created_at: '2026-12-02T00:00:00Z',
      tag_name: 'mobile-v1.0.4',
      name: 'SplitPro 1.0.4',
      draft: true,
      body: `Second, reworded.\n\n${marker('mobile-v1.0.4', [12])}`,
    };
    const { logs, core: logged } = loggingCore();
    const { github, calls } = mockGithub({ releases: [published, stale, newest], prs });
    await collect({ github, context, core: logged });
    assert.deepEqual(
      calls.map(([kind, args]) => [kind, args.release_id]),
      [
        ['update', 9],
        ['delete', 8],
      ],
    );
    assert.equal(calls[0][1].tag_name, 'mobile-v1.0.4');
    assert.equal(
      calls[0][1].body,
      `- First.\nSecond, reworded.\n- Third.\n\n${marker('mobile-v1.0.4', [11, 12, 14])}\n`,
    );
    assert.ok(logs.some((l) => l.startsWith('Found 1 duplicate draft(s): release 8;')), logs.join('\n'));
  });

  it('should not delete a duplicate that was published or changed meanwhile', async () => {
    const newest = {
      id: 9,
      created_at: '2026-12-05T00:00:00Z',
      tag_name: 'mobile-v1.0.4',
      name: 'SplitPro 1.0.4',
      draft: true,
      body: `- First.\n\n${marker('mobile-v1.0.4', [11])}`,
    };
    const stale = (id) => ({
      id,
      created_at: `2026-12-0${id - 6}T00:00:00Z`,
      tag_name: 'untagged-x',
      name: 'SplitPro 1.0.4',
      draft: true,
      body: `- Second.\n\n${marker('mobile-v1.0.4', [12])}`,
    });
    const { logs, core: logged } = loggingCore();
    const { github, calls } = mockGithub({
      releases: [published, newest, stale(7), stale(8)],
      prs,
      current: {
        7: { ...stale(7), draft: false, tag_name: 'mobile-v1.0.4' },
        8: { ...stale(8), body: 'Rewritten by hand, no marker.' },
      },
    });
    await collect({ github, context, core: logged });
    assert.deepEqual(
      calls.filter(([kind]) => 'delete' === kind),
      [],
    );
    assert.ok(logs.includes('Kept release 7: it is no longer an unpublished app draft.'));
    assert.ok(logs.includes('Kept release 8: it is no longer an unpublished app draft.'));
  });

  it('should add unlabelled PRs that change the app, and say so', async () => {
    const { logs, core: logged } = loggingCore();
    const { github, calls, fileLookups } = mockGithub({
      releases: [published],
      prs: [
        pr(20, [], "## What's new\n- Save explains what's missing.", '2026-12-02T00:00:00Z'),
        pr(21, [], "## What's new\n- Tooling.", '2026-12-02T01:00:00Z'),
        pr(22, [], "## What's new\n- Docs.", '2026-12-02T02:00:00Z'),
        pr(23, [], "## What's new\n- Web.", '2026-12-02T03:00:00Z'),
        pr(24, ['mobile'], "## What's new\n- Labelled.", '2026-12-02T04:00:00Z'),
      ],
      files: {
        20: ['mobile/src/app/expense.tsx', 'src/server/x.ts'],
        21: ['mobile/scripts/release/draft.mjs', '.github/workflows/mobile-release.yml'],
        22: ['mobile/RELEASING.md'],
        23: ['src/pages/index.tsx'],
      },
    });
    await collect({ github, context, core: logged });
    const [, created] = calls.find(([kind]) => 'create' === kind);
    assert.equal(created.body, `- Save explains what's missing.\n- Labelled.\n\n${marker('mobile-v1.0.4', [20, 24])}\n`);
    assert.ok(logs.includes('Added #20: touches mobile/ but had no "mobile" label.'), logs.join('\n'));
    assert.ok(logs.includes('Skipped #21, #22, #23: no "mobile" label and no app changes under mobile/.'));
    // The files API is only asked about unlabelled candidates.
    assert.deepEqual(fileLookups.sort(), [20, 21, 22, 23]);
  });

  it('should rebuild from scratch on request', async () => {
    const draft = { id: 7, tag_name: 'mobile-v1.0.4', draft: true, body: 'Edited.\n<!-- mobile-release: included PRs #11 -->' };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core, rebuild: true });
    assert.equal(calls[0][1].body.split('\n\n')[0], '- First.\n- Second.\n- Third.');
  });

  it('should start on the day 1.0.0 went live when there is no mobile-v release yet', async () => {
    const { logs, core: logged } = loggingCore();
    const { github, calls } = mockGithub({
      releases: [],
      prs: [
        pr(5, ['mobile'], "## What's new\n- Old.", '2026-11-27T23:00:00Z'),
        // PR #68 in the real repo: merged late on 1.0.0's launch day, UTC.
        pr(68, ['mobile'], "## What's new\n- Launch day fix.", '2026-11-28T22:38:32Z'),
        pr(69, ['mobile'], "## What's new\n- New.", '2026-12-02T00:00:00Z'),
      ],
    });
    assert.equal(RECONCILE_START, '2026-11-28T00:00:00Z');
    await collect({ github, context, core: logged });
    assert.equal(calls[0][1].tag_name, 'mobile-v1.0.1');
    assert.equal(calls[0][1].body, `- Launch day fix.\n- New.\n\n${marker('mobile-v1.0.1', [68, 69])}\n`);
    assert.ok(logs.includes('Added #68: labelled "mobile".'), logs.join('\n'));
    assert.ok(logs.includes('Skipped #5: merged before 2026-11-28T00:00:00Z.'));
  });

  it('should give a reason for every skipped PR', async () => {
    const since = '2026-12-01T00:00:00Z';
    const { add, skipped } = await classifyPrs(prs, since, new Set([11]), async () => ['src/a.ts']);
    assert.deepEqual(
      add.map((p) => [p.number, p.via]),
      [
        [12, 'label'],
        [14, 'label'],
      ],
    );
    assert.deepEqual(skipped, [
      { number: 10, reason: 'merged before 2026-12-01T00:00:00Z' },
      { number: 11, reason: 'already in the draft' },
      { number: 13, reason: 'no "mobile" label and no app changes under mobile/' },
      { number: 15, reason: 'not merged' },
    ]);
  });
});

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

  it('should publish an update when both fingerprints match the store builds', () => {
    const decision = decideRelease({ local: same, builds });
    assert.equal(decision.mode, 'update');
    assert.match(decision.reasons.join(' '), /iOS: same native code as the store build 1\.0\.2 \(11\)/);
  });

  it('should build when either platform changed native code', () => {
    const decision = decideRelease({ local: { ...same, ANDROID: 'fp-new' }, builds });
    assert.equal(decision.mode, 'build');
    assert.deepEqual(decision.reasons, [
      'Android: the native code changed since the store build 1.0.2 (11) (fingerprint fp-android -> fp-new).',
    ]);
  });

  it('should build when forced, even with matching fingerprints', () => {
    assert.equal(decideRelease({ force: true, local: same, builds }).mode, 'build');
  });

  it('should build when a store build predates expo-updates (no runtime version)', () => {
    const old = latestStoreBuilds([
      build('IOS', { runtime: null, updateChannel: null }),
      build('ANDROID', { runtime: undefined }),
    ]);
    const decision = decideRelease({ local: same, builds: old });
    assert.equal(decision.mode, 'build');
    assert.match(decision.reasons[0], /iOS: the store build 1\.0\.2 \(11\) predates over-the-air updates/);
  });

  it('should build when a fingerprint is missing or there is no store build', () => {
    assert.equal(decideRelease({ local: { IOS: 'fp-ios', ANDROID: '' }, builds }).mode, 'build');
    const onlyIos = latestStoreBuilds([build('IOS')]);
    assert.match(
      decideRelease({ local: same, builds: onlyIos }).reasons.join(),
      /Android: there is no finished production store build/,
    );
  });

  it('should build when the store build is on another channel', () => {
    const other = latestStoreBuilds([
      build('IOS', { updateChannel: { name: 'preview' } }),
      build('ANDROID'),
    ]);
    assert.match(decideRelease({ local: same, builds: other }).reasons[0], /isn't on the "production"/);
  });

  it('should compare with the newest finished production store build per platform', () => {
    const latest = latestStoreBuilds([
      build('IOS', { id: 'old', createdAt: '2026-11-01T00:00:00Z', runtime: { version: 'fp-old' } }),
      build('IOS', { id: 'new', createdAt: '2026-12-02T00:00:00Z' }),
      build('IOS', { id: 'errored', status: 'ERRORED', createdAt: '2026-12-03T00:00:00Z' }),
      build('IOS', { id: 'internal', distribution: 'INTERNAL', createdAt: '2026-12-03T00:00:00Z' }),
      build('IOS', { id: 'preview', buildProfile: 'preview', createdAt: '2026-12-03T00:00:00Z' }),
      build('ANDROID'),
    ]);
    assert.equal(latest.IOS.id, 'new');
    assert.equal(latest.ANDROID.id, 'ANDROID-1');
    assert.deepEqual(latestStoreBuilds(null), {});
  });

  it('should read the runtime version and channel in either JSON shape', () => {
    const flat = latestStoreBuilds([
      build('IOS', { runtime: undefined, updateChannel: undefined, runtimeVersion: 'fp-ios', channel: 'production' }),
      build('ANDROID'),
    ]);
    assert.equal(decideRelease({ local: same, builds: flat }).mode, 'update');
  });

  it('should not look anything up for a forced store build, even with no fingerprints or builds', () => {
    const readFile = () => assert.fail('read the builds list');
    const decision = decideFromBuildsFile({
      force: true,
      buildsPath: '/nonexistent/builds.json',
      local: { IOS: '', ANDROID: '' },
      readFile,
    });
    assert.deepEqual(decision, {
      mode: 'build',
      reasons: ['A store build was requested (force_store_build).'],
    });
  });

  it('should take the store path when the builds list is missing or broken', () => {
    const enoent = () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };
    [enoent, () => '', () => '{"error":"Unauthorized"}', () => '[{"id":', () => 'null'].forEach(
      (readFile) => {
        const decision = decideFromBuildsFile({ buildsPath: 'builds.json', local: same, readFile });
        assert.equal(decision.mode, 'build');
        assert.match(decision.reasons[0], /Couldn't read the list of EAS store builds/);
      },
    );
    const ok = decideFromBuildsFile({
      buildsPath: 'builds.json',
      local: same,
      readFile: () => JSON.stringify([build('IOS'), build('ANDROID')]),
    });
    assert.equal(ok.mode, 'update');
  });

  it('should answer "build" from the CLI when build:list failed or the file is missing', () => {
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
    assert.match(run(), /^mode=build\nreason=Couldn't read the list of EAS store builds/);
    assert.match(run('--force-store-build'), /^mode=build\nreason=A store build was requested/);
  });

  it('should label the update with the version and the first notes line', () => {
    assert.equal(
      updateMessage('1.0.3', '- Fixes the save button.\n- Faster sync.'),
      '1.0.3: Fixes the save button.',
    );
    assert.equal(updateMessage('1.0.3', '\n\n'), '1.0.3');
    assert.equal([...updateMessage('1.0.3', 'x'.repeat(500))].length, 200);
  });

  it('should give the update the production build profile env', () => {
    const eas = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../eas.json', import.meta.url)), 'utf8'),
    );
    assert.equal(profileEnv(eas).EXPO_PUBLIC_API_URL, 'https://splitpro.app');
    assert.equal(eas.build.production.channel, 'production');
    assert.equal(eas.build.preview.channel, 'preview');
    assert.deepEqual(
      profileEnv({ build: { a: { env: { X: '1', Y: '1' } }, b: { extends: 'a', env: { Y: '2' } } } }, 'b'),
      { X: '1', Y: '2' },
    );
    assert.deepEqual(profileEnv({ build: { a: { extends: 'a' } } }, 'a'), {});
  });
});

describe('mobile-release.yml', () => {
  const workflow = readFileSync(
    fileURLToPath(new URL('../../../.github/workflows/mobile-release.yml', import.meta.url)),
    'utf8',
  );

  it('should run when a mobile-v* release is published', () => {
    assert.match(workflow, /release:\n\s+types: \[published\]/);
    assert.match(workflow, /startsWith\(github\.event\.release\.tag_name, 'mobile-v'\)/);
    assert.match(workflow, /TAG: \$\{\{ inputs\.tag \|\| github\.event\.release\.tag_name \}\}/);
  });

  it('should check any "SplitPro" release, whatever its tag', () => {
    assert.match(workflow, /\|\|\s*startsWith\(github\.event\.release\.name, 'SplitPro '\)\n/);
    assert.doesNotMatch(workflow, /!startsWith\(github\.event\.release\.tag_name, 'v'\)/);
    const check = /- name: Check the tag\n\s+run: \|\n\s+if ! \[\[ "\$TAG" =~ (\S+) \]\]/.exec(workflow);
    assert.ok(check, 'Check the tag step');
    const re = new RegExp(check[1].replace(/\\\./g, '\\.'));
    assert.ok(re.test('mobile-v1.0.1'));
    ['v1.0.1', 'v2.1.7', 'untagged-0a1b2c', 'mobile-v1.0'].forEach((tag) => assert.ok(!re.test(tag), tag));
  });

  it('should release Android to everyone, with no staged rollout', () => {
    const job = workflow.slice(workflow.indexOf('  production-android:'));
    assert.match(job, /play\.mjs production --version "\$VERSION"/);
    assert.doesNotMatch(workflow, /--fraction|userFraction|20%|[Rr]ollout workflow/);
    assert.ok(
      !existsSync(fileURLToPath(new URL('../../../.github/workflows/mobile-rollout.yml', import.meta.url))),
    );
  });

  it('should not cache dependencies, so no post-step can fail the job', () => {
    const setups = workflow.split('uses: actions/setup-node@').slice(1);
    assert.ok(setups.length >= 5);
    setups.forEach((setup) => {
      const block = setup.split('\n      - ')[0];
      assert.match(block, /package-manager-cache: false/);
      assert.doesNotMatch(block, /^\s+cache:/m);
    });
    assert.doesNotMatch(workflow, /cache-dependency-path/);
  });

  it('should ship on publish, with no approval step', () => {
    assert.doesNotMatch(workflow, /approve the|waiting for approval|approve or reject/i);
    assert.match(workflow, /There is no approval step/);
  });

  it('should publish an over-the-air update instead of store builds when the native code is unchanged', () => {
    assert.match(workflow, /force_store_build:\n\s+description: [^\n]+\n\s+type: boolean\n\s+default: false/);
    assert.match(workflow, /eas fingerprint:generate -p "\$platform" --build-profile production/);
    assert.match(workflow, /ota\.mjs decide --builds/);
    const ota = workflow.slice(workflow.indexOf('  ota-update:'), workflow.indexOf('  build-and-test-tracks:'));
    assert.match(ota, /if: needs\.decide\.outputs\.mode == 'update'/);
    assert.match(ota, /eas update --channel production --environment production --platform all/);
    assert.match(ota, /--message "\$MESSAGE" --non-interactive/);
    assert.match(ota, /an update to existing app installs/);
    assert.doesNotMatch(ota, /eas build|eas submit|play\.mjs|appstore\.mjs|gh release edit/);
    const build = workflow.slice(workflow.indexOf('  build-and-test-tracks:'));
    assert.match(build, /^ {2}build-and-test-tracks:\n\s+needs: \[prepare, decide\]\n[^\n]*\n\s+if: [^\n]*needs\.decide\.outputs\.mode != 'update'/);
    // The store jobs hang off the build job, so they're skipped with it.
    ['android-internal', 'production-ios', 'production-android'].forEach((job) => {
      assert.match(workflow, new RegExp(`  ${job}:\\n\\s+needs: \\[[^\\]]*build-and-test-tracks`));
    });
  });

  it('should give the EAS jobs the google-services.json from the secret, never printed', () => {
    ['  decide:', '  ota-update:', '  build-and-test-tracks:'].forEach((name) => {
      const start = workflow.indexOf(name);
      const body = workflow.slice(start).split(/\n {2}[a-z-]+:\n/)[0];
      assert.ok(start > 0, name);
      assert.match(body, /GOOGLE_SERVICES_JSON_CONTENT: \$\{\{ secrets\.GOOGLE_SERVICES_JSON_CONTENT \}\}/, name);
      assert.match(body, /umask 077\n\s+printf '%s' "\$GOOGLE_SERVICES_JSON_CONTENT" > "\$RUNNER_TEMP\/google-services\.json"/, name);
      assert.match(body, /echo "GOOGLE_SERVICES_JSON=\$RUNNER_TEMP\/google-services\.json" >> "\$GITHUB_ENV"/, name);
      assert.match(body, /if: always\(\)\n(\s+working-directory: \.\n)?\s+run: rm -f [^\n]*"\$RUNNER_TEMP\/google-services\.json"/, name);
      assert.doesNotMatch(body, /cat "\$RUNNER_TEMP\/google-services|echo "\$GOOGLE_SERVICES_JSON_CONTENT|set -x/, name);
    });
  });

  it('should fall back to store builds when the update check fails, and skip lookups when forced', () => {
    const decide = workflow.slice(workflow.indexOf('  decide:'), workflow.indexOf('  ota-update:'));
    assert.match(decide, /mode: \$\{\{ steps\.decide\.outputs\.mode \|\| 'build' \}\}/);
    assert.match(decide, /\|\| printf 'mode=build\\nreason=%s\\n'/);
    assert.match(decide, /rm -f "\$RUNNER_TEMP\/builds\.json"/);
    ['Install', 'google-services.json', 'Fingerprint of this release', 'Latest production store builds'].forEach(
      (step) => {
        assert.match(
          decide,
          new RegExp(`- name: ${step.replace(/\./g, '\\.')}\\n(\\s+id: [\\w-]+\\n)?\\s+if: env\\.FORCE_STORE_BUILD != 'true'\\n\\s+continue-on-error: true`),
          step,
        );
      },
    );
    const forced = decide.indexOf('if [ "$FORCE_STORE_BUILD" = true ]; then');
    assert.ok(forced > 0 && forced < decide.indexOf('node mobile/scripts/release/ota.mjs decide'));
    assert.match(
      workflow,
      /build-and-test-tracks:\n\s+needs: \[prepare, decide\]\n\s+# [^\n]+\n\s+if: \$\{\{ !cancelled\(\) && needs\.prepare\.result == 'success' && needs\.decide\.outputs\.mode != 'update' \}\}/,
    );
  });

  it('should take the version from the tag and reject other tags', () => {
    assert.match(workflow, /versionFromTag\(process\.env\.TAG\)/);
    assert.match(workflow, /\^mobile-v\[0-9\]\+/);
    assert.equal(versionFromTag('mobile-v1.0.1'), '1.0.1');
    assert.throws(() => versionFromTag('untagged-0a1b2c'), /not a mobile release tag/);
  });
});

/** A fake App Store Connect client: routes are `METHOD path-prefix` -> handler(body). */
const fakeAsc = (routes) => {
  const calls = [];
  const handle = (method) => async (path, body) => {
    calls.push(`${method} ${path}`);
    const key = Object.keys(routes)
      .filter((k) => k.startsWith(`${method} `) && path.startsWith(k.slice(method.length + 1)))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) {
      return 'GET' === method ? { data: [] } : { data: { id: 'new' } };
    }
    return routes[key](body);
  };
  return {
    calls,
    asc: { get: handle('GET'), post: handle('POST'), patch: handle('PATCH'), delete: handle('DELETE') },
  };
};

const conflict = () => {
  const error = new Error('HTTP 409');
  error.status = 409;
  throw error;
};

describe('App Store submit', () => {
  const version = (id, versionString, appVersionState) => ({
    id,
    attributes: { versionString, appVersionState },
  });
  const args = { version: '1.0.1', buildNumber: '9', notes: 'n', timeoutMinutes: 1, dryRun: true };
  const base = (versions, extra = {}) => ({
    'GET /v1/apps/': () => ({ data: versions }),
    'GET /v1/builds?': () => ({ data: [{ id: 'b9', attributes: { processingState: 'VALID' } }] }),
    ...extra,
  });

  it('should resume a version waiting in an unsent review submission', async () => {
    const { asc, calls } = fakeAsc(
      base([version('v1', '1.0.1', 'READY_FOR_REVIEW')], {
        'GET /v1/appStoreVersions/v1/relationships/build': () => ({ data: { id: 'b9' } }),
        'GET /v1/reviewSubmissions?': () => ({ data: [{ id: 's1' }] }),
        'GET /v1/reviewSubmissions/s1/items': () => ({ data: [] }),
      }),
    );
    assert.equal(await submit(asc, args), 'submitted');
    assert.ok(!calls.some((c) => c.startsWith('POST /v1/appStoreVersions')), 'no new version');
    assert.ok(!calls.includes('PATCH /v1/appStoreVersions/v1/relationships/build'), 'build already attached');
    assert.ok(!calls.includes('POST /v1/reviewSubmissions'), 'reuses the open submission');
    assert.ok(calls.includes('POST /v1/reviewSubmissionItems'));
    assert.equal(calls.at(-1), 'PATCH /v1/reviewSubmissions/s1');
  });

  it('should not add the version twice to the open submission', async () => {
    const { asc, calls } = fakeAsc(
      base([version('v1', '1.0.1', 'READY_FOR_REVIEW')], {
        'GET /v1/reviewSubmissions?': () => ({ data: [{ id: 's1' }] }),
        'GET /v1/reviewSubmissions/s1/items': () => ({
          data: [{ relationships: { appStoreVersion: { data: { id: 'v1' } } } }],
        }),
      }),
    );
    await submit(asc, args);
    assert.ok(!calls.includes('POST /v1/reviewSubmissionItems'));
  });

  it('should skip versions already sent to Apple', async () => {
    for (const state of ['WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE', 'READY_FOR_SALE']) {
      const { asc, calls } = fakeAsc(base([version('v1', '1.0.1', state)]));
      assert.equal(await submit(asc, args), 'done');
      assert.equal(calls.length, 1);
    }
  });

  it('should fail on states it does not know', () => {
    assert.throws(
      () => planVersion([version('v1', '1.0.1', 'WAITING_FOR_EXPORT_COMPLIANCE')], '1.0.1'),
      /doesn't handle/,
    );
    assert.throws(
      () => planVersion([version('v0', '1.0.0', 'READY_FOR_REVIEW')], '1.0.1'),
      /unsent review submission/,
    );
  });

  it('should accept a 409 only when the re-read confirms it', async () => {
    const sent = fakeAsc(
      base([version('v1', '1.0.1', 'PREPARE_FOR_SUBMISSION')], {
        'GET /v1/reviewSubmissions?': () => ({ data: [{ id: 's1' }] }),
        'GET /v1/reviewSubmissions/s1/items': () => ({ data: [] }),
        'PATCH /v1/reviewSubmissions/s1': conflict,
        'GET /v1/reviewSubmissions/s1': () => ({ data: { attributes: { state: 'WAITING_FOR_REVIEW' } } }),
      }),
    );
    assert.equal(await submit(sent.asc, args), 'submitted');

    const notSent = fakeAsc(
      base([version('v1', '1.0.1', 'PREPARE_FOR_SUBMISSION')], {
        'GET /v1/reviewSubmissions?': () => ({ data: [{ id: 's1' }] }),
        'GET /v1/reviewSubmissions/s1/items': () => ({ data: [] }),
        'PATCH /v1/reviewSubmissions/s1': conflict,
        'GET /v1/reviewSubmissions/s1': () => ({ data: { attributes: { state: 'READY_FOR_REVIEW' } } }),
      }),
    );
    await assert.rejects(submit(notSent.asc, args), /conflict and isn't done/);

    const itemMissing = fakeAsc(
      base([version('v1', '1.0.1', 'PREPARE_FOR_SUBMISSION')], {
        'GET /v1/reviewSubmissions?': () => ({ data: [{ id: 's1' }] }),
        'POST /v1/reviewSubmissionItems': conflict,
      }),
    );
    await assert.rejects(submit(itemMissing.asc, args), /Adding the version.*isn't done/);
  });

  it('should rethrow errors other than 409', async () => {
    const error = Object.assign(new Error('boom'), { status: 500 });
    await assert.rejects(
      writeOrVerify(() => Promise.reject(error), async () => true, 'x'),
      /boom/,
    );
  });
});

describe('error logging', () => {
  it('should keep only documented error fields', () => {
    assert.equal(
      describeError(JSON.stringify({ errors: [{ code: 'ENTITY_ERROR', title: 'Bad', detail: 'Nope', meta: { x: 1 } }] })),
      'ENTITY_ERROR: Bad: Nope',
    );
    assert.equal(
      describeError(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'No.', details: [1] } })),
      'PERMISSION_DENIED: No.',
    );
    assert.equal(describeError('<html>raw</html>'), '');
  });

  it('should redact tokens and keys', () => {
    const jwt = 'eyJhbGciOiJFUzI1NiJ9.eyJpc3MiOiJ4eHh4eHgifQ.c2lnbmF0dXJlc2lnbmF0dXJl';
    const out = redact(`bad ${jwt} ya29.a0AfB_token -----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY----- ${'A'.repeat(50)}`);
    assert.ok(!/eyJ|ya29|BEGIN|AAAAAAAAAA/.test(out), out);
    assert.equal(
      describeError(JSON.stringify({ error: { status: 'UNAUTHENTICATED', message: `token ${jwt} expired` } })),
      'UNAUTHENTICATED: token [redacted] expired',
    );
  });
});
