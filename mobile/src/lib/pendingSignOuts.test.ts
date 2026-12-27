/**
 * Signing out has to reach the server at some point: until then the account's notifications keep
 * coming to a phone that may be someone else's by now.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { createPendingSignOuts } from './pendingSignOuts';

const httpError = (status: number) => Object.assign(new Error('Failed'), { status });

/** A phone whose server answers with `answer`: an error to throw, or null for ok. */
const createPhone = () => {
  const saved = new Map<string, string>();
  const phone = {
    saved,
    answer: httpError(0) as Error | null,
    sent: [] as [string, string | null | undefined][],
    retries: [] as (() => void)[],
    open: () =>
      createPendingSignOuts(
        {
          getItem: async (key) => saved.get(key) ?? null,
          setItem: async (key, value) => void saved.set(key, value),
          removeItem: async (key) => void saved.delete(key),
        },
        async (token, pushToken) => {
          phone.sent.push([token, pushToken]);
          if (phone.answer) {
            throw phone.answer;
          }
        },
        (retry) => phone.retries.push(retry),
      ),
  };
  return phone;
};

it('keeps nothing once the server confirmed', async () => {
  const phone = createPhone();
  phone.answer = null;
  assert.equal(await phone.open().signOut('session', 'push'), true);
  assert.deepEqual(phone.sent, [['session', 'push']]);
  assert.equal(phone.saved.size, 0);
  assert.equal(phone.retries.length, 0);
});

it('sends an offline sign-out later, also after the app was closed', async () => {
  const phone = createPhone();
  const before = phone.open();
  assert.equal(await before.signOut('session', 'push'), false);
  assert.equal(await before.has('session'), true);

  const reopened = phone.open();
  await reopened.retry();
  assert.equal(await reopened.has('session'), true);

  phone.answer = null;
  phone.sent = [];
  await reopened.retry();
  // Only the session: the push token may belong to a newer sign-in by now
  assert.deepEqual(phone.sent, [['session', undefined]]);
  assert.equal(phone.saved.size, 0);
});

it('is saved before it is sent, in case the app closes meanwhile', async () => {
  const phone = createPhone();
  const pending = createPendingSignOuts(
    {
      getItem: async (key) => phone.saved.get(key) ?? null,
      setItem: async (key, value) => void phone.saved.set(key, value),
      removeItem: async (key) => void phone.saved.delete(key),
    },
    () => new Promise(() => undefined),
  );
  void pending.signOut('session');
  await new Promise(setImmediate);
  assert.equal(await phone.open().has('session'), true);
});

it('keeps trying while the app is open, one retry at a time', async () => {
  const phone = createPhone();
  const pending = phone.open();
  await pending.signOut('one');
  await pending.signOut('two');
  assert.equal(phone.retries.length, 1);

  phone.answer = null;
  phone.retries.shift()!();
  await new Promise(setImmediate);
  assert.equal(phone.saved.size, 0);
  assert.equal(phone.retries.length, 0);
});

it('retries server errors but not refusals', async () => {
  const phone = createPhone();
  phone.answer = httpError(503);
  assert.equal(await phone.open().signOut('busy'), false);
  phone.answer = httpError(400);
  assert.equal(await phone.open().signOut('refused'), true);
  assert.equal(await phone.open().has('busy'), true);
  assert.equal(await phone.open().has('refused'), false);
});
