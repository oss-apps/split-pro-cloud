import { type NextRequest, NextResponse } from 'next/server';

/**
 * The MCP server's own host (mcp.<app host>, or MCP_URL's host) is this same app, but only serves
 * MCP and what clients need to connect to it. Everything else there redirects to the app.
 */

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

const getMcpHostRedirect = (
  host: string | null,
  pathname: string,
  { mcpUrl = process.env.MCP_URL, appUrl = process.env.NEXTAUTH_URL } = {},
) => {
  const appHost = hostOf(appUrl);
  if (!host || !appUrl || !appHost) {
    return null;
  }
  const mcpHosts = [`mcp.${appHost}`, hostOf(mcpUrl)].filter((h) => h && h !== appHost);
  if (
    !mcpHosts.includes(host.toLowerCase()) ||
    MCP_HOST_PATHS.some((pattern) => pattern.test(pathname))
  ) {
    return null;
  }
  return new URL(pathname, appUrl);
};

export function middleware(request: NextRequest) {
  const host =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ?? request.headers.get('host');
  const target = getMcpHostRedirect(host, request.nextUrl.pathname);
  if (!target) {
    return NextResponse.next();
  }
  target.search = request.nextUrl.search;
  return NextResponse.redirect(target, 308);
}

export const config = {
  runtime: 'nodejs',
  // The root needs its own entry: the pattern doesn't match it
  matcher: ['/', '/((?!_next/static|_next/image|favicon.ico).*)'],
};
