import { ApiScope } from '@prisma/client';

import { db } from '~/server/db';
import { getBearerToken } from '~/server/mobileAuthTokens';

import { findApiKey, touchApiKey } from './apiKeys';
import { ApiError } from './errors';

export const SCOPE_READ = 'splitpro.read';
export const SCOPE_WRITE = 'splitpro.write';
export type ApiScopeName = typeof SCOPE_READ | typeof SCOPE_WRITE;

/** The scopes a stored scope grants. Write includes read. */
export const scopesOf = (scope: ApiScope): ApiScopeName[] =>
  ApiScope.WRITE === scope ? [SCOPE_READ, SCOPE_WRITE] : [SCOPE_READ];

/** Who is calling, and with what. */
export type Principal = {
  user: { id: number; name: string | null; email: string | null; currency: string };
  credential: {
    kind: 'api_key' | 'oauth';
    id: string;
    /** The key's name, or the connected app's name */
    name: string;
    scopes: ApiScopeName[];
    /** OAuth only: the MCP server URL the token was issued for */
    resource?: string;
  };
};

export const canWrite = (principal: Principal) =>
  principal.credential.scopes.includes(SCOPE_WRITE);

/** Where an expense written by this principal says it came from. */
export const getExpenseSource = (principal: Principal) =>
  'oauth' === principal.credential.kind
    ? { source: 'oauth', sourceName: principal.credential.name.slice(0, 60) }
    : { source: 'api', sourceName: null };

const loadUser = (userId: number) =>
  db.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { id: true, name: true, email: true, currency: true },
  });

export const MISSING_CREDENTIAL_MESSAGE =
  'Missing credentials. Send an API key from SplitPro (Account > API & AI) as "Authorization: Bearer sp_…".';
export const INVALID_CREDENTIAL_MESSAGE =
  'This API key or access token is not valid: it was revoked, expired or mistyped. Create a new key in SplitPro (Account > API & AI), or reconnect the app.';

/** A principal for a token it recognizes, null for one it recognizes but rejects. */
type TokenResolver = (token: string) => Promise<Principal | null | undefined>;

const resolveAccessToken: TokenResolver = async (token) => {
  // Loaded when used: the token code itself builds principals with this module's helpers.
  const { resolveAccessToken: resolve } = await import('./oauth/tokens');
  const principal = await resolve(token);
  return principal ? { ...principal, credential: { ...principal.credential, resource: principal.resource } } : principal;
};

const resolveApiKey: TokenResolver = async (token) => {
  if (!token.startsWith('sp_')) {
    return undefined;
  }
  const key = await findApiKey(token);
  const user = key ? await loadUser(key.userId) : null;
  if (!key || !user) {
    return null;
  }
  touchApiKey(key.id);
  return {
    user,
    credential: { kind: 'api_key', id: key.id, name: key.name, scopes: scopesOf(key.scope) },
  };
};

/**
 * The principal for an Authorization header. Throws `unauthorized` when it is missing or not a
 * live credential. Credentials are never logged.
 */
export const authenticate = async (authorization: string | null | undefined) => {
  const token = getBearerToken(authorization ?? undefined);
  if (!token) {
    throw new ApiError('unauthorized', MISSING_CREDENTIAL_MESSAGE);
  }
  for (const resolve of [resolveApiKey, resolveAccessToken]) {
    const principal = await resolve(token);
    if (null === principal) {
      break;
    }
    if (principal) {
      return principal;
    }
  }
  throw new ApiError('unauthorized', INVALID_CREDENTIAL_MESSAGE);
};

export { loadUser };
