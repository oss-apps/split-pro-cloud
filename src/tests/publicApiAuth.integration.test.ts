/**
 * Sign-in for apps: a refresh token used twice (replayed later, or raced) ends the whole connection;
 * apps can only register or use redirect URIs we allow; the reviewer password signs in the one
 * demo account and nobody else.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { type NextApiRequest, type NextApiResponse } from 'next';

import { setupPublicApi } from './helpers/publicApi';

void test('OAuth and reviewer sign-in', { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const api = await setupPublicApi();
  const { db, env } = api;
  const [
    authorization,
    { handleOAuthEndpoint, handleWellKnown },
    { hashReviewerPassword },
    reviewerRoute,
    { handleMcpRequest },
  ] = await Promise.all([
    import('~/server/api/public/oauth/authorization'),
    import('~/server/api/public/oauth/endpoints'),
    import('~/server/reviewerPassword'),
    import('~/pages/api/reviewer-login'),
    import('~/server/api/public/mcp'),
  ]);
  const ana = await api.makeUser('Ana');
  const oauth = async (
    endpoint: string,
    body: Record<string, unknown>,
    type: 'form' | 'json' = 'form',
  ) => {
    const res = await handleOAuthEndpoint(
      new Request(`https://splitpro.test/api/oauth/${endpoint}`, {
        method: 'POST',
        headers: {
          'content-type':
            'form' === type ? 'application/x-www-form-urlencoded' : 'application/json',
        },
        body:
          'form' === type
            ? new URLSearchParams(body as Record<string, string>).toString()
            : JSON.stringify(body),
      }),
      endpoint,
    );
    return { status: res.status, body: (await res.json()) as Record<string, string> };
  };

  // Redirect URIs: only loopback and the known connector callbacks can be registered, and a
  // client is never sent anywhere it didn't register
  for (const uri of [
    'https://evil.example/callback',
    'cursor://anysphere/callback',
    'http://evil.example/cb',
  ]) {
    assert.equal(
      (await oauth('register', { client_name: 'x', redirect_uris: [uri] }, 'json')).status,
      400,
      uri,
    );
  }
  const registered = await oauth(
    'register',
    { client_name: 'Agent', redirect_uris: ['http://127.0.0.1/callback'] },
    'json',
  );
  assert.equal(registered.status, 201);
  const clientId = registered.body.client_id!;
  const redirectUri = 'http://127.0.0.1:4100/callback';
  const verifier = randomBytes(32).toString('base64url');
  const params = (extra: Record<string, string> = {}) =>
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      ...extra,
    });
  assert.equal(
    (
      await authorization.checkAuthorizationRequest(
        params({ redirect_uri: 'https://evil.example/cb' }),
      )
    ).kind,
    'show_error',
  );

  /** A new connection's tokens, as after the user allows it on the consent screen. */
  const connect = async (extra: Record<string, string> = {}) => {
    const check = await authorization.checkAuthorizationRequest(params(extra));
    assert.equal(check.kind, 'ok');
    const consent = authorization.signConsent(
      (check as { request: Parameters<typeof authorization.signConsent>[0] }).request,
      ana.id,
    );
    const back = new URL(
      await authorization.decideAuthorization({
        consent,
        userId: ana.id,
        approve: true,
        allowWrite: true,
      }),
    );
    return (
      await oauth('token', {
        grant_type: 'authorization_code',
        code: back.searchParams.get('code')!,
        code_verifier: verifier,
        client_id: clientId,
        redirect_uri: redirectUri,
      })
    ).body;
  };
  const refresh = (token: string | undefined) =>
    oauth('token', { grant_type: 'refresh_token', refresh_token: token!, client_id: clientId });
  const works = async (access: string | undefined) =>
    200 === (await api.callTool(access!, 'me', {})).status;

  // A refresh token replayed after two rotations ends the connection, newest tokens included
  const t1 = await connect();
  const t2 = (await refresh(t1.refresh_token)).body;
  const t3 = (await refresh(t2.refresh_token)).body;
  assert.ok(await works(t3.access_token));
  assert.equal((await refresh(t1.refresh_token)).body.error, 'invalid_grant');
  assert.equal(await works(t3.access_token), false);
  assert.equal((await refresh(t3.refresh_token)).body.error, 'invalid_grant');

  // Two refreshes racing with one token: never two live token chains
  for (let round = 0; round < 5; round++) {
    const start = await connect();
    const results = await Promise.all([refresh(start.refresh_token), refresh(start.refresh_token)]);
    for (const result of results.filter((r) => 200 === r.status)) {
      assert.equal(await works(result.body.access_token), false);
      assert.equal((await refresh(result.body.refresh_token)).body.error, 'invalid_grant');
    }
  }

  // The MCP host's root is a resource of its own: discovery there describes it, its tokens (asked
  // for with or without a trailing slash) work there, and /mcp on that host is still its own
  const root = 'https://mcp.splitpro.test';
  const callRoot = async (token?: string) =>
    handleMcpRequest(
      new Request(`${root}/`, {
        method: 'POST',
        headers: {
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
      '/',
    );
  assert.match(
    (await callRoot()).headers.get('www-authenticate') ?? '',
    /resource_metadata="https:\/\/mcp\.splitpro\.test\/\.well-known\/oauth-protected-resource"/,
  );
  const metadataFor = async (path: string) =>
    (
      (await (await handleWellKnown(new Request(`${root}/.well-known/${path}`), path)).json()) as {
        resource: string;
      }
    ).resource;
  assert.equal(await metadataFor('oauth-protected-resource'), root);
  assert.equal(await metadataFor('oauth-protected-resource/mcp'), `${root}/mcp`);
  for (const resource of [root, `${root}/`]) {
    const check = await authorization.checkAuthorizationRequest(params({ resource }));
    assert.equal((check as { request?: { resource: string } }).request?.resource, root);
  }
  assert.equal(
    (await callRoot((await connect({ resource: `${root}/` })).access_token)).status,
    200,
  );

  // The reviewer password signs in the demo account only
  const reviewer = await api.makeUser('Reviewer');
  const other = await api.makeUser('Someone');
  const password = 'a long reviewer password, more than 24 characters';
  env.REVIEWER_LOGIN_EMAIL = reviewer.email!;
  env.REVIEWER_LOGIN_PASSWORD_HASH = await hashReviewerPassword(password);
  await db.rateLimit.deleteMany({ where: { key: { startsWith: 'reviewer-login:' } } });
  const signIn = async (email: string, pass: string, ip: string) => {
    const res = { cookie: undefined as string | undefined, location: '' };
    await reviewerRoute.default(
      {
        method: 'POST',
        body: { email, password: pass },
        headers: { 'cf-connecting-ip': ip },
        socket: {},
      } as unknown as NextApiRequest,
      {
        setHeader: (name: string, value: string) =>
          (res.cookie = 'set-cookie' === name ? value : res.cookie),
        status: () => ({ end: () => undefined }),
        redirect: (_: number, url: string) => (res.location = url),
      } as unknown as NextApiResponse,
    );
    return res;
  };
  assert.equal(
    (await signIn(other.email!, password, '192.0.2.1')).cookie,
    undefined,
    'another account, the right password',
  );
  assert.equal(
    (await signIn(reviewer.email!, 'not the password, but long enough', '192.0.2.2')).cookie,
    undefined,
  );
  assert.equal(await db.session.count({ where: { userId: other.id } }), 0);
  assert.ok((await signIn(reviewer.email!, password, '192.0.2.3')).cookie);
  assert.equal(await db.session.count({ where: { userId: reviewer.id } }), 1);
});
