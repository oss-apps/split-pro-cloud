import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

import { env } from '~/env';
import { db } from '~/server/db';
import { isValidChallenge } from '~/server/mobileAuthTokens';

import { hashSecret } from '../apiKeys';
import { getMcpUrl } from '../config';
import { SCOPE_READ, SCOPE_WRITE } from '../principal';
import {
  type DocumentFetcher,
  OAuthClientError,
  type ResolvedClient,
  resolveClient,
} from './clients';
import {
  AUTHORIZATION_CODE_TTL_SECONDS,
  SCOPE_OFFLINE,
  getIssuer,
  isLoopbackRedirect,
  matchMcpResource,
  redirectUriMatches,
} from './config';

/**
 * The authorization endpoint: checking a request, the consent the user gives on /oauth/authorize,
 * and the code it returns. Errors about the client or its redirect URI are shown on our page and
 * never redirected (the redirect can't be trusted); every other answer goes back to the client
 * with `iss` (RFC 9207), errors included.
 */

export type AuthorizationRequest = {
  client: ResolvedClient;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  /** Whether the app asked to make changes (it gets read access either way) */
  wantsWrite: boolean;
  offlineAccess: boolean;
  resource: string;
};

export type AuthorizationCheck =
  | { kind: 'ok'; request: AuthorizationRequest }
  /** Shown to the user on our page */
  | { kind: 'show_error'; message: string }
  /** Sent back to the client */
  | { kind: 'redirect'; url: string };

/** The client's redirect URI with the response parameters and our issuer. */
export const buildRedirect = (
  redirectUri: string,
  params: Record<string, string | null | undefined>,
) => {
  const url = new URL(redirectUri);
  Object.entries({ ...params, iss: getIssuer() }).forEach(([key, value]) => {
    if (null !== value && undefined !== value) {
      url.searchParams.set(key, value);
    }
  });
  return url.toString();
};

const parseScopes = (scope: string | null) => new Set((scope ?? '').split(/\s+/).filter(Boolean));

/** Checks an authorization request's query parameters. */
export const checkAuthorizationRequest = async (
  params: URLSearchParams,
  options: { fetchDocument?: DocumentFetcher } = {},
): Promise<AuthorizationCheck> => {
  const one = (name: string) => {
    const values = params.getAll(name);
    return 1 === values.length ? values[0]! : null;
  };
  const clientId = one('client_id');
  const redirectUri = one('redirect_uri');
  if (!clientId) {
    return { kind: 'show_error', message: 'The app did not say who it is (client_id is missing).' };
  }
  let client: ResolvedClient;
  try {
    client = await resolveClient(clientId, options);
  } catch (error) {
    return {
      kind: 'show_error',
      message:
        error instanceof OAuthClientError ? error.message : 'This app could not be identified.',
    };
  }
  if (!redirectUri || !redirectUriMatches(redirectUri, client.redirectUris)) {
    return {
      kind: 'show_error',
      message: `${client.name} asked to send you back to an address it did not register, so SplitPro won't connect it.`,
    };
  }

  const state = one('state');
  const fail = (error: string, description: string): AuthorizationCheck => ({
    kind: 'redirect',
    url: buildRedirect(redirectUri, { error, error_description: description, state }),
  });

  if ('code' !== one('response_type')) {
    return fail('unsupported_response_type', 'Only response_type=code is supported.');
  }
  const codeChallenge = one('code_challenge');
  if (
    !codeChallenge ||
    'S256' !== one('code_challenge_method') ||
    !isValidChallenge(codeChallenge)
  ) {
    return fail(
      'invalid_request',
      'PKCE is required: send code_challenge with code_challenge_method=S256.',
    );
  }
  const requestedResource = one('resource');
  const resource = requestedResource ? matchMcpResource(requestedResource) : getMcpUrl();
  if (!resource) {
    return fail(
      'invalid_target',
      `Tokens can only be issued for the SplitPro MCP server (${getMcpUrl()}).`,
    );
  }
  // Unknown scopes (e.g. openid) are ignored; none of ours asks for full access, as SplitPro's own.
  const scopes = parseScopes(one('scope'));
  const asksForOurs = scopes.has(SCOPE_READ) || scopes.has(SCOPE_WRITE);
  return {
    kind: 'ok',
    request: {
      client,
      redirectUri,
      state,
      codeChallenge,
      wantsWrite: !asksForOurs || scopes.has(SCOPE_WRITE),
      offlineAccess: scopes.has(SCOPE_OFFLINE),
      resource,
    },
  };
};

