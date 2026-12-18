import { env } from '~/env';

import { getAppUrl, getMcpUrl, getMcpUrls } from '../config';
import { SCOPE_READ, SCOPE_WRITE } from '../principal';

/**
 * SplitPro's OAuth 2.1 authorization server, for MCP clients that connect with a sign-in (Claude,
 * ChatGPT, Cursor…). One issuer, on the app's host where people are signed in; the MCP server can
 * be reached on the app's host and on its own (MCP_URL), and tokens are issued for either.
 */

export const SCOPE_OFFLINE = 'offline_access';
export const SUPPORTED_SCOPES = [SCOPE_READ, SCOPE_WRITE, SCOPE_OFFLINE] as const;

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
/** Renewed on every refresh, so a connection only ends after a year without use. */
export const REFRESH_TOKEN_TTL_SECONDS = 365 * 24 * 60 * 60;
export const AUTHORIZATION_CODE_TTL_SECONDS = 5 * 60;
/** How long a fetched client ID metadata document is trusted before it is fetched again. */
export const CLIENT_METADATA_TTL_MS = 60 * 60_000;

/** The authorization server's issuer identifier (RFC 8414): the app's URL. */
export const getIssuer = () => env.OAUTH_ISSUER?.replace(/\/+$/, '') ?? getAppUrl();

const normalizeResource = (value: string) => {
  try {
    const url = new URL(value);
    if (url.hash || url.search) {
      return null;
    }
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
};

/** The canonical form of a requested `resource` if it is one of ours, else null. */
export const matchMcpResource = (value: string) => {
  const normalized = normalizeResource(value);
  return getMcpUrls().find((url) => normalizeResource(url) === normalized) ?? null;
};

/**
 * The MCP resource a request to `pathname` on its host is for, when it is one of ours: protected
 * resource metadata and 401 challenges describe the URL the client actually connected to. With no
 * exact match (e.g. the root metadata document on the app's host), the host's first resource.
 */
export const getResourceForRequest = (
  requestUrl: string,
  pathname = new URL(requestUrl).pathname,
) => {
  const host = new URL(requestUrl).host.toLowerCase();
  const path = pathname.replace(/\/+$/, '');
  const onHost = getMcpUrls().filter((url) => new URL(url).host.toLowerCase() === host);
  return (
    onHost.find((url) => new URL(url).pathname.replace(/\/+$/, '') === path) ??
    onHost[0] ??
    getMcpUrl()
  );
};

/** RFC 9728 path-aware location of the protected resource metadata for an MCP resource URL. */
export const getProtectedResourceMetadataUrl = (resource: string) => {
  const url = new URL(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname === '/' ? '' : url.pathname}`;
};

/**
 * Redirect URIs a dynamically registered client may use, besides loopback ones (any port, RFC
 * 8252): the hosted connectors' callbacks. Clients with a metadata document may also use the https
 * redirects listed in it.
 */
export const getAllowedRedirectUris = () => [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://platform.openai.com/apps-manage/oauth',
  ...(env.OAUTH_EXTRA_REDIRECT_URIS ?? '')
    .split(',')
    .map((uri) => uri.trim())
    .filter(Boolean),
];

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An http redirect to this machine (RFC 8252 loopback). */
export const isLoopbackRedirect = (uri: string) => {
  try {
    const url = new URL(uri);
    return 'http:' === url.protocol && LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) && !url.hash;
  } catch {
    return false;
  }
};

/**
 * Whether `requested` matches a registered redirect URI: exactly, or for loopback redirects the
 * same host and path on any port (RFC 8252 section 7.3).
 */
export const redirectUriMatches = (requested: string, registered: string[]) => {
  if (registered.includes(requested)) {
    return true;
  }
  if (!isLoopbackRedirect(requested)) {
    return false;
  }
  const want = new URL(requested);
  return registered.some((uri) => {
    if (!isLoopbackRedirect(uri)) {
      return false;
    }
    const have = new URL(uri);
    return (
      have.hostname.toLowerCase() === want.hostname.toLowerCase() &&
      have.pathname === want.pathname &&
      have.search === want.search
    );
  });
};
