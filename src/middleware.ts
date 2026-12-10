import { type NextRequest, NextResponse } from 'next/server';

/**
 * The MCP server's own host (mcp.<app host>, or MCP_URL's host) is this same app, but only serves
 * MCP and what clients need to connect to it: the MCP server at its root (e.g.
 * https://mcp.splitpro.app) and at /mcp, as before. A browser opening the root goes to the docs on
 * connecting; everything else there redirects to the app.
 */

/**
 * Tells src/pages/api/mcp.ts the request came to the root (MCP_ROOT_PARAM in public/mcp.ts). A
 * query parameter, not a request header: overriding headers here drops the x-forwarded-* ones.
 */
const MCP_ROOT_PARAM = 'mcp_root';

const MCP_HOST_PATHS = [
  /^\/mcp\/?$/,
  /^\/\.well-known\//,
  /^\/api\/mcp\/?$/,
  /^\/api\/oauth\//,
  /^\/api\/well-known\//,
];

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host.toLowerCase() : null;
  } catch {
    return null;
  }
};

const isMcpHost = (
  host: string | null,
  { mcpUrl = process.env.MCP_URL, appUrl = process.env.NEXTAUTH_URL } = {},
) => {
  const appHost = hostOf(appUrl);
  if (!host || !appHost) {
    return false;
  }
  const mcpHosts = [`mcp.${appHost}`, hostOf(mcpUrl)].filter((h) => h && h !== appHost);
  return mcpHosts.includes(host.toLowerCase());
};

/** A browser opening the page, rather than an MCP client (which never asks for HTML). */
const isBrowserVisit = (request: NextRequest) =>
  ('GET' === request.method || 'HEAD' === request.method) &&
  /text\/html/i.test(request.headers.get('accept') ?? '') &&
  !request.headers.get('authorization') &&
  !request.headers.get('mcp-protocol-version') &&
  !request.headers.get('mcp-session-id');

export function middleware(request: NextRequest) {
  const host =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ?? request.headers.get('host');
  const { pathname, search } = request.nextUrl;
  const appUrl = process.env.NEXTAUTH_URL;
  if (!appUrl || !isMcpHost(host)) {
    return NextResponse.next();
  }
  if ('/' === pathname) {
    if (isBrowserVisit(request)) {
      return NextResponse.redirect(new URL('/docs/connect', appUrl), 302);
    }
    const target = new URL(`/api/mcp${search}`, request.url);
    target.searchParams.set(MCP_ROOT_PARAM, '1');
    return NextResponse.rewrite(target);
  }
  if (MCP_HOST_PATHS.some((pattern) => pattern.test(pathname))) {
    return NextResponse.next();
  }
  const target = new URL(pathname, appUrl);
  target.search = search;
  return NextResponse.redirect(target, 308);
}

export const config = {
  runtime: 'nodejs',
  // The root needs its own entry: the pattern doesn't match it
  matcher: ['/', '/((?!_next/static|_next/image|favicon.ico).*)'],
};
