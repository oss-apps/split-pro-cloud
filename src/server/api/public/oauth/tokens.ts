import { randomBytes } from 'crypto';

import { db } from '~/server/db';
import { verifierMatchesChallenge } from '~/server/mobileAuthTokens';

import { hashSecret } from '../apiKeys';
import { type ApiScopeName, type Principal, SCOPE_READ, SCOPE_WRITE, loadUser } from '../principal';
import { OAuthClientError, resolveClient } from './clients';
import { ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS, matchMcpResource } from './config';

/**
 * The token endpoint (authorization_code and refresh_token grants), revocation, and checking
 * access tokens. Access tokens last an hour; refresh tokens rotate on every use and a reused one
 * ends the connection (it can only have leaked). Only sha256 hashes are stored.
 */

export const ACCESS_TOKEN_PREFIX = 'spa_';
const REFRESH_TOKEN_PREFIX = 'spr_';

export type TokenResponse = { status: number; body: Record<string, unknown> };

const oauthError = (error: string, description: string, status = 400): TokenResponse => ({
  status,
  body: { error, error_description: description },
});

const newToken = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;

const issueTokens = async (grantId: string, extra: Record<string, unknown> = {}) => {
  const accessToken = newToken(ACCESS_TOKEN_PREFIX);
  const refreshToken = newToken(REFRESH_TOKEN_PREFIX);
  const now = Date.now();
  return {
    accessToken,
    refreshToken,
    data: {
      accessTokenHash: hashSecret(accessToken),
      accessExpiresAt: new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      refreshTokenHash: hashSecret(refreshToken),
      refreshExpiresAt: new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000),
      ...extra,
    },
    grantId,
  };
};

const tokenBody = (accessToken: string, refreshToken: string, scope: string) => ({
  access_token: accessToken,
  token_type: 'Bearer',
  expires_in: ACCESS_TOKEN_TTL_SECONDS,
  refresh_token: refreshToken,
  scope,
});

/** Ends a connection: every token it has stops working at once. */
const revokeGrant = async (grantId: string) => {
  await db.oAuthGrant.updateMany({
    where: { id: grantId, revokedAt: null },
    data: { revokedAt: new Date(), accessTokenHash: null, refreshTokenHash: null },
  });
};

