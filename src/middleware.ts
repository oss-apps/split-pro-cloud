import { type NextRequest, NextResponse } from 'next/server';

/**
 * The MCP server can have its own host (MCP_URL, e.g. https://mcp.splitpro.app/mcp) served by this
 * same app. That host only serves MCP and what clients need to connect: the MCP endpoint, the
 * .well-known documents and the OAuth endpoints. Everything else redirects to the app's host, so
 * the website never appears twice.
 */

const MCP_HOST_PATHS = [/^\/mcp\/?$/, /^\/\.well-known\//, /^\/api\/mcp\/?$/, /^\/api\/oauth\//, /^\/api\/well-known\//];

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host.toLowerCase() : null;
  } catch {
    return null;
  }
};

/** Where a request to `host` + `pathname` should go instead, or null to serve it. */
export const getMcpHostRedirect = (
  host: string | null,
  pathname: string,
  { mcpUrl = process.env.MCP_URL, appUrl = process.env.NEXTAUTH_URL } = {},
) => {
  const mcpHost = hostOf(mcpUrl);
  const appHost = hostOf(appUrl);
  if (!host || !mcpHost || !appUrl || !appHost || mcpHost === appHost || host.toLowerCase() !== mcpHost) {
    return null;
  }
  if (MCP_HOST_PATHS.some((pattern) => pattern.test(pathname))) {
    return null;
  }
  return new URL(pathname, appUrl);
};

export function middleware(request: NextRequest) {
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ?? request.headers.get('host');
  const target = getMcpHostRedirect(host, request.nextUrl.pathname);
  if (!target) {
    return NextResponse.next();
  }
  target.search = request.nextUrl.search;
  return NextResponse.redirect(target, 308);
}

export const config = {
  // Node.js, so MCP_URL and NEXTAUTH_URL are read at run time like everywhere else.
  runtime: 'nodejs',
  // Static assets are never requested on the MCP host; everything else is checked.
  // (the root needs its own entry: the pattern alone doesn't match it)
  matcher: ['/', '/((?!_next/static|_next/image|favicon.ico).*)'],
};
