import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, it } from 'node:test';

import { signJwt } from './api.mjs';
import { createVersionBody, planVersion } from './appstore.mjs';
import {
  addToDraft,
  extractWhatsNew,
  nextVersion,
  parseDraft,
  storeNotes,
  validateNotes,
  versionFromTag,
} from './notes.mjs';
import { internalTrack, parseFraction, productionTrack, rolloutTrack } from './play.mjs';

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
  it('should build the internal and staged production releases', () => {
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
    const prod = productionTrack({ version: '1.0.1', versionCode: '9', notes: 'n', fraction: 0.2 });
    assert.equal(prod.releases[0].status, 'inProgress');
    assert.equal(prod.releases[0].userFraction, 0.2);
  });

  it('should raise or complete a staged rollout', () => {
    const track = {
      track: 'production',
      releases: [
        { name: '1.0.0 (4)', versionCodes: ['4'], status: 'completed' },
        { name: '1.0.1 (9)', versionCodes: ['9'], status: 'inProgress', userFraction: 0.2 },
      ],
    };
    assert.deepEqual(rolloutTrack(track, 0.5).track.releases[1], {
      name: '1.0.1 (9)',
      versionCodes: ['9'],
      status: 'inProgress',
      userFraction: 0.5,
    });
    assert.deepEqual(rolloutTrack(track, 1).track.releases, [
      { name: '1.0.1 (9)', versionCodes: ['9'], status: 'completed' },
    ]);
    assert.throws(() => rolloutTrack({ releases: [track.releases[0]] }, 1), /no staged/);
  });

  it('should validate fractions', () => {
    assert.equal(parseFraction('0.5'), 0.5);
    assert.throws(() => parseFraction('0'));
    assert.throws(() => parseFraction('1.5'));
    assert.throws(() => parseFraction('abc'));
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

describe('collect (draft release)', () => {
  const mockGithub = ({ releases, prs, commitPrs = [] }) => {
    const calls = [];
    const rest = {
      repos: {
        listReleases: 'listReleases',
        listPullRequestsAssociatedWithCommit: async () => ({ data: commitPrs }),
        createRelease: async (args) => {
          calls.push(['create', args]);
          return { data: { name: args.name, html_url: 'u' } };
        },
        updateRelease: async (args) => {
          calls.push(['update', args]);
          return { data: { name: 'SplitPro x', html_url: 'u' } };
        },
      },
      pulls: { list: 'pulls.list' },
    };
    const paginate = async (fn, _args, map) =>
      'listReleases' === fn ? releases : map ? map({ data: prs }, () => {}) : prs;
    return { github: { rest, paginate }, calls };
  };
  const core = {
    info: () => {},
    summary: new Proxy({}, { get: (_t, key, proxy) => ('write' === key ? async () => {} : () => proxy) }),
  };
  const context = { repo: { owner: 'o', repo: 'r' }, sha: 'abc' };
  const pr = (number, labels, body, merged_at = '2026-11-29T00:00:00Z') => ({
    number,
    body,
    merged_at,
    updated_at: merged_at,
    base: { ref: 'main' },
    labels: labels.map((name) => ({ name })),
  });
  const published = { tag_name: 'mobile-v1.0.3', draft: false, published_at: '2026-11-01T00:00:00Z' };

  it('should create the next draft for a merged mobile PR', async () => {
    const { collect } = await import('./draft.mjs');
    const { github, calls } = mockGithub({
      releases: [published],
      commitPrs: [pr(7, ['mobile'], "## What's new\n- Faster sync.")],
    });
    await collect({ github, context, core });
    assert.equal(calls[0][0], 'create');
    assert.equal(calls[0][1].tag_name, 'mobile-v1.0.4');
    assert.equal(calls[0][1].name, 'SplitPro 1.0.4');
    assert.equal(calls[0][1].draft, true);
    assert.equal(calls[0][1].body, '- Faster sync.\n\n<!-- mobile-release: included PRs #7 -->\n');
  });

  it('should append to the existing draft and ignore unlabelled PRs', async () => {
    const { collect } = await import('./draft.mjs');
    const draft = { id: 1, tag_name: 'mobile-v1.1.0', draft: true, body: '- A.\n\n<!-- mobile-release: included PRs #1 -->' };
    const labelled = mockGithub({
      releases: [published, draft],
      commitPrs: [pr(8, ['mobile'], "## What's new\n- B.")],
    });
    await collect({ github: labelled.github, context, core });
    assert.deepEqual(labelled.calls[0][1].body, '- A.\n- B.\n\n<!-- mobile-release: included PRs #1, #8 -->\n');

    const unlabelled = mockGithub({ releases: [draft], commitPrs: [pr(9, [], "## What's new\n- C.")] });
    await collect({ github: unlabelled.github, context, core });
    assert.equal(unlabelled.calls.length, 0);
  });

  it('should rebuild from mobile PRs merged since the last release', async () => {
    const { collect } = await import('./draft.mjs');
    const draft = { id: 1, tag_name: 'mobile-v1.0.4', draft: true, body: '- Stale.' };
    const { github, calls } = mockGithub({
      releases: [published, draft],
      prs: [
        pr(12, ['mobile'], "## What's new\n- Second.", '2026-11-20T00:00:00Z'),
        pr(11, ['mobile'], "## What's new\n- First.", '2026-11-10T00:00:00Z'),
        pr(10, ['mobile'], "## What's new\n- Already shipped.", '2026-10-10T00:00:00Z'),
        pr(13, [], "## What's new\n- Server only.", '2026-11-21T00:00:00Z'),
      ],
    });
    await collect({ github, context, core, rebuild: true });
    assert.equal(calls[0][0], 'update');
    assert.equal(calls[0][1].body, '- First.\n- Second.\n\n<!-- mobile-release: included PRs #11, #12 -->\n');
  });
});
