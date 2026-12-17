import { randomBytes } from 'crypto';
import { z } from 'zod/v4';

import { db } from '~/server/db';

import { CLIENT_METADATA_TTL_MS, getAllowedRedirectUris, isLoopbackRedirect } from './config';
import { type FetchedDocument, fetchPublicJson } from './safeFetch';

/**
 * OAuth clients: MCP clients identify themselves with a client ID metadata document (an https URL
 * as the client_id, preferred) or register dynamically (RFC 7591, kept for clients that don't do
 * the former). Both are public clients: no secret, PKCE always.
 */

export class OAuthClientError extends Error {
  constructor(
    readonly error:
      | 'invalid_client'
      | 'invalid_client_metadata'
      | 'invalid_redirect_uri'
      | 'invalid_request',
    message: string,
  ) {
    super(message);
  }
}

export type ResolvedClient = {
  id: string;
  kind: 'dcr' | 'cimd';
  name: string;
  redirectUris: string[];
  clientUri: string | null;
};

/** A client_id that is a client ID metadata document URL: https, with a path. */
export const isMetadataDocumentId = (clientId: string) => {
  try {
    const url = new URL(clientId);
    return 'https:' === url.protocol && url.pathname.length > 1 && !url.hash;
  } catch {
    return false;
  }
};

const isHttpsUrl = (uri: string) => {
  try {
    const url = new URL(uri);
    return 'https:' === url.protocol && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
};

const UNUSED_DCR_CLIENT_TTL_MS = 90 * 24 * 60 * 60_000;

const registrationSchema = z.object({
  redirect_uris: z.array(z.string().max(2000)).min(1).max(10),
  client_name: z.string().trim().min(1).max(100).optional(),
  client_uri: z.string().max(2000).optional(),
  logo_uri: z.string().max(2000).optional(),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string().max(200)).max(20).optional(),
  response_types: z.array(z.string().max(200)).max(20).optional(),
  application_type: z.string().optional(),
  scope: z.string().optional(),
});

/** Dynamic client registration (RFC 7591). Only redirects we allow; only public clients. */
export const registerClient = async (body: unknown) => {
  const parsed = registrationSchema.safeParse(body);
  if (!parsed.success) {
    throw new OAuthClientError(
      'invalid_client_metadata',
      parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
        .join('; '),
    );
  }
  const metadata = parsed.data;
  if (metadata.token_endpoint_auth_method && 'none' !== metadata.token_endpoint_auth_method) {
    throw new OAuthClientError(
      'invalid_client_metadata',
      'Only public clients are supported: token_endpoint_auth_method must be "none" (PKCE is required).',
    );
  }
  const grants = metadata.grant_types ?? ['authorization_code', 'refresh_token'];
  if (grants.some((grant) => !['authorization_code', 'refresh_token'].includes(grant))) {
    throw new OAuthClientError(
      'invalid_client_metadata',
      'Only the authorization_code and refresh_token grants are supported.',
    );
  }
  if ((metadata.response_types ?? ['code']).some((type) => 'code' !== type)) {
    throw new OAuthClientError(
      'invalid_client_metadata',
      'Only the "code" response type is supported.',
    );
  }
  const allowed = getAllowedRedirectUris();
  const rejected = metadata.redirect_uris.filter(
    (uri) => !isLoopbackRedirect(uri) && !allowed.includes(uri),
  );
  if (rejected.length) {
    throw new OAuthClientError(
      'invalid_redirect_uri',
      `Redirect URI not allowed: ${rejected.join(', ')}. Loopback redirects (http://localhost or http://127.0.0.1, any port) and known connector callbacks are accepted; other clients should use a client ID metadata document.`,
    );
  }

  // Some clients register on every connection, others keep their client_id for good: only drop
  // registrations nothing has authorized with for 90 days.
  const unusedSince = new Date(Date.now() - UNUSED_DCR_CLIENT_TTL_MS);
  db.$executeRaw`
    DELETE FROM "OAuthClient" c
    WHERE c.kind = 'dcr' AND c."createdAt" < ${unusedSince}
      AND NOT EXISTS (SELECT 1 FROM "OAuthGrant" g WHERE g."clientId" = c.id AND g."createdAt" >= ${unusedSince})`.catch(
    console.error,
  );

  const client = await db.oAuthClient.create({
    data: {
      id: `spc_${randomBytes(18).toString('base64url')}`,
      kind: 'dcr',
      name: metadata.client_name ?? 'Unnamed app',
      redirectUris: metadata.redirect_uris,
      clientUri:
        metadata.client_uri && isHttpsUrl(metadata.client_uri) ? metadata.client_uri : null,
      logoUri: null,
    },
  });
  return {
    client_id: client.id,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    client_name: client.name,
    redirect_uris: client.redirectUris,
    grant_types: grants,
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(metadata.application_type ? { application_type: metadata.application_type } : {}),
  };
};

