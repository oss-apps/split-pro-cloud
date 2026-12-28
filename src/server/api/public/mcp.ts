import {
  type AuthInfo,
  type CallToolResult,
  ProtocolError,
  ProtocolErrorCode,
  Server,
  type Tool,
  createMcpHandler,
} from '@modelcontextprotocol/server';

import { getAllowedMcpOrigins, getAppUrl } from './config';
import { ApiError, toApiError, toToolErrorText } from './errors';
import { idempotencyKeySchema } from './idempotency';
import { json } from './http';
import { toJsonSchema } from './openapi';
import { type Operation, runOperation } from './operation';
import { OPERATIONS, getOperation } from './operations';
import {
  getProtectedResourceMetadataUrl,
  getResourceForRequest,
  matchMcpResource,
} from './oauth/config';
import { type Principal, SCOPE_READ, SCOPE_WRITE, authenticate } from './principal';

/**
 * The MCP front door: a Streamable HTTP endpoint (stateless, protocol 2026-07-28 plus 2025-era
 * clients) whose tools are the API's operations. Tool failures an agent can fix or retry come
 * back as tool results with `isError: true` and an actionable text that ends with the error
 * code; malformed requests and unknown tools are JSON-RPC errors, and missing or
 * bad credentials are HTTP 401 with a `WWW-Authenticate` challenge.
 */

export const SERVER_INSTRUCTIONS = `SplitPro keeps track of shared expenses and who owes whom. Money safety:
- Amounts are decimal strings like "12.50", with at most 2 decimals in every currency (SplitPro keeps every currency to the hundredth). Every amount you get back also has "minor" (hundredths, an integer).
- Never guess ids. Get people's and groups' ids from find_people, list_friends or list_groups, and your own from me. If a name matches several people, ask the user which one.
- Use only emails the user supplied. For new groups, pass members directly to create_group. For existing groups use add_group_members. For bills outside groups, use add_friend.
- SplitPro computes everyone's share exactly. Only exact splits take per-person amounts, and they must add up to the amount. Use preview_expense to show the user the split before saving when anything is unclear.
- Every write takes an optional idempotency_key. Send a fresh one (e.g. a UUID) per new change and reuse the same key and arguments when retrying, so a retry never saves it twice.
- Balances: positive means the other person owes the user, negative means the user owes them. Currencies are never converted.
- To attach a receipt photo: call create_receipt_upload, PUT the file to its upload_url with the returned headers (this needs shell or file access, e.g. curl), then pass receipt_key to create_expense or edit_expense.
- record_settlement only records a settle-up in SplitPro. It never moves or sends money.
- Errors say what to fix. retryable errors can be retried with the same idempotency_key.`;

const IDEMPOTENCY_KEY_PROPERTY = {
  type: 'string',
  maxLength: 255,
  description:
    'Optional. A unique string you make up for this change (e.g. a UUID). If the call fails or times out, retry with the same idempotency_key and the same arguments: SplitPro does it only once and returns the first result.',
};

const toTool = (op: Operation): Tool => {
  const inputSchema = toJsonSchema(op.input, 'input');
  return {
    name: op.name,
    title: op.title,
    description: op.description,
    inputSchema: {
      ...inputSchema,
      type: 'object',
      properties: {
        ...((inputSchema.properties ?? {}) as Record<string, object>),
        ...('write' === op.scope ? { idempotency_key: IDEMPOTENCY_KEY_PROPERTY } : {}),
      },
    } as Tool['inputSchema'],
    outputSchema: { ...toJsonSchema(op.output, 'output'), type: 'object' } as Tool['outputSchema'],
    annotations: {
      title: op.title,
      readOnlyHint: op.readOnly ?? 'read' === op.scope,
      destructiveHint: op.destructive,
      idempotentHint: op.readOnly ?? 'read' === op.scope,
      openWorldHint: false,
    },
  };
};

let tools: Tool[] | undefined;
/** Every tool, in a fixed order (clients cache the list). */
export const getTools = () => {
  tools ??= OPERATIONS.map(toTool);
  return tools;
};

const toolResult = (op: Operation, output: unknown, replayed: boolean): CallToolResult => ({
  content: [
    {
      type: 'text',
      text: `${replayed ? 'Already done earlier with this idempotency_key; this is the first result again and nothing new was saved. ' : ''}${op.summarize(output as never)}\n\n${JSON.stringify(output)}`,
    },
  ],
  structuredContent: output as Record<string, unknown>,
});

// No structuredContent: clients (the official SDK among them) check it against the tool's
// outputSchema even when isError is set, and would drop the error. The text carries the code.
export const toolError = (error: ApiError): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: toToolErrorText(error) }],
});

const callTool = async (
  principal: Principal,
  name: string,
  args: Record<string, unknown> | undefined,
) => {
  const op = getOperation(name);
  if (!op) {
    throw new ProtocolError(
      ProtocolErrorCode.InvalidParams,
      `Unknown tool: ${name}. The tools are: ${OPERATIONS.map((o) => o.name).join(', ')}.`,
    );
  }
  try {
    const { idempotency_key: key, ...input } = args ?? {};
    let idempotencyKey: string | null = null;
    if ('write' === op.scope && undefined !== key && null !== key) {
      const parsed = idempotencyKeySchema.safeParse(key);
      if (!parsed.success) {
        throw new ApiError('invalid_input', `idempotency_key: ${parsed.error.issues[0]?.message}`, {
          details: {
            issues: [{ field: 'idempotency_key', message: parsed.error.issues[0]?.message }],
          },
        });
      }
      idempotencyKey = parsed.data;
    }
    const { output, replayed } = await runOperation(
      op,
      principal,
      'write' === op.scope ? input : args ?? {},
      idempotencyKey,
    );
    return toolResult(op, output, replayed);
  } catch (error) {
    return toolError(toApiError(error));
  }
};

