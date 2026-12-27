import assert from 'node:assert/strict';
import test from 'node:test';

import { fetchForPageUser, holdAnswers, openFor, USER_ID_HEADER } from '~/utils/pageUser';

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

void test('answers wait for the session, and only its user’s are shown', async (t) => {
  let answeredTo = '1';
  let reloads = 0;
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(new Response('data', { headers: { [USER_ID_HEADER]: answeredTo } })),
  );
  Object.assign(globalThis, { window: { location: { reload: () => (reloads += 1) } } });
  t.after(() => Reflect.deleteProperty(globalThis, 'window'));
  const shown: string[] = [];
  const ask = () =>
    fetchForPageUser('/api/trpc/x')
      .then((response) => response.text())
      .then((text) => shown.push(text));

  holdAnswers();
  void ask();
  await tick();
  assert.deepEqual(shown, [], 'nothing before the session');

  openFor(1);
  await tick();
  assert.deepEqual(shown, ['data']);

  answeredTo = '2';
  void ask();
  await tick();
  assert.deepEqual(shown, ['data'], 'someone else’s answer is not shown');
  assert.equal(reloads, 1);
});
