import assert from 'node:assert/strict';

/**
 * Shared setup for the public API tests: a test database, the API turned on, people with keys,
 * and callers for both doors (REST and MCP through the real handlers, no HTTP server).
 */

export const setupPublicApi = async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL!;
  assert.match(new URL(databaseUrl).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';
  process.env.NEXTAUTH_URL ??= 'https://splitpro.test';
  process.env.NEXTAUTH_SECRET ??= 'public-api-test-secret';

  const [{ db }, { env }, apiKeys, rest, mcp, reconcile, client] = await Promise.all([
    import('~/server/db'),
    import('~/env'),
    import('~/server/api/public/apiKeys'),
    import('~/server/api/public/rest'),
    import('~/server/api/public/mcp'),
    import('~/scripts/balanceReconcile'),
    import('@modelcontextprotocol/client'),
  ]);
  const mutableEnv = env as { -readonly [Key in keyof typeof env]: (typeof env)[Key] };
  mutableEnv.API_ENABLED = true;
  mutableEnv.NEXTAUTH_URL = 'https://splitpro.test';
  mutableEnv.MCP_URL = 'https://mcp.splitpro.test/mcp';

  const suffix = `${Date.now()}${String(Math.random()).slice(2, 8)}`;
  const makeUser = (name: string) =>
    db.user.create({ data: { name, email: `${name.toLowerCase()}-${suffix}@example.com` } });

  const befriend = (a: number, b: number) =>
    db.friendship.createMany({
      data: [
        { userId: a, friendId: b },
        { userId: b, friendId: a },
      ],
      skipDuplicates: true,
    });

  const makeKey = async (userId: number, scope: 'READ' | 'WRITE' = 'WRITE', name = 'test key') =>
    (await apiKeys.createApiKey(userId, name, scope)).key;

  type RestResult = { status: number; body: unknown; headers: Headers };

  /** Calls the REST API as `key` (null: no Authorization header). */
  const callRest = async (
    key: string | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<RestResult> => {
    const response = await rest.handleRestRequest(
      new Request(`https://splitpro.test/api/v1${path}`, {
        method,
        headers: {
          ...(key ? { authorization: `Bearer ${key}` } : {}),
          ...(undefined === body ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        body: undefined === body ? undefined : JSON.stringify(body),
      }),
      path.split('?')[0]!,
    );
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text ? (JSON.parse(text) as unknown) : null;
    } catch {
      // Not JSON, e.g. the plain 404 while the API is off
    }
    return { status: response.status, body: parsed, headers: response.headers };
  };

  /** fetch that serves requests with the MCP handler, as if over HTTP. */
  const mcpFetch = async (input: string | URL | Request, init?: RequestInit) =>
    mcp.handleMcpRequest(input instanceof Request ? input : new Request(input, init));

  /** An MCP client connected as `key` at `url`; `modern` negotiates protocol 2026-07-28. */
  const connectMcp = async (
    key: string,
    { url = 'https://mcp.splitpro.test/mcp', modern = false }: { url?: string; modern?: boolean } = {},
  ) => {
    const mcpClient = new client.Client(
      { name: 'public-api-test', version: '1.0.0' },
      modern ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {},
    );
    const transport = new client.StreamableHTTPClientTransport(new URL(url), {
      fetch: mcpFetch,
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    });
    await mcpClient.connect(transport);
    return mcpClient;
  };

  /** The balances of these people are exactly what their live expenses say. */
  const assertReconciled = async (userIds: number[]) => {
    const ids = new Set(userIds);
    const report = await reconcile.reconcileBalances(db, { limit: null });
    const touches = (row: { userId: number; friendId: number }) => ids.has(row.userId) || ids.has(row.friendId);
    const expenses = await db.expense.findMany({
      where: { expenseParticipants: { some: { userId: { in: userIds } } } },
      select: { id: true },
    });
    const ours = new Set(expenses.map((e) => e.id));
    assert.deepEqual(report.mismatches.filter(touches), [], 'balance mismatches');
    assert.deepEqual(report.unmirrored.filter(touches), [], 'unmirrored balances');
    assert.deepEqual(report.expensesNotAddingUpToZero.filter((id) => ours.has(id)), []);
    assert.deepEqual(report.invalidMultiPayerExpenses.filter((e) => ours.has(e.expenseId)), []);
  };

  return { db, env: mutableEnv, makeUser, befriend, makeKey, callRest, connectMcp, mcpFetch, assertReconciled, suffix, apiKeys };
};