const exchangeCode = async (params: URLSearchParams): Promise<TokenResponse> => {
  const code = params.get('code');
  const verifier = params.get('code_verifier');
  const clientId = params.get('client_id');
  const redirectUri = params.get('redirect_uri');
  if (!code || !verifier || !clientId || !redirectUri) {
    return oauthError(
      'invalid_request',
      'code, code_verifier, client_id and redirect_uri are required.',
    );
  }
  const codeHash = hashSecret(code);
  const row = await db.oAuthAuthorizationCode.findUnique({ where: { codeHash } });
  if (!row) {
    return oauthError('invalid_grant', 'Unknown authorization code.');
  }
  if (row.usedAt) {
    // A code used twice may have been stolen: end what it was exchanged for.
    if (row.grantId) {
      await revokeGrant(row.grantId);
    }
    return oauthError('invalid_grant', 'This authorization code was already used.');
  }
  if (row.expiresAt < new Date()) {
    return oauthError('invalid_grant', 'This authorization code expired. Start connecting again.');
  }
  if (row.clientId !== clientId || row.redirectUri !== redirectUri) {
    return oauthError('invalid_grant', 'The code was issued to another client or redirect_uri.');
  }
  if (!verifierMatchesChallenge(verifier, row.codeChallenge)) {
    return oauthError(
      'invalid_grant',
      'code_verifier does not match the code_challenge (PKCE S256).',
    );
  }
  const resource = params.get('resource');
  if (resource && matchMcpResource(resource) !== row.resource) {
    return oauthError('invalid_target', 'resource differs from the one the user authorized.');
  }
  // Single use, even when two exchanges race.
  const claimed = await db.oAuthAuthorizationCode.updateMany({
    where: { codeHash, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (1 !== claimed.count) {
    return oauthError('invalid_grant', 'This authorization code was already used.');
  }
  const user = await loadUser(row.userId);
  if (!user) {
    return oauthError('invalid_grant', 'This account no longer exists.');
  }
  let clientName = 'An app';
  try {
    clientName = (await resolveClient(clientId)).name;
  } catch (error) {
    if (error instanceof OAuthClientError) {
      return oauthError('invalid_client', error.message, 401);
    }
    throw error;
  }

  const grant = await db.oAuthGrant.create({
    data: { userId: row.userId, clientId, clientName, scope: row.scope, resource: row.resource },
  });
  const tokens = await issueTokens(grant.id);
  await db.$transaction([
    db.oAuthGrant.update({ where: { id: grant.id }, data: tokens.data }),
    db.oAuthAuthorizationCode.update({ where: { codeHash }, data: { grantId: grant.id } }),
  ]);
  return { status: 200, body: tokenBody(tokens.accessToken, tokens.refreshToken, row.scope) };
};

const refresh = async (params: URLSearchParams): Promise<TokenResponse> => {
  const refreshToken = params.get('refresh_token');
  const clientId = params.get('client_id');
  if (!refreshToken || !clientId) {
    return oauthError('invalid_request', 'refresh_token and client_id are required.');
  }
  const hash = hashSecret(refreshToken);
  const grant = await db.oAuthGrant.findUnique({ where: { refreshTokenHash: hash } });
  if (!grant) {
    // Not the current token. If it was used up before, it leaked (or two copies raced): end the
    // whole connection, including what the first use was given. Checked after the grant, since a
    // rotation commits the spent token and the new one together.
    const spent = await db.oAuthSpentRefreshToken.findUnique({ where: { tokenHash: hash } });
    if (spent) {
      await revokeGrant(spent.grantId);
    }
    return oauthError(
      'invalid_grant',
      'Invalid or already used refresh token. Connect the app again.',
    );
  }
  if (
    null !== grant.revokedAt ||
    null === grant.refreshExpiresAt ||
    grant.refreshExpiresAt < new Date()
  ) {
    return oauthError(
      'invalid_grant',
      'This connection was revoked or expired. Connect the app again.',
    );
  }
  if (grant.clientId !== clientId) {
    return oauthError('invalid_grant', 'The refresh token was issued to another client.');
  }
  const resource = params.get('resource');
  if (resource && matchMcpResource(resource) !== grant.resource) {
    return oauthError('invalid_target', 'resource differs from the one the user authorized.');
  }
  if (!(await loadUser(grant.userId))) {
    return oauthError('invalid_grant', 'This account no longer exists.');
  }
  // A narrower scope may be asked for, never a wider one.
  const granted = grant.scope.split(' ');
  const requested = params.get('scope')?.split(/\s+/).filter(Boolean);
  if (requested?.some((scope) => !granted.includes(scope))) {
    return oauthError(
      'invalid_scope',
      'A refresh can only keep or narrow the scope the user granted.',
    );
  }
  const scope = requested?.length ? requested.join(' ') : grant.scope;

  const tokens = await issueTokens(grant.id, { scope });
  // Spending the token is the lock: exactly one request can insert it. Any other request with the
  // same token (a replay, or a concurrent refresh that lost) finds it spent and ends the grant, so
  // there are never two live token chains. Rotating in the same transaction.
  const rotated = await db.$transaction(async (tx) => {
    const claimed = await tx.$executeRaw`
      INSERT INTO "OAuthSpentRefreshToken" ("tokenHash", "grantId") VALUES (${hash}, ${grant.id})
      ON CONFLICT ("tokenHash") DO NOTHING`;
    if (1 !== claimed) {
      return false;
    }
    const { count } = await tx.oAuthGrant.updateMany({
      where: { id: grant.id, refreshTokenHash: hash, revokedAt: null },
      data: tokens.data,
    });
    return 1 === count;
  });
  if (!rotated) {
    await revokeGrant(grant.id);
    return oauthError(
      'invalid_grant',
      'This refresh token was already used, so the connection was ended. Connect the app again.',
    );
  }
  return { status: 200, body: tokenBody(tokens.accessToken, tokens.refreshToken, scope) };
};

/** POST /api/oauth/token, with the form (or JSON) parameters. */
export const handleTokenRequest = async (params: URLSearchParams): Promise<TokenResponse> => {
  switch (params.get('grant_type')) {
    case 'authorization_code':
      return exchangeCode(params);
    case 'refresh_token':
      return refresh(params);
    default:
      return oauthError(
        'unsupported_grant_type',
        'Use grant_type authorization_code or refresh_token.',
      );
  }
};

/** RFC 7009: ends the connection a token belongs to. Unknown tokens are fine. */
export const revokeToken = async (token: string) => {
  const hash = hashSecret(token);
  await db.oAuthGrant.updateMany({
    where: { OR: [{ accessTokenHash: hash }, { refreshTokenHash: hash }], revokedAt: null },
    data: { revokedAt: new Date() },
  });
};

/**
 * The principal for an access token, null for a token that isn't (or no longer is) valid, and
 * undefined for something that isn't an access token at all.
 */
export const resolveAccessToken = async (
  token: string,
): Promise<(Principal & { resource: string }) | null | undefined> => {
  if (!token.startsWith(ACCESS_TOKEN_PREFIX)) {
    return undefined;
  }
  const grant = await db.oAuthGrant.findUnique({ where: { accessTokenHash: hashSecret(token) } });
  if (
    !grant ||
    null !== grant.revokedAt ||
    null === grant.accessExpiresAt ||
    grant.accessExpiresAt < new Date()
  ) {
    return null;
  }
  const user = await loadUser(grant.userId);
  if (!user) {
    return null;
  }
  if (!grant.lastUsedAt || grant.lastUsedAt.getTime() < Date.now() - 60_000) {
    db.oAuthGrant
      .update({ where: { id: grant.id }, data: { lastUsedAt: new Date() } })
      .catch(console.error);
  }
  const scopes = grant.scope
    .split(' ')
    .filter((scope): scope is ApiScopeName => SCOPE_READ === scope || SCOPE_WRITE === scope);
  return {
    user,
    credential: { kind: 'oauth', id: grant.id, name: grant.clientName, scopes },
    resource: grant.resource,
  };
};

/** Account > API & AI: the apps a user connected. */
export const listConnections = (userId: number) =>
  db.oAuthGrant.findMany({
    where: { userId, revokedAt: null, refreshExpiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      clientName: true,
      clientId: true,
      scope: true,
      createdAt: true,
      lastUsedAt: true,
    },
  });

export const revokeConnection = async (userId: number, id: string) => {
  const { count } = await db.oAuthGrant.updateMany({
    where: { id, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return 0 < count;
};
