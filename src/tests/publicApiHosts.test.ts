/**
 * The MCP server's own host (MCP_URL) only serves MCP, discovery and OAuth; everything else goes to
 * the app's host. On the app's host, and when both are the same, nothing is redirected.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.SKIP_ENV_VALIDATION = '1';

const { getMcpHostRedirect } = await import('~/middleware');

const urls = { mcpUrl: 'https://mcp.splitpro.app/mcp', appUrl: 'https://splitpro.app' };

void test('the MCP host serves MCP, discovery and OAuth only', () => {
  ['/mcp', '/mcp/', '/api/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/.well-known/openai-apps-challenge', '/api/oauth/token', '/api/oauth/register'].forEach((path) =>
    assert.equal(getMcpHostRedirect('mcp.splitpro.app', path, urls), null, path),
  );
});

void test('everything else on the MCP host redirects to the app', () => {
  [
    ['/', 'https://splitpro.app/'],
    ['/account/api', 'https://splitpro.app/account/api'],
    ['/docs/api', 'https://splitpro.app/docs/api'],
    ['/oauth/authorize', 'https://splitpro.app/oauth/authorize'],
    ['/api/v1/me', 'https://splitpro.app/api/v1/me'],
    ['/api/trpc/user.me', 'https://splitpro.app/api/trpc/user.me'],
    ['/mcpx', 'https://splitpro.app/mcpx'],
  ].forEach(([path, target]) => assert.equal(getMcpHostRedirect('MCP.splitpro.app', path!, urls)?.href, target, path));
});

void test('the app host and a shared host are left alone', () => {
  ['/', '/mcp', '/account'].forEach((path) => {
    assert.equal(getMcpHostRedirect('splitpro.app', path, urls), null);
    assert.equal(getMcpHostRedirect('splitpro.app', path, { mcpUrl: 'https://splitpro.app/mcp', appUrl: 'https://splitpro.app' }), null);
    assert.equal(getMcpHostRedirect('mcp.splitpro.app', path, { mcpUrl: undefined, appUrl: 'https://splitpro.app' }), null);
  });
});
