import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { APP_PAGES, SHELL_PATHS, shellBuildOf, shellPathOf } from '../../worker/pages';

void test('each address of an app page opens from that page’s shell', () => {
  assert.equal(shellPathOf('/balances'), '/balances');
  assert.equal(shellPathOf('/balances/301'), '/balances/0');
  assert.equal(shellPathOf('/groups/61/stats'), '/groups/0/stats');
  assert.equal(shellPathOf('/groups/61/expenses/cm4x-1'), '/groups/0/expenses/0');
  assert.equal(shellPathOf('/account/api'), '/account/api');
  SHELL_PATHS.forEach((path) => assert.equal(shellPathOf(path), path));
});

void test('every other address comes from the server', () => {
  [
    '/',
    '/auth/signin',
    '/oauth/authorize',
    '/join-group',
    '/split/abc',
    '/balances/expenses',
    '/balances/301/',
    '/en/balances',
    '/docs/balances',
    '/groups/new',
    '/_next/data/build/en/balances.json',
  ].forEach((path) => assert.equal(shellPathOf(path), undefined, path));
});

void test('only a page without server data is a shell, and it names its build', () => {
  const html = (data: object) =>
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`;

  assert.equal(shellBuildOf(html({ buildId: 'a-1_B', nextExport: true })), 'a-1_B');
  assert.equal(shellBuildOf(html({ buildId: 'a-1_B', gssp: true })), undefined);
  assert.equal(shellBuildOf('<h1>Down for maintenance</h1>'), undefined);
});

void test('every page opened from a shell is static, or each visit would delete the shells', () => {
  APP_PAGES.forEach((page) => {
    const file = [`src/pages${page}.tsx`, `src/pages${page}/index.tsx`].find((f) => existsSync(f));
    assert.ok(file, `${page} is gone`);
    assert.doesNotMatch(
      readFileSync(file, 'utf8'),
      /^export .*getServerSideProps|\.getInitialProps =/m,
      page,
    );
  });
});