/** Something only the consent screen can make: the checked request, signed, for its form. */
type ConsentPayload = {
  c: string;
  r: string;
  s: string | null;
  ch: string;
  w: boolean;
  o: boolean;
  res: string;
  u: number;
  exp: number;
};

const CONSENT_TTL_MS = 10 * 60_000;

const secret = () => {
  if (!env.NEXTAUTH_SECRET && 'production' === env.NODE_ENV) {
    throw new Error('NEXTAUTH_SECRET is required');
  }
  return `oauth-consent:${env.NEXTAUTH_SECRET ?? 'development-only-secret'}`;
};

const sign = (payload: string) =>
  createHmac('sha256', secret()).update(payload).digest('base64url');

export const signConsent = (request: AuthorizationRequest, userId: number) => {
  const payload: ConsentPayload = {
    c: request.client.id,
    r: request.redirectUri,
    s: request.state,
    ch: request.codeChallenge,
    w: request.wantsWrite,
    o: request.offlineAccess,
    res: request.resource,
    u: userId,
    exp: Date.now() + CONSENT_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(encoded)}`;
};

const readConsent = (token: string, userId: number): ConsentPayload | null => {
  const [encoded, signature, ...rest] = token.split('.');
  if (!encoded || !signature || rest.length) {
    return null;
  }
  const expected = Buffer.from(sign(encoded));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as ConsentPayload;
    return payload.u === userId && payload.exp > Date.now() ? payload : null;
  } catch {
    return null;
  }
};

export class ConsentError extends Error {}

/**
 * The user's answer on the consent screen, as the redirect back to the app: a code when they
 * allowed it (read only, or read and write if the app asked), access_denied otherwise.
 */
export const decideAuthorization = async ({
  consent,
  userId,
  approve,
  allowWrite,
}: {
  consent: string;
  userId: number;
  approve: boolean;
  allowWrite: boolean;
}) => {
  const payload = readConsent(consent, userId);
  if (!payload) {
    throw new ConsentError(
      'This sign-in request expired or is not yours. Start connecting the app again.',
    );
  }
  if (!approve) {
    return buildRedirect(payload.r, {
      error: 'access_denied',
      error_description: 'The user did not allow access.',
      state: payload.s,
    });
  }
  const scope = [
    SCOPE_READ,
    ...(payload.w && allowWrite ? [SCOPE_WRITE] : []),
    ...(payload.o ? [SCOPE_OFFLINE] : []),
  ].join(' ');
  const code = `spc_${randomBytes(32).toString('base64url')}`;
  await db.oAuthAuthorizationCode.create({
    data: {
      codeHash: hashSecret(code),
      clientId: payload.c,
      userId,
      redirectUri: payload.r,
      codeChallenge: payload.ch,
      scope,
      resource: payload.res,
      expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_SECONDS * 1000),
    },
  });
  db.oAuthAuthorizationCode
    .deleteMany({ where: { expiresAt: { lt: new Date() } } })
    .catch(console.error);
  return buildRedirect(payload.r, { code, state: payload.s });
};

/** What the consent screen shows about where the user is sent back. */
export const describeRedirect = (redirectUri: string) => ({
  host: new URL(redirectUri).host,
  isLoopback: isLoopbackRedirect(redirectUri),
});
