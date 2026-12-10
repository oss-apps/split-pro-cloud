/**
 * App expense saves have no idempotency key: this guard is what stops a double tap from adding
 * the same expense twice.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { createSubmitGuard, runGuarded } from './submitGuard';

it('lets one save through at a time and stays held after it succeeds', async () => {
  const guard = createSubmitGuard();
  let finish: (value: boolean) => void = () => undefined;
  let calls = 0;
  const submit = () => {
    calls += 1;
    return new Promise<boolean>((resolve) => {
      finish = resolve;
    });
  };
  const first = runGuarded(guard, submit);
  assert.equal(await runGuarded(guard, submit), false);
  finish(true);
  assert.equal(await first, true);
  assert.equal(await runGuarded(guard, submit), false);
  assert.equal(calls, 1);
  assert.equal(guard.busy, true);
});

it('releases after a failed save, so the user can retry', async () => {
  const guard = createSubmitGuard();
  const errors: unknown[] = [];
  const result = await runGuarded(
    guard,
    () => Promise.reject(new Error('Network request failed')),
    (error) => errors.push(error),
  );
  assert.equal(result, false);
  assert.equal(errors.length, 1);
  assert.equal(guard.busy, false);
});
