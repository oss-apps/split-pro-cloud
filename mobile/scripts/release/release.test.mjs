import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, it } from 'node:test';

import { describeError, redact, signJwt } from './api.mjs';
import { createVersionBody, planVersion, submit, writeOrVerify } from './appstore.mjs';
import { classifyPrs, collect, RECONCILE_START } from './draft.mjs';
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


describe('collect (draft release reconcile)', () => {
  const pr = (number, labels, body, merged_at) => ({
    number,
    body,
    merged_at,
    updated_at: merged_at,
    labels: labels.map((name) => ({ name })),
  });
  const mockGithub = ({ releases, prs }) => {
    const calls = [];
    const rest = {
      repos: {
        listReleases: 'listReleases',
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
      'listReleases' === fn ? releases : map({ data: prs }, () => {});
    return { github: { rest, paginate }, calls };
  };
  const core = {
    info: () => {},
    summary: new Proxy({}, { get: (_t, key, proxy) => ('write' === key ? async () => {} : () => proxy) }),
  };
  const context = { repo: { owner: 'o', repo: 'r' } };
  const published = { tag_name: 'mobile-v1.0.3', draft: false, published_at: '2026-12-01T00:00:00Z' };
  const prs = [
    pr(14, ['mobile'], "## What's new\n- Third.", '2026-12-04T00:00:00Z'),
    pr(12, ['mobile'], "## What's new\n- Second.", '2026-12-03T00:00:00Z'),
    pr(11, ['mobile'], "## What's new\n- First.", '2026-12-02T00:00:00Z'),
    pr(10, ['mobile'], "## What's new\n- Already shipped.", '2026-11-30T00:00:00Z'),
    pr(13, [], "## What's new\n- Server only.", '2026-12-03T12:00:00Z'),
    pr(15, ['mobile'], null, null),
  ];

  it('should create the next draft from every mobile PR since the last release, in merge order', async () => {
    const { github, calls } = mockGithub({ releases: [published], prs });
    await collect({ github, context, core });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'create');
    assert.equal(calls[0][1].tag_name, 'mobile-v1.0.4');
    assert.equal(calls[0][1].name, 'SplitPro 1.0.4');
    assert.equal(calls[0][1].draft, true);
    assert.equal(
      calls[0][1].body,
      '- First.\n- Second.\n- Third.\n\n<!-- mobile-release: included PRs #11, #12, #14 -->\n',
    );
  });

  it('should add only PRs the draft is missing and keep edited wording', async () => {
    // #12 was dropped (e.g. a replaced pending run); #11 and #14 are in, #11 reworded by hand.
    const draft = {
      id: 1,
      tag_name: 'mobile-v1.1.0',
      draft: true,
      body: 'Opening the app is quicker.\n- Third.\n\n<!-- mobile-release: included PRs #11, #14 -->',
    };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core });
    assert.equal(calls[0][0], 'update');
    assert.equal(
      calls[0][1].body,
      'Opening the app is quicker.\n- Third.\n- Second.\n\n<!-- mobile-release: included PRs #11, #12, #14 -->\n',
    );
  });

  it('should leave an up-to-date draft alone', async () => {
    const draft = {
      id: 1,
      tag_name: 'mobile-v1.0.4',
      draft: true,
      body: 'x\n<!-- mobile-release: included PRs #11, #12, #14 -->',
    };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core });
    assert.equal(calls.length, 0);
  });

  it('should rebuild from scratch on request', async () => {
    const draft = { id: 1, tag_name: 'mobile-v1.0.4', draft: true, body: 'Edited.\n<!-- mobile-release: included PRs #11 -->' };
    const { github, calls } = mockGithub({ releases: [published, draft], prs });
    await collect({ github, context, core, rebuild: true });
    assert.equal(calls[0][1].body.split('\n\n')[0], '- First.\n- Second.\n- Third.');
  });

  it('should start on the day 1.0.0 went live when there is no mobile-v release yet', async () => {
    const logs = [];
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
    await collect({ github, context, core: { ...core, info: (line) => logs.push(line) } });
    assert.equal(calls[0][1].tag_name, 'mobile-v1.0.1');
    assert.equal(
      calls[0][1].body,
      '- Launch day fix.\n- New.\n\n<!-- mobile-release: included PRs #68, #69 -->\n',
    );
    assert.ok(logs.includes('To add: #68, #69.'), logs.join('\n'));
    assert.ok(
      logs.includes('Skipped #5: merged 2026-11-27T23:00:00Z, before 2026-11-28T00:00:00Z.'),
      logs.join('\n'),
    );
  });

  it('should give a reason for every skipped PR', () => {
    const since = '2026-12-01T00:00:00Z';
    const { add, skipped } = classifyPrs(prs, since, new Set([11]));
    assert.deepEqual(
      add.map((p) => p.number),
      [12, 14],
    );
    assert.deepEqual(skipped, [
      { number: 10, reason: 'merged 2026-11-30T00:00:00Z, before 2026-12-01T00:00:00Z' },
      { number: 11, reason: 'already in the draft' },
      { number: 13, reason: 'no "mobile" label' },
      { number: 15, reason: 'not merged' },
    ]);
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
