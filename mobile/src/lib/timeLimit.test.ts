import assert from 'node:assert/strict';
import { test } from 'node:test';

import { withTimeLimit } from './timeLimit';

void test('passes on the result or the error of a step that finishes in time', async () => {
  assert.equal(await withTimeLimit(Promise.resolve('key'), 1_000), 'key');
  await assert.rejects(withTimeLimit(Promise.reject(new Error('refused')), 1_000), /refused/);
});

void test('fails a step that never answers', async () => {
  await assert.rejects(withTimeLimit(new Promise(() => undefined), 10), { message: '' });
});
