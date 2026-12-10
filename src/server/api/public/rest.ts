import { type z } from 'zod/v4';

import { ApiError, toApiError } from './errors';
import { json } from './http';
import { buildOpenApiDocument } from './openapi';
import { type Operation, runOperation } from './operation';
import { OPERATIONS } from './operations';
import { authenticate } from './principal';

/**
 * The REST front door: /api/v1/<path> → the operation with that route. GET and DELETE read their
 * input from the query string, POST and PATCH from a JSON body; path parameters always win.
 * Errors are `{ error: { code, message, retryable, … } }` with the matching HTTP status.
 */

const CREATED: string[] = ['create_expense', 'record_settlement'];

const matchPath = (template: string, path: string) => {
  const names: string[] = [];
  const pattern = template.replace(/\{(\w+)\}/g, (_, name: string) => {
    names.push(name);
    return '([^/]+)';
  });
  const match = new RegExp(`^${pattern}$`).exec(path);
  if (!match) {
    return null;
  }
  return Object.fromEntries(
    names.map((name, index) => [name, decodeURIComponent(match[index + 1]!)]),
  );
};

/** The zod type behind optional/default wrappers, by its v4 kind. */
const kindOf = (schema: z.ZodType | undefined): string | undefined => {
  let current = schema as { _zod?: { def: { type: string; innerType?: z.ZodType } } } | undefined;
  while (current?._zod && ['optional', 'default', 'nullable'].includes(current._zod.def.type)) {
    current = current._zod.def.innerType as typeof current;
  }
  return current?._zod?.def.type;
};

/** Query strings are text: numbers and booleans are read as the operation's schema expects. */
const fromQuery = (op: Operation, params: URLSearchParams) => {
  const shape = op.input.shape as Record<string, z.ZodType>;
  const input: Record<string, unknown> = {};
  params.forEach((value, key) => {
    const kind = kindOf(shape[key]);
    if ('number' === kind && /^-?\d+(\.\d+)?$/.test(value)) {
      input[key] = Number(value);
    } else if ('boolean' === kind && ('true' === value || 'false' === value)) {
      input[key] = 'true' === value;
    } else {
      input[key] = value;
    }
  });
  return input;
};

const errorResponse = (error: ApiError, headers: Record<string, string> = {}) =>
  json(error.status, error.toBody(), {
    ...headers,
    ...(error.options.retryAfterSeconds
      ? { 'retry-after': String(error.options.retryAfterSeconds) }
      : {}),
    ...('unauthorized' === error.code
      ? { 'www-authenticate': 'Bearer realm="SplitPro API", error="invalid_token"' }
      : {}),
  });

const readJsonBody = async (request: Request) => {
  const text = await request.text();
  if (!text.trim()) {
    return {};
  }
  const type = request.headers.get('content-type') ?? '';
  if (!/^application\/json\b/i.test(type)) {
    throw new ApiError(
      'invalid_input',
      'Send the body as JSON with "Content-Type: application/json".',
    );
  }
  try {
    const body = JSON.parse(text) as unknown;
    if (!body || 'object' !== typeof body || Array.isArray(body)) {
      throw new Error();
    }
    return body as Record<string, unknown>;
  } catch {
    throw new ApiError('invalid_input', 'The body is not a valid JSON object.');
  }
};

/** Serves one REST request; `path` is the part after /api/v1, e.g. `/expenses/abc`. */
export const handleRestRequest = async (request: Request, path: string): Promise<Response> => {
  if ('GET' === request.method && '/openapi.json' === path) {
    return json(200, buildOpenApiDocument(), { 'cache-control': 'public, max-age=300' });
  }

  const routes = OPERATIONS.map((op) => ({ op, params: matchPath(op.rest.path, path) })).filter(
    (route) => route.params,
  );
  const route = routes.find((candidate) => candidate.op.rest.method === request.method);
  if (!route) {
    if (routes.length) {
      return json(
        405,
        new ApiError(
          'invalid_input',
          `${request.method} is not supported here. Use ${routes.map((r) => r.op.rest.method).join(' or ')}.`,
        ).toBody(),
        { allow: routes.map((r) => r.op.rest.method).join(', ') },
      );
    }
    return errorResponse(
      new ApiError(
        'not_found',
        `No API route ${request.method} /api/v1${path}. The routes are listed in /api/v1/openapi.json.`,
      ),
    );
  }

  const { op, params } = route;
  try {
    const principal = await authenticate(request.headers.get('authorization'));
    if ('oauth' === principal.credential.kind) {
      // Issued for the MCP server (its audience), not for this API.
      throw new ApiError(
        'unauthorized',
        'This access token is for the SplitPro MCP server. The REST API takes an API key from SplitPro (Account > API & AI).',
      );
    }
    const url = new URL(request.url);
    const body =
      'POST' === op.rest.method || 'PATCH' === op.rest.method
        ? await readJsonBody(request)
        : fromQuery(op, url.searchParams);
    const input = { ...body, ...params };
    const idempotencyKey = 'write' === op.scope ? request.headers.get('idempotency-key') : null;

    const { output, replayed } = await runOperation(op, principal, input, idempotencyKey);
    return json(
      CREATED.includes(op.name) ? 201 : 200,
      output,
      replayed ? { 'idempotent-replayed': 'true' } : {},
    );
  } catch (error) {
    return errorResponse(toApiError(error));
  }
};