const buildServer = (principal: Principal) => {
  const server = new Server(
    { name: 'splitpro', title: 'SplitPro', version: '1.0.0', websiteUrl: getAppUrl() },
    {
      capabilities: { tools: { listChanged: false } },
      instructions: SERVER_INSTRUCTIONS,
      cacheHints: { 'tools/list': { ttlMs: 5 * 60_000, cacheScope: 'private' } },
    },
  );
  server.setRequestHandler('tools/list', async () => ({ tools: getTools() }));
  server.setRequestHandler('tools/call', async (request) =>
    callTool(principal, request.params.name, request.params.arguments),
  );
  return server;
};

const handler = createMcpHandler(
  (ctx) => {
    const principal = (ctx.authInfo?.extra as { principal?: Principal } | undefined)?.principal;
    if (!principal) {
      // Never reached: requests are authenticated before the handler runs.
      throw new Error('Unauthenticated MCP request');
    }
    return buildServer(principal);
  },
  { onerror: (error) => console.error('MCP handler error', error.message) },
);

/** Set by src/middleware.ts when it routes the MCP host's root to the MCP server. */
export const MCP_ROOT_PARAM = 'mcp_root';

const CORS_HEADERS = {
  'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS',
  'access-control-allow-headers':
    'authorization, content-type, accept, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id',
  'access-control-expose-headers': 'www-authenticate, mcp-session-id, mcp-protocol-version',
  'access-control-max-age': '600',
};

const withHeaders = (response: Response, headers: Record<string, string>) => {
  const copy = new Response(response.body, response);
  Object.entries(headers).forEach(([name, value]) => copy.headers.set(name, value));
  return copy;
};

const headerText = (text: string) => text.replace(/…/g, '...').replace(/[^\x20-\x7E]|["\\]/g, '');

/**
 * The challenge sent with a 401 or 403: where the protected resource metadata of the host the
 * client connected to is (it starts OAuth discovery), the scopes to ask for, and what went wrong
 * when a token was sent (RFC 6750 sends no error code when there was none).
 */
const buildChallenge = (
  request: Request,
  path: string,
  error?: { code: string; message: string },
) =>
  [
    `Bearer resource_metadata="${getProtectedResourceMetadataUrl(getResourceForRequest(request.url, path))}"`,
    `scope="${SCOPE_READ} ${SCOPE_WRITE}"`,
    ...(error ? [`error="${error.code}"`, `error_description="${headerText(error.message)}"`] : []),
  ].join(', ');

/** The tool a JSON-RPC tools/call body asks for, if that's what it is. */
const getCalledTool = async (request: Request) => {
  try {
    const body = (await request.clone().json()) as {
      method?: unknown;
      params?: { name?: unknown };
    };
    return 'tools/call' === body.method && 'string' === typeof body.params?.name
      ? getOperation(body.params.name)
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Serves one request to the MCP server, on any host routed to the app: `path` is the public path
 * it came to (/mcp, or / on the MCP host), which says which resource a 401 points at.
 */
export const handleMcpRequest = async (
  request: Request,
  path = new URL(request.url).pathname,
): Promise<Response> => {
  // Browsers: only our own origins and configured ones (DNS rebinding, per the transport spec).
  const origin = request.headers.get('origin');
  const cors =
    origin && getAllowedMcpOrigins().has(origin)
      ? { ...CORS_HEADERS, 'access-control-allow-origin': origin, vary: 'origin' }
      : {};
  if (origin && !getAllowedMcpOrigins().has(origin)) {
    return json(403, {
      jsonrpc: '2.0',
      error: { code: -32600, message: `Origin ${origin} is not allowed` },
    });
  }
  if ('OPTIONS' === request.method) {
    return new Response(null, { status: 204, headers: cors });
  }

  let principal: Principal;
  const hasCredentials = !!request.headers.get('authorization');
  try {
    principal = await authenticate(request.headers.get('authorization'));
    // Tokens are only good for the MCP server they were issued for (RFC 8707).
    const resource = principal.credential.resource;
    if ('oauth' === principal.credential.kind && (!resource || !matchMcpResource(resource))) {
      throw new ApiError('unauthorized', 'This access token was not issued for this server.');
    }
  } catch (error) {
    const apiError = toApiError(error);
    if ('unauthorized' !== apiError.code) {
      return withHeaders(json(apiError.status, apiError.toBody()), cors);
    }
    return withHeaders(
      json(
        401,
        { error: 'invalid_token', error_description: apiError.message },
        {
          'www-authenticate': buildChallenge(
            request,
            path,
            hasCredentials ? { code: 'invalid_token', message: apiError.message } : undefined,
          ),
        },
      ),
      cors,
    );
  }

  // A connected app allowed only to read gets a step-up challenge for tools that write; API keys
  // can't step up, so they get a tool error that says to use another key.
  if ('oauth' === principal.credential.kind && !principal.credential.scopes.includes(SCOPE_WRITE)) {
    const op = await getCalledTool(request);
    if ('write' === op?.scope) {
      const message = `${op.name} changes data; this connection may only read. Reconnect and allow changes.`;
      return withHeaders(
        json(
          403,
          { error: 'insufficient_scope', error_description: message },
          {
            'www-authenticate': buildChallenge(request, path, {
              code: 'insufficient_scope',
              message,
            }),
          },
        ),
        cors,
      );
    }
  }

  const authInfo: AuthInfo = {
    token: 'redacted',
    clientId: `${principal.credential.kind}:${principal.credential.id}`,
    scopes: principal.credential.scopes,
    extra: { principal },
  };
  const response = await handler.fetch(request, { authInfo });
  return withHeaders(response, cors);
};
