/**
 * The API docs page: off with the API, and it lists every operation and error code, with install
 * links that carry the MCP URL only.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:5432/unused_test';

const [{ env }, page, { OPERATIONS }, { API_ERROR_CODES }] = await Promise.all([
  import('~/env'),
  import('~/pages/docs/api'),
  import('~/server/api/public/operations'),
  import('~/server/api/public/errors'),
]);
const mutableEnv = env as { -readonly [Key in keyof typeof env]: (typeof env)[Key] };

const render = async () =>
  (await page.getServerSideProps({ res: { setHeader: () => undefined } } as never)) as {
    notFound?: boolean;
    props?: { mcpUrl: string; cursorLink: string; vscodeLink: string; operations: { name: string }[]; errors: { code: string }[] };
  };

void test('the docs page follows API_ENABLED and lists everything', async () => {
  mutableEnv.API_ENABLED = false;
  assert.equal((await render()).notFound, true);

  mutableEnv.API_ENABLED = true;
  mutableEnv.NEXTAUTH_URL = 'https://splitpro.app';
  mutableEnv.MCP_URL = 'https://mcp.splitpro.app/mcp';
  const { props } = await render();
  assert.ok(props);
  assert.equal(props?.mcpUrl, 'https://mcp.splitpro.app/mcp');
  assert.deepEqual(props?.operations.map((op) => op.name), OPERATIONS.map((op) => op.name));
  assert.deepEqual(props?.errors.map((e) => e.code), Object.keys(API_ERROR_CODES));
  const config = new URL(props.cursorLink).searchParams.get('config') ?? '';
  assert.deepEqual(JSON.parse(Buffer.from(config, 'base64').toString('utf8')), { url: 'https://mcp.splitpro.app/mcp' });
  const vscode = decodeURIComponent(new URL(props.vscodeLink).searchParams.get('url') ?? '');
  assert.equal(vscode.split('?')[0], 'vscode:mcp/install');
  assert.deepEqual(JSON.parse(decodeURIComponent(vscode.slice(vscode.indexOf('?') + 1))), {
    name: 'splitpro',
    type: 'http',
    url: 'https://mcp.splitpro.app/mcp',
  });
});
