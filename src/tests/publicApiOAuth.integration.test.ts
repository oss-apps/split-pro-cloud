/**
 * OAuth for MCP clients, end to end against a real database: discovery on both hosts, dynamic
 * registration and client ID metadata documents, the consent decision, PKCE, refresh rotation and
 * reuse, revocation, scopes, and a full connection with the official SDK client that then lists
 * tools and adds an expense labelled with the app's name.
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { type ApiExpense } from '~/server/api/public/serialize';
import { setupPublicApi } from './helpers/publicApi';

const databaseUrl = process.env.TEST_DATABASE_URL;

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

type Json = Record<string, unknown>;

void test('OAuth for MCP clients', { skip: !databaseUrl }, async (t) => {
  const api = await setupPublicApi();
  const { db, makeUser, befriend } = api;
  const [{ handleWellKnown, handleOAuthEndpoint }, authorization, mcp, client, safeFetch, tokens] = await Promise.all([
    import('~/server/api/public/oauth/endpoints'),
    import('~/server/api/public/oauth/authorization'),
    import('~/server/api/public/mcp'),
    import('@modelcontextprotocol/client'),
    import('~/server/api/public/oauth/safeFetch'),
    import('~/server/api/public/oauth/tokens'),
  ]);
  // Registration is limited per address; earlier runs in this database count too.
  await db.rateLimit.deleteMany({ where: { key: { startsWith: 'oauth-' } } });
  const [ana, ben] = await Promise.all(['Ana', 'Ben'].map(makeUser));
  await befriend(ana!.id, ben!.id);

  /** Routes a fetch to the handler that serves that path, as the deployed app does. */
  const serve = async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const { pathname } = new URL(request.url);
    if ('/mcp' === pathname) {
      return mcp.handleMcpRequest(request);
    }
    if (pathname.startsWith('/.well-known/')) {
      return handleWellKnown(request, pathname.slice('/.well-known/'.length));
    }
    if (pathname.startsWith('/api/oauth/')) {
      return handleOAuthEndpoint(request, pathname.slice('/api/oauth/'.length));
    }
    return new Response('Not found', { status: 404 });
  };
  const post = async (path: string, body: Record<string, string>) => {
    const res = await serve(`https://splitpro.test${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };
  const register = async (redirectUris: string[], extra: Json = {}) => {
    const res = await serve('https://splitpro.test/api/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Test Agent', redirect_uris: redirectUris, ...extra }),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };

  /** Runs the authorization step as `userId` would on the consent screen. */
  const authorize = async (
    params: Record<string, string>,
    userId: number,
    { approve = true, allowWrite = true }: { approve?: boolean; allowWrite?: boolean } = {},
  ) => {
    const check = await authorization.checkAuthorizationRequest(new URLSearchParams(params));
    assert.equal(check.kind, 'ok', JSON.stringify(check));
    if ('ok' !== check.kind) {
      throw new Error('unreachable');
    }
    const consent = authorization.signConsent(check.request, userId);
    return new URL(await authorization.decideAuthorization({ consent, userId, approve, allowWrite }));
  };

  await t.test('discovery: each host describes itself, one issuer', async () => {
    for (const [origin, resource] of [
      ['https://splitpro.test', 'https://splitpro.test/mcp'],
      ['https://mcp.splitpro.test', 'https://mcp.splitpro.test/mcp'],
    ]) {
      for (const path of ['oauth-protected-resource/mcp', 'oauth-protected-resource']) {
        const res = await serve(`${origin}/.well-known/${path}`);
        assert.equal(res.status, 200, `${origin} ${path}`);
        assert.equal(res.headers.get('access-control-allow-origin'), '*');
        const doc = (await res.json()) as Json;
        assert.equal(doc.resource, resource);
        assert.deepEqual(doc.authorization_servers, ['https://splitpro.test']);
        assert.deepEqual(doc.scopes_supported, ['splitpro.read', 'splitpro.write']);
      }
      // The 401 points at the metadata of the host the client used
      const unauthenticated = await serve(`${origin}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      assert.equal(unauthenticated.status, 401);
      assert.equal(
        unauthenticated.headers.get('www-authenticate'),
        `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="splitpro.read splitpro.write"`,
      );
    }

    const as = (await (await serve('https://splitpro.test/.well-known/oauth-authorization-server')).json()) as Json;
    assert.equal(as.issuer, 'https://splitpro.test');
    assert.equal(as.authorization_endpoint, 'https://splitpro.test/oauth/authorize');
    assert.equal(as.token_endpoint, 'https://splitpro.test/api/oauth/token');
    assert.equal(as.registration_endpoint, 'https://splitpro.test/api/oauth/register');
    assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(as.token_endpoint_auth_methods_supported, ['none']);
    assert.equal(as.client_id_metadata_document_supported, true);
    assert.equal(as.authorization_response_iss_parameter_supported, true);
    assert.deepEqual(as.scopes_supported, ['splitpro.read', 'splitpro.write', 'offline_access']);
    // Metadata is only served from the issuer's own host (RFC 8414)
    assert.equal((await serve('https://mcp.splitpro.test/.well-known/oauth-authorization-server')).status, 404);
  });

  await t.test('domain verification files follow their settings', async () => {
    assert.equal((await serve('https://splitpro.test/.well-known/openai-apps-challenge')).status, 404);
    assert.equal((await serve('https://splitpro.test/.well-known/mcp-registry-auth')).status, 404);
    api.env.OPENAI_APPS_CHALLENGE = 'openai-token-123';
    api.env.MCP_REGISTRY_AUTH = 'v=MCPv1; k=ed25519; p=abc';
    try {
      const openai = await serve('https://mcp.splitpro.test/.well-known/openai-apps-challenge');
      assert.equal(await openai.text(), 'openai-token-123');
      assert.match(openai.headers.get('content-type') ?? '', /^text\/plain/);
      assert.equal(await (await serve('https://splitpro.test/.well-known/mcp-registry-auth')).text(), 'v=MCPv1; k=ed25519; p=abc');
    } finally {
      api.env.OPENAI_APPS_CHALLENGE = undefined;
      api.env.MCP_REGISTRY_AUTH = undefined;
    }
  });

  await t.test('dynamic registration accepts only allowed redirects and public clients', async () => {
    for (const uris of [
      ['http://127.0.0.1:53121/callback'],
      ['http://localhost/oauth/callback'],
      ['https://claude.ai/api/mcp/auth_callback'],
      ['https://chatgpt.com/connector_platform_oauth_redirect'],
    ]) {
      const res = await register(uris);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.match(String(res.body.client_id), /^spc_/);
      assert.equal(res.body.token_endpoint_auth_method, 'none');
    }
    for (const [uris, extra] of [
      [['https://evil.example/callback'], {}],
      [['cursor://anysphere.cursor/callback'], {}],
      [['http://evil.example/callback'], {}],
      [['http://127.0.0.1:5000/cb'], { token_endpoint_auth_method: 'client_secret_basic' }],
      [['http://127.0.0.1:5000/cb'], { grant_types: ['client_credentials'] }],
    ] as [string[], Json][]) {
      const res = await register(uris, extra);
      assert.equal(res.status, 400, JSON.stringify([uris, extra, res.body]));
      assert.match(String(res.body.error), /^invalid_/);
    }
  });

  await t.test('client ID metadata documents are fetched safely and must match', async () => {
    const clientId = 'https://agent.example/oauth/client.json';
    const doc = {
      client_id: clientId,
      client_name: 'Example Agent',
      redirect_uris: ['https://agent.example/callback', 'http://127.0.0.1/callback', 'agent://callback'],
    };
    const { challenge } = pkce();
    const params = (redirectUri: string) =>
      new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's1' });
    await db.oAuthClient.deleteMany({ where: { id: clientId } });
    const fetchDocument = async () => ({ status: 200, body: JSON.stringify(doc), cacheControl: null });

    const ok = await authorization.checkAuthorizationRequest(params('https://agent.example/callback'), { fetchDocument });
    assert.equal(ok.kind, 'ok');
    const loopback = await authorization.checkAuthorizationRequest(params('http://127.0.0.1:61234/callback'), { fetchDocument });
    assert.equal(loopback.kind, 'ok', 'loopback on any port');
    const scheme = await authorization.checkAuthorizationRequest(params('agent://callback'), { fetchDocument });
    assert.equal(scheme.kind, 'show_error', 'custom schemes are never used');
    const other = await authorization.checkAuthorizationRequest(params('https://agent.example/other'), { fetchDocument });
    assert.equal(other.kind, 'show_error', 'never redirects to an unregistered URI');

    await db.oAuthClient.deleteMany({ where: { id: clientId } });
    const mismatch = await authorization.checkAuthorizationRequest(params('https://agent.example/callback'), {
      fetchDocument: async () => ({ status: 200, body: JSON.stringify({ ...doc, client_id: 'https://other.example/c.json' }), cacheControl: null }),
    });
    assert.equal(mismatch.kind, 'show_error');

    // SSRF: only https host names that resolve to public addresses
    ['127.0.0.1', '10.1.2.3', '192.168.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1', '100.64.0.1'].forEach((ip) =>
      assert.equal(safeFetch.isPublicAddress(ip), false, ip),
    );
    ['1.1.1.1', '2606:4700:4700::1111'].forEach((ip) => assert.equal(safeFetch.isPublicAddress(ip), true, ip));
    await assert.rejects(safeFetch.fetchPublicJson('http://agent.example/c.json'), safeFetch.UnsafeUrlError);
    await assert.rejects(safeFetch.fetchPublicJson('https://127.0.0.1/c.json'), safeFetch.UnsafeUrlError);
    await assert.rejects(safeFetch.fetchPublicJson('https://localhost/c.json'), /non-public|ECONNREFUSED/);
  });

  await t.test('authorization errors go back with iss; bad clients never redirect', async () => {
    const { body: registered } = await register(['http://127.0.0.1/callback']);
    const clientId = String(registered.client_id);
    const base = { client_id: clientId, redirect_uri: 'http://127.0.0.1:4000/callback', response_type: 'code', state: 'xyz' };
    const noPkce = await authorization.checkAuthorizationRequest(new URLSearchParams(base));
    assert.equal(noPkce.kind, 'redirect');
    const url = new URL((noPkce as { url: string }).url);
    assert.equal(url.searchParams.get('error'), 'invalid_request');
    assert.equal(url.searchParams.get('iss'), 'https://splitpro.test');
    assert.equal(url.searchParams.get('state'), 'xyz');
    const plain = await authorization.checkAuthorizationRequest(new URLSearchParams({ ...base, code_challenge: pkce().challenge, code_challenge_method: 'plain' }));
    assert.equal(new URL((plain as { url: string }).url).searchParams.get('error'), 'invalid_request');
    const target = await authorization.checkAuthorizationRequest(new URLSearchParams({ ...base, code_challenge: pkce().challenge, code_challenge_method: 'S256', resource: 'https://evil.example/mcp' }));
    assert.equal(new URL((target as { url: string }).url).searchParams.get('error'), 'invalid_target');
    const unknown = await authorization.checkAuthorizationRequest(new URLSearchParams({ ...base, client_id: 'nope' }));
    assert.equal(unknown.kind, 'show_error');

    const denied = await authorize({ ...base, code_challenge: pkce().challenge, code_challenge_method: 'S256' }, ana!.id, { approve: false });
    assert.equal(denied.searchParams.get('error'), 'access_denied');
    assert.equal(denied.searchParams.get('iss'), 'https://splitpro.test');
    assert.equal(denied.searchParams.get('state'), 'xyz');

    // A consent signed for one person can't be answered by another
    const check = await authorization.checkAuthorizationRequest(new URLSearchParams({ ...base, code_challenge: pkce().challenge, code_challenge_method: 'S256' }));
    const consent = authorization.signConsent((check as { request: Parameters<typeof authorization.signConsent>[0] }).request, ana!.id);
    await assert.rejects(authorization.decideAuthorization({ consent, userId: ben!.id, approve: true, allowWrite: true }), authorization.ConsentError);
    await assert.rejects(authorization.decideAuthorization({ consent: `${consent}x`, userId: ana!.id, approve: true, allowWrite: true }), authorization.ConsentError);
  });

  await t.test('codes, PKCE, refresh rotation, reuse and revocation', async () => {
    const { body: registered } = await register(['http://127.0.0.1/callback']);
    const clientId = String(registered.client_id);
    const redirectUri = 'http://127.0.0.1:4100/callback';
    const { verifier, challenge } = pkce();
    const back = await authorize(
      { client_id: clientId, redirect_uri: redirectUri, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st', scope: 'splitpro.read splitpro.write offline_access', resource: 'https://mcp.splitpro.test/mcp' },
      ana!.id,
    );
    assert.equal(back.searchParams.get('iss'), 'https://splitpro.test');
    assert.equal(back.searchParams.get('state'), 'st');
    const code = back.searchParams.get('code')!;

    const exchange = (extra: Record<string, string> = {}) =>
      post('/api/oauth/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri, ...extra });
    assert.equal((await exchange({ code_verifier: pkce().verifier })).body.error, 'invalid_grant', 'wrong verifier');
    assert.equal((await exchange({ redirect_uri: 'http://127.0.0.1:9999/callback' })).body.error, 'invalid_grant', 'other redirect');
    const tokensRes = await exchange();
    assert.equal(tokensRes.status, 200, JSON.stringify(tokensRes.body));
    assert.equal(tokensRes.body.token_type, 'Bearer');
    assert.equal(tokensRes.body.scope, 'splitpro.read splitpro.write offline_access');
    const access = String(tokensRes.body.access_token);
    const refresh = String(tokensRes.body.refresh_token);
    const grant = await db.oAuthGrant.findFirstOrThrow({ where: { userId: ana!.id, clientId }, orderBy: { createdAt: 'desc' } });
    assert.ok(!JSON.stringify(grant).includes(access) && !JSON.stringify(grant).includes(refresh), 'only hashes stored');

    const me = await api.connectMcp(access);
    assert.equal(((await me.callTool({ name: 'me', arguments: {} })).structuredContent as { access: { via: string } }).access.via, 'oauth');
    await me.close();

    // OAuth tokens are for the MCP server, not the REST API
    assert.equal((await api.callRest(access, 'GET', '/me')).status, 401);

    // A code works once; a second use ends what it was exchanged for
    assert.equal((await exchange()).body.error, 'invalid_grant');
    assert.ok((await db.oAuthGrant.findUniqueOrThrow({ where: { id: grant.id } })).revokedAt);
    assert.equal((await post('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId })).body.error, 'invalid_grant');

    // A fresh connection: rotation, then reuse of the old refresh token ends it
    const second = pkce();
    const back2 = await authorize({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', code_challenge: second.challenge, code_challenge_method: 'S256' }, ana!.id);
    const t1 = await post('/api/oauth/token', { grant_type: 'authorization_code', code: back2.searchParams.get('code')!, code_verifier: second.verifier, client_id: clientId, redirect_uri: redirectUri });
    const r1 = String(t1.body.refresh_token);
    const t2 = await post('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: r1, client_id: clientId });
    assert.equal(t2.status, 200, JSON.stringify(t2.body));
    assert.notEqual(t2.body.refresh_token, r1, 'refresh tokens rotate');
    assert.notEqual(t2.body.access_token, t1.body.access_token);
    assert.equal((await api.mcpFetch('https://splitpro.test/mcp', { method: 'POST', headers: { authorization: `Bearer ${String(t1.body.access_token)}` }, body: '{}' })).status, 401, 'old access token ends');
    const reuse = await post('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: r1, client_id: clientId });
    assert.equal(reuse.body.error, 'invalid_grant');
    const afterReuse = await post('/api/oauth/token', { grant_type: 'refresh_token', refresh_token: String(t2.body.refresh_token), client_id: clientId });
    assert.equal(afterReuse.body.error, 'invalid_grant', 'reuse ended the whole connection');
    assert.equal((await post('/api/oauth/token', { grant_type: 'password', username: 'a', password: 'b' })).body.error, 'unsupported_grant_type');

    // Disconnecting from the settings page ends a live token at once
    const third = pkce();
    const back3 = await authorize({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', code_challenge: third.challenge, code_challenge_method: 'S256' }, ana!.id);
    const t3 = await post('/api/oauth/token', { grant_type: 'authorization_code', code: back3.searchParams.get('code')!, code_verifier: third.verifier, client_id: clientId, redirect_uri: redirectUri });
    const grant3 = await db.oAuthGrant.findFirstOrThrow({ where: { accessTokenHash: { not: null }, revokedAt: null, clientId }, orderBy: { createdAt: 'desc' } });
    assert.equal(await tokens.revokeConnection(ben!.id, grant3.id), false, "someone else's connection");
    assert.equal(await tokens.revokeConnection(ana!.id, grant3.id), true);
    const revoked = await api.mcpFetch('https://splitpro.test/mcp', { method: 'POST', headers: { authorization: `Bearer ${String(t3.body.access_token)}` }, body: '{}' });
    assert.equal(revoked.status, 401);
    assert.match(revoked.headers.get('www-authenticate') ?? '', /error="invalid_token"/);
  });

  await t.test('a read-only connection is asked to step up for writes', async () => {
    const { body: registered } = await register(['http://127.0.0.1/callback']);
    const clientId = String(registered.client_id);
    const { verifier, challenge } = pkce();
    const back = await authorize(
      { client_id: clientId, redirect_uri: 'http://127.0.0.1/callback', response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', scope: 'splitpro.read splitpro.write' },
      ana!.id,
      { allowWrite: false },
    );
    const res = await post('/api/oauth/token', { grant_type: 'authorization_code', code: back.searchParams.get('code')!, code_verifier: verifier, client_id: clientId, redirect_uri: 'http://127.0.0.1/callback' });
    assert.equal(res.body.scope, 'splitpro.read', 'the user chose read only');
    const access = String(res.body.access_token);
    const read = await api.connectMcp(access);
    assert.ok(((await read.callTool({ name: 'get_balances', arguments: {} })) as { isError?: boolean }).isError !== true);
    await read.close();
    const write = await api.mcpFetch('https://mcp.splitpro.test/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'create_expense', arguments: {} } }),
    });
    assert.equal(write.status, 403);
    const challenge403 = write.headers.get('www-authenticate') ?? '';
    assert.match(challenge403, /^Bearer resource_metadata="https:\/\/mcp\.splitpro\.test\/\.well-known\/oauth-protected-resource\/mcp"/);
    assert.match(challenge403, /error="insufficient_scope"/);
    assert.match(challenge403, /scope="splitpro\.read splitpro\.write"/);
  });

  await t.test('the SDK client connects end to end: discovery, registration, consent, tools, a write', async () => {
    let redirectedTo: URL | undefined;
    const storage: { info?: unknown; tokens?: unknown; verifier?: string; discovery?: unknown; state?: string } = {};
    const provider = {
      redirectUrl: 'http://127.0.0.1:47123/callback',
      clientMetadata: {
        client_name: 'SDK Test Client',
        redirect_uris: ['http://127.0.0.1:47123/callback'],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: 'native',
      },
      clientInformation: () => storage.info,
      saveClientInformation: (info: unknown) => {
        storage.info = info;
      },
      tokens: () => storage.tokens,
      saveTokens: (value: unknown) => {
        storage.tokens = value;
      },
      state: () => (storage.state = randomBytes(8).toString('hex')),
      saveDiscoveryState: (state: unknown) => {
        storage.discovery = state;
      },
      discoveryState: () => storage.discovery,
      redirectToAuthorization: (url: URL) => {
        redirectedTo = url;
      },
      saveCodeVerifier: (verifier: string) => {
        storage.verifier = verifier;
      },
      codeVerifier: () => storage.verifier!,
    };
    const url = new URL('https://mcp.splitpro.test/mcp');
    const connect = () => {
      const mcpClient = new client.Client({ name: 'sdk-oauth-test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });
      const transport = new client.StreamableHTTPClientTransport(url, { fetch: serve, authProvider: provider as never });
      return { mcpClient, transport };
    };

    const first = connect();
    await assert.rejects(first.mcpClient.connect(first.transport), (error: unknown) => error instanceof client.UnauthorizedError);
    assert.ok(redirectedTo, 'the client was sent to the consent screen');
    assert.equal(redirectedTo.origin + redirectedTo.pathname, 'https://splitpro.test/oauth/authorize');
    assert.equal(redirectedTo.searchParams.get('resource'), 'https://mcp.splitpro.test/mcp');
    assert.equal(redirectedTo.searchParams.get('code_challenge_method'), 'S256');

    // The user allows it on the consent screen
    const callback = await authorize(Object.fromEntries(redirectedTo.searchParams), ana!.id);
    assert.equal(callback.searchParams.get('state'), storage.state);
    await first.transport.finishAuth(callback.searchParams);

    const second = connect();
    await second.mcpClient.connect(second.transport);
    const { tools } = await second.mcpClient.listTools();
    assert.equal(tools.length, 12);
    const created = (await second.mcpClient.callTool({
      name: 'create_expense',
      arguments: {
        name: 'Coffee',
        amount: '7.00',
        currency: 'EUR',
        split: { type: 'equal', participants: [{ user_id: ana!.id }, { user_id: ben!.id }] },
        idempotency_key: 'coffee-oauth',
      },
    })) as { structuredContent?: { expense: ApiExpense } };
    const expense = created.structuredContent!.expense;
    assert.equal(expense.added_via, 'oauth');
    assert.equal(expense.added_via_name, 'SDK Test Client');
    const row = await db.expense.findUniqueOrThrow({ where: { id: expense.id } });
    assert.deepEqual([row.source, row.sourceName], ['oauth', 'SDK Test Client']);
    await second.mcpClient.close();
    await api.assertReconciled([ana!.id, ben!.id]);
  });
});
