/**
 * The MCP host serves only MCP and OAuth, and sends every other path to the app. That needs the
 * middleware to run on every page, so its matcher can't be narrowed to make the app faster.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unstable_doesMiddlewareMatch as doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';

import { config, middleware } from '~/middleware';

const APP = 'https://splitpro.test';
const HTML = { accept: 'text/html' };
const PASS = 'pass';

const run = (path: string, headers: Record<string, string>) => {
  assert.ok(doesMiddlewareMatch({ config, nextConfig: {}, url: path }), `${path} isn't matched`);
  const response = middleware(new NextRequest(`http://internal${path}`, { headers }));
  return response.headers.get('x-middleware-next')
    ? PASS
    : `${response.status} ${response.headers.get('location')}`;
};

const PAGES = ['/balances', '/groups/61?a=1&b=%20z', '/add?groupId=61', '/account', '/terms'];
const MCP_PATHS = [
  '/mcp',
  '/.well-known/oauth-protected-resource',
  '/api/mcp',
  '/api/oauth/token',
  '/api/well-known/oauth-protected-resource',
];

void test('The MCP host only serves MCP and OAuth; the app host serves everything', () => {
  process.env.NEXTAUTH_URL = APP;
  process.env.MCP_URL = 'https://connect.example.test';

  const mcpHosts: Record<string, string>[] = [
    { host: 'mcp.splitpro.test' },
    { host: 'MCP.SplitPro.test' },
    { host: 'connect.example.test' },
    { host: 'internal', 'x-forwarded-host': 'mcp.splitpro.test, proxy.test' },
  ];
  mcpHosts.forEach((host) => {
    PAGES.forEach((path) => assert.equal(run(path, { ...host, ...HTML }), `308 ${APP}${path}`));
    MCP_PATHS.forEach((path) => assert.equal(run(path, host), PASS, path));
    assert.equal(run('/', { ...host, ...HTML }), `302 ${APP}/docs/connect`);
    assert.equal(run('/', { ...host, accept: 'text/event-stream' }), PASS);
    assert.equal(run('/', { ...host, ...HTML, authorization: 'Bearer x' }), PASS);
    assert.equal(run('/', { ...host, ...HTML, 'mcp-session-id': 'x' }), PASS);
  });

  const otherHosts: Record<string, string>[] = [
    { host: 'splitpro.test' },
    { host: 'mcp.other.test' },
    { host: 'mcp.splitpro.test', 'x-forwarded-host': 'splitpro.test' },
  ];
  otherHosts.forEach((host) =>
    ['/', ...PAGES, ...MCP_PATHS].forEach((path) =>
      assert.equal(run(path, { ...host, ...HTML }), PASS, path),
    ),
  );
});
