import { BlockList, isIP } from 'net';

import { env } from '~/env';
import { type RateLimitRule, consumeRateLimit } from '~/server/rateLimit';

import { getAppUrl } from '../config';
import { SCOPE_READ, SCOPE_WRITE } from '../principal';
import { OAuthClientError, registerClient } from './clients';
import {
  SUPPORTED_SCOPES,
  getIssuer,
  getProtectedResourceMetadataUrl,
  getResourceForRequest,
} from './config';
import { handleTokenRequest, revokeToken } from './tokens';

/**
 * The OAuth and discovery endpoints, as fetch-style handlers (the Next routes adapt to them, tests
 * call them directly). All are public and answer browsers too (CORS), since some MCP clients run
 * in one.
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version',
  'access-control-max-age': '600',
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      pragma: 'no-cache',
      ...CORS,
      ...headers,
    },
  });

const notFound = () => new Response('Not found', { status: 404 });

// Hosted connectors share egress addresses across all their users; never limit them by address.
const SHARED_EGRESS = new BlockList();
SHARED_EGRESS.addSubnet('160.79.104.0', 21, 'ipv4');

const limitByAddress = async (request: Request, rule: RateLimitRule) => {
  const ip = request.headers.get('x-splitpro-client-ip') ?? 'unknown';
  if (4 === isIP(ip) && SHARED_EGRESS.check(ip, 'ipv4')) {
    return null;
  }
  const result = await consumeRateLimit(rule, ip);
  return result.allowed
    ? null
    : json(
        429,
        { error: 'slow_down', error_description: 'Too many requests. Try again later.' },
        { 'retry-after': String(result.retryAfterSeconds) },
      );
};

const REGISTER_RULE: RateLimitRule = {
  name: 'oauth-register:1h',
  limit: 30,
  windowSeconds: 60 * 60,
};
const TOKEN_RULE: RateLimitRule = { name: 'oauth-token:1m', limit: 120, windowSeconds: 60 };

export const getAuthorizationServerMetadata = () => {
  const issuer = getIssuer();
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...SUPPORTED_SCOPES],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${getAppUrl()}/docs/authentication`,
  };
};

export const getProtectedResourceMetadata = (resource: string) => ({
  resource,
  authorization_servers: [getIssuer()],
  scopes_supported: [SCOPE_READ, SCOPE_WRITE],
  bearer_methods_supported: ['header'],
  resource_name: 'SplitPro',
  resource_documentation: `${getAppUrl()}/docs/connect`,
});

// Play app-signing certificate from the Play Developer API (generatedApks).
const PLAY_APP_SIGNING_SHA256 =
  '5D:35:BB:AC:74:4C:2A:D2:F9:39:A1:10:DB:ED:28:0E:0A:1B:D7:04:04:ED:62:8B:74:D8:6C:F4:79:B0:4D:24';

/** /.well-known/<path> */
export const handleWellKnown = async (request: Request, path: string): Promise<Response> => {
  if ('OPTIONS' === request.method) {
    return new Response(null, { status: 204, headers: CORS });
  }
  if ('GET' === request.method || 'HEAD' === request.method) {
    if ('apple-app-site-association' === path) {
      return json(200, {
        applinks: {
          apps: [],
          // /balances: the monthly summary email's button opens the app when it's installed. Server
          // side only: the app's entitlement already covers applinks:splitpro.app.
          details: [{ appID: 'G5MR932BV5.app.splitpro', paths: ['/join-group*', '/balances'] }],
        },
      });
    }
    if ('assetlinks.json' === path) {
      return json(200, [
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'app.splitpro',
            sha256_cert_fingerprints: [PLAY_APP_SIGNING_SHA256],
          },
        },
      ]);
    }
  }
  if ('GET' !== request.method) {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET', ...CORS } });
  }
  const text = (value: string | undefined) =>
    value
      ? new Response(value, { headers: { 'content-type': 'text/plain; charset=utf-8', ...CORS } })
      : notFound();

  if ('openai-apps-challenge' === path) {
    return text(env.OPENAI_APPS_CHALLENGE);
  }
  if ('mcp-registry-auth' === path) {
    return text(env.MCP_REGISTRY_AUTH);
  }
  if ('oauth-protected-resource' === path || path.startsWith('oauth-protected-resource/')) {
    // /.well-known/oauth-protected-resource<resource path> (RFC 9728): the root document is the
    // root resource's (e.g. https://mcp.splitpro.app), and the MCP spec's fallback for the others
    const resourcePath = path.slice('oauth-protected-resource'.length) || '/';
    const resource = getResourceForRequest(request.url, resourcePath);
    const expected = new URL(getProtectedResourceMetadataUrl(resource)).pathname;
    if ('/' !== resourcePath && `/.well-known/${path}` !== expected) {
      return notFound();
    }
    return json(200, getProtectedResourceMetadata(resource), {
      'cache-control': 'public, max-age=300',
    });
  }
  if ('oauth-authorization-server' === path) {
    // Only where the issuer is: metadata must come from the issuer's own URL (RFC 8414).
    if (new URL(request.url).host.toLowerCase() !== new URL(getIssuer()).host.toLowerCase()) {
      return notFound();
    }
    return json(200, getAuthorizationServerMetadata(), { 'cache-control': 'public, max-age=300' });
  }
  return notFound();
};

/** Token requests come as a form (RFC 6749); JSON is accepted too. */
const readParams = async (request: Request) => {
  const text = await request.text();
  if (/application\/json/i.test(request.headers.get('content-type') ?? '')) {
    try {
      const body = JSON.parse(text) as Record<string, unknown>;
      return new URLSearchParams(
        Object.entries(body)
          .filter(([, value]) => 'string' === typeof value)
          .map(([key, value]) => [key, value as string]),
      );
    } catch {
      return new URLSearchParams();
    }
  }
  return new URLSearchParams(text);
};

/** /api/oauth/<endpoint> */
export const handleOAuthEndpoint = async (
  request: Request,
  endpoint: string,
): Promise<Response> => {
  if ('OPTIONS' === request.method) {
    return new Response(null, { status: 204, headers: CORS });
  }
  if ('POST' !== request.method) {
    return json(
      405,
      { error: 'invalid_request', error_description: 'Use POST.' },
      { allow: 'POST' },
    );
  }

  if ('register' === endpoint) {
    const limited = await limitByAddress(request, REGISTER_RULE);
    if (limited) {
      return limited;
    }
    let body: unknown;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return json(400, {
        error: 'invalid_client_metadata',
        error_description: 'Send the client metadata as JSON.',
      });
    }
    try {
      return json(201, await registerClient(body));
    } catch (error) {
      if (error instanceof OAuthClientError) {
        return json(400, { error: error.error, error_description: error.message });
      }
      throw error;
    }
  }

  if ('token' === endpoint) {
    const limited = await limitByAddress(request, TOKEN_RULE);
    if (limited) {
      return limited;
    }
    const result = await handleTokenRequest(await readParams(request));
    return json(result.status, result.body);
  }

  if ('revoke' === endpoint) {
    const token = (await readParams(request)).get('token');
    if (token) {
      await revokeToken(token);
    }
    return new Response(null, { status: 200, headers: CORS });
  }

  return notFound();
};