const metadataDocumentSchema = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(100),
  redirect_uris: z.array(z.string().max(2000)).min(1).max(20),
  client_uri: z.string().optional(),
  logo_uri: z.string().optional(),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string().max(200)).max(20).optional(),
});

export type DocumentFetcher = (url: string) => Promise<FetchedDocument>;

/** Fetches, checks and caches a client ID metadata document. */
const loadMetadataDocument = async (
  clientId: string,
  fetchDocument: DocumentFetcher,
): Promise<ResolvedClient> => {
  const cached = await db.oAuthClient.findUnique({ where: { id: clientId } });
  if (cached?.fetchedAt && Date.now() - cached.fetchedAt.getTime() < CLIENT_METADATA_TTL_MS) {
    return {
      id: cached.id,
      kind: 'cimd',
      name: cached.name,
      redirectUris: cached.redirectUris,
      clientUri: cached.clientUri,
    };
  }

  let document: FetchedDocument;
  try {
    document = await fetchDocument(clientId);
  } catch {
    throw new OAuthClientError(
      'invalid_client',
      "The app's client metadata document could not be fetched.",
    );
  }
  if (200 !== document.status) {
    throw new OAuthClientError(
      'invalid_client',
      `The app's client metadata document answered HTTP ${document.status}.`,
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(document.body);
  } catch {
    throw new OAuthClientError('invalid_client', "The app's client metadata document is not JSON.");
  }
  const parsed = metadataDocumentSchema.safeParse(json);
  if (!parsed.success) {
    throw new OAuthClientError(
      'invalid_client',
      "The app's client metadata document is missing client_name or redirect_uris.",
    );
  }
  const metadata = parsed.data;
  if (metadata.client_id !== clientId) {
    throw new OAuthClientError(
      'invalid_client',
      'The client metadata document is for another client_id.',
    );
  }
  // Every client is treated as public (PKCE, no secret): fine when it can authenticate with "none",
  // even if it prefers another method (ChatGPT's says private_key_jwt and lists "none" too).
  const methods = metadata.token_endpoint_auth_methods_supported ?? [];
  if (
    metadata.token_endpoint_auth_method &&
    'none' !== metadata.token_endpoint_auth_method &&
    !methods.includes('none')
  ) {
    throw new OAuthClientError(
      'invalid_client',
      'Only public clients are supported: the client must accept token_endpoint_auth_method "none".',
    );
  }
  // Its own https redirects, and loopback ones; nothing else (no custom schemes, no plain http).
  const redirectUris = metadata.redirect_uris.filter(
    (uri) => isHttpsUrl(uri) || isLoopbackRedirect(uri),
  );
  if (!redirectUris.length) {
    throw new OAuthClientError(
      'invalid_client',
      'The client metadata document lists no usable https or loopback redirect URI.',
    );
  }
  const data = {
    kind: 'cimd',
    name: metadata.client_name,
    redirectUris,
    clientUri: metadata.client_uri && isHttpsUrl(metadata.client_uri) ? metadata.client_uri : null,
    logoUri: null,
    fetchedAt: new Date(),
  };
  await db.oAuthClient.upsert({
    where: { id: clientId },
    create: { id: clientId, ...data },
    update: data,
  });
  return { id: clientId, kind: 'cimd', name: data.name, redirectUris, clientUri: data.clientUri };
};

/** The client for a client_id, or OAuthClientError. */
export const resolveClient = async (
  clientId: string,
  { fetchDocument = fetchPublicJson as DocumentFetcher }: { fetchDocument?: DocumentFetcher } = {},
): Promise<ResolvedClient> => {
  if (!clientId || clientId.length > 2000) {
    throw new OAuthClientError('invalid_client', 'Missing or invalid client_id.');
  }
  if (isMetadataDocumentId(clientId)) {
    return loadMetadataDocument(clientId, fetchDocument);
  }
  const client = await db.oAuthClient.findUnique({ where: { id: clientId } });
  if (!client || 'dcr' !== client.kind) {
    throw new OAuthClientError('invalid_client', 'Unknown client_id. Register the app first.');
  }
  return {
    id: client.id,
    kind: 'dcr',
    name: client.name,
    redirectUris: client.redirectUris,
    clientUri: client.clientUri,
  };
};
