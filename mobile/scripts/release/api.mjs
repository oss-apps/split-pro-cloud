// Small HTTP clients for the App Store Connect and Google Play Developer APIs. Uses only Node's
// built-in crypto and fetch. Never logs tokens, keys or request headers.
import { Buffer } from 'node:buffer';
import { createPrivateKey, sign } from 'node:crypto';

const base64url = (input) => Buffer.from(input).toString('base64url');

/** A signed JWT (ES256 or RS256) using node:crypto. */
export const signJwt = ({ alg, header = {}, claims, privateKey }) => {
  const key = createPrivateKey(privateKey);
  const unsigned = `${base64url(JSON.stringify({ alg, typ: 'JWT', ...header }))}.${base64url(JSON.stringify(claims))}`;
  const signature =
    'ES256' === alg
      ? sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' })
      : sign('RSA-SHA256', Buffer.from(unsigned), key);
  return `${unsigned}.${base64url(signature)}`;
};

const SECRET_PATTERNS = [
  /-----BEGIN[\s\S]*?(-----END[^-]*-----|$)/g, // PEM keys
  /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, // JWTs
  /ya29\.[\w.-]+/g, // Google access tokens
  /[A-Za-z0-9+/_=-]{40,}/g, // anything else long and key-like
];

/** Replaces anything that looks like a token, JWT or key with [redacted]. */
export const redact = (text) =>
  SECRET_PATTERNS.reduce((out, pattern) => out.replace(pattern, '[redacted]'), String(text ?? ''));

const short = (text) => redact(text).replace(/\s+/g, ' ').trim().slice(0, 200);

/**
 * A short, safe description of a failed response: only the error code, status and message
 * fields Apple and Google document, trimmed and redacted. Never the raw body or headers.
 */
export const describeError = (text) => {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return '';
  }
  const apple = Array.isArray(json?.errors) ? json.errors : null;
  if (apple) {
    return apple
      .slice(0, 3)
      .map((e) => [e.code, e.title, e.detail].filter(Boolean).map(short).join(': '))
      .join('; ');
  }
  const google = json?.error;
  if (google && 'object' === typeof google) {
    return [google.status, google.message].filter(Boolean).map(short).join(': ');
  }
  if ('string' === typeof google) {
    return [google, json.error_description].filter(Boolean).map(short).join(': ');
  }
  return '';
};

const now = () => Math.floor(Date.now() / 1000);

export const requireEnv = (name) => {
  // A Node script, not app code, so nothing gets inlined at build time.
  // eslint-disable-next-line expo/no-dynamic-env-var
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}.`);
  }
  return value;
};

/**
 * A JSON client. In dry-run mode it prints each request (method, URL, JSON body) and answers with
 * `dryRunResponse(method, url)` instead of calling the network.
 */
const makeClient = ({ baseUrl, getToken, dryRun, dryRunResponse }) => {
  const request = async (method, path, { body, raw, contentType } = {}) => {
    const url = path.startsWith('http') ? path : `${baseUrl}${path}`;
    if (dryRun) {
      const shown = raw ? `<${raw.length} bytes>` : body ? JSON.stringify(body) : '';
      console.info(`[dry-run] ${method} ${url} ${shown}`.trim());
      return dryRunResponse(method, url, body);
    }
    const headers = { authorization: `Bearer ${await getToken()}` };
    if (raw) {
      headers['content-type'] = contentType ?? 'application/octet-stream';
    } else if (body) {
      headers['content-type'] = 'application/json';
    }
    const res = await fetch(url, { method, headers, body: raw ?? (body && JSON.stringify(body)) });
    const text = await res.text();
    if (!res.ok) {
      const detail = describeError(text);
      const error = new Error(
        `${method} ${url.split('?')[0]} failed: HTTP ${res.status}${detail ? ` (${detail})` : ''}`,
      );
      error.status = res.status;
      throw error;
    }
    return text ? JSON.parse(text) : {};
  };
  return {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, { body }),
    put: (path, body) => request('PUT', path, { body }),
    patch: (path, body) => request('PATCH', path, { body }),
    delete: (path) => request('DELETE', path),
    upload: (path, raw, contentType) => request('POST', path, { raw, contentType }),
  };
};

/** App Store Connect. Needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_API_KEY_P8 (the .p8 contents). */
export const ascClient = ({ dryRun = false, dryRunResponse = () => ({ data: [] }) } = {}) => {
  const getToken = () =>
    // A fresh short-lived token per request; Apple caps them at 20 minutes and polls run longer.
    signJwt({
      alg: 'ES256',
      header: { kid: requireEnv('ASC_KEY_ID') },
      claims: {
        iss: requireEnv('ASC_ISSUER_ID'),
        aud: 'appstoreconnect-v1',
        iat: now(),
        exp: now() + 10 * 60,
      },
      privateKey: requireEnv('ASC_API_KEY_P8'),
    });
  return makeClient({
    baseUrl: 'https://api.appstoreconnect.apple.com',
    getToken: async () => getToken(),
    dryRun,
    dryRunResponse,
  });
};

/** Google Play Developer API. Needs PLAY_SERVICE_ACCOUNT_JSON (the key file's contents). */
export const playClient = ({ packageName, dryRun = false, dryRunResponse = () => ({}) }) => {
  let cached = null;
  const getToken = async () => {
    if (cached && cached.expires > Date.now() + 60_000) {
      return cached.token;
    }
    const account = JSON.parse(requireEnv('PLAY_SERVICE_ACCOUNT_JSON'));
    const assertion = signJwt({
      alg: 'RS256',
      header: { kid: account.private_key_id },
      claims: {
        iss: account.client_email,
        scope: 'https://www.googleapis.com/auth/androidpublisher',
        aud: account.token_uri,
        iat: now(),
        exp: now() + 10 * 60,
      },
      privateKey: account.private_key,
    });
    const res = await fetch(account.token_uri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    const text = await res.text();
    const json = res.ok ? JSON.parse(text) : {};
    if (!res.ok || !json.access_token) {
      const detail = describeError(text);
      throw new Error(`Google sign-in failed: HTTP ${res.status}${detail ? ` (${detail})` : ''}`);
    }
    cached = { token: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000 };
    return cached.token;
  };
  return makeClient({
    baseUrl: `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}`,
    getToken,
    dryRun,
    dryRunResponse,
  });
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
