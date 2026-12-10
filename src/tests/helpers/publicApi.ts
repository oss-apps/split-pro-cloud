import assert from 'node:assert/strict';

/** A test database, people with API keys, and the REST and MCP handlers called directly. */
export const setupPublicApi = async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL!;
  assert.match(new URL(databaseUrl).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = databaseUrl;
  process.env.SKIP_ENV_VALIDATION = '1';

  const [{ db }, { env }, apiKeys, rest, mcp, reconcile] = await Promise.all([
    import('~/server/db'),
    import('~/env'),
    import('~/server/api/public/apiKeys'),
    import('~/server/api/public/rest'),
    import('~/server/api/public/mcp'),
    import('~/scripts/balanceReconcile'),
  ]);
  const mutableEnv = env as { -readonly [Key in keyof typeof env]: (typeof env)[Key] };
  mutableEnv.NEXTAUTH_URL = 'https://splitpro.test';
  // Per-minute limits would stop the longer tests; they are not what is tested here
  await db.rateLimit.deleteMany({});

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
  const makeKey = async (userId: number, scope: 'READ' | 'WRITE' = 'WRITE') =>
    apiKeys.createApiKey(userId, 'test', scope);

  const callRest = async (
    key: string | null,
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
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
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : null) as unknown,
      headers: response.headers,
    };
  };

  /** An MCP tools/call over HTTP, as a client sends it. */
  const callTool = async (token: string, name: string, args: Record<string, unknown>) => {
    const response = await mcp.handleMcpRequest(
      new Request('https://splitpro.test/mcp', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': '2025-06-18',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      }),
    );
    return { status: response.status, text: await response.text(), headers: response.headers };
  };

  /** Every balance of these people is exactly what their expenses say. */
  const assertReconciled = async (userIds: number[]) => {
    const ids = new Set(userIds);
    const report = await reconcile.reconcileBalances(db, { limit: null });
    const touches = (row: { userId: number; friendId: number }) =>
      ids.has(row.userId) || ids.has(row.friendId);
    assert.deepEqual(report.mismatches.filter(touches), []);
    assert.deepEqual(report.unmirrored.filter(touches), []);
  };

  return {
    db,
    env: mutableEnv,
    suffix,
    makeUser,
    befriend,
    makeKey,
    callRest,
    callTool,
    assertReconciled,
  };
};
