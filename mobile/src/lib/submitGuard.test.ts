import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createSubmitGuard, getErrorMessage, runGuarded } from './submitGuard';

describe('createSubmitGuard', () => {
  it('should let only the first of two quick taps through', () => {
    const guard = createSubmitGuard();
    assert.equal(guard.acquire(), true);
    assert.equal(guard.acquire(), false);
    assert.equal(guard.busy, true);
  });

  it('should allow another submit once released', () => {
    const guard = createSubmitGuard();
    guard.acquire();
    guard.release();
    assert.equal(guard.busy, false);
    assert.equal(guard.acquire(), true);
  });

  it('should keep separate screens independent', () => {
    const first = createSubmitGuard();
    const second = createSubmitGuard();
    first.acquire();
    assert.equal(second.acquire(), true);
  });
});

describe('runGuarded', () => {
  it('should stay held after a completed save', async () => {
    const guard = createSubmitGuard();
    assert.equal(await runGuarded(guard, async () => true), true);
    assert.equal(guard.busy, true);
  });

  it('should release after a validation problem', async () => {
    const guard = createSubmitGuard();
    assert.equal(await runGuarded(guard, () => false), false);
    assert.equal(guard.busy, false);
  });

  it('should release and report a throw while preparing', async () => {
    const guard = createSubmitGuard();
    const errors: unknown[] = [];
    const prepareError = new Error('Invalid time zone');
    const result = await runGuarded(
      guard,
      () => {
        throw prepareError;
      },
      (error) => errors.push(error),
    );
    assert.equal(result, false);
    assert.equal(guard.busy, false);
    assert.deepEqual(errors, [prepareError]);
  });

  it('should release and report a rejected mutation', async () => {
    const guard = createSubmitGuard();
    const errors: unknown[] = [];
    const mutateAsync = () => Promise.reject(new Error('Network request failed'));
    const result = await runGuarded(
      guard,
      async () => {
        await mutateAsync();
        return true;
      },
      (error) => errors.push(error),
    );
    assert.equal(result, false);
    assert.equal(guard.busy, false);
    assert.equal(getErrorMessage(errors[0], 'fallback'), 'Network request failed');
  });

  it('should release when closing fails after the mutation', async () => {
    const guard = createSubmitGuard();
    const result = await runGuarded(
      guard,
      async () => {
        await Promise.resolve();
        throw new Error('Navigation failed');
      },
      () => undefined,
    );
    assert.equal(result, false);
    assert.equal(guard.busy, false);
  });

  it('should skip a second submit while the first is in progress', async () => {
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
    finish(false);
    await first;
    assert.equal(calls, 1);
    assert.equal(guard.busy, false);
  });
});

describe('getErrorMessage', () => {
  it('should fall back when there is no message', () => {
    assert.equal(getErrorMessage(new Error(''), 'fallback'), 'fallback');
    assert.equal(getErrorMessage('oops', 'fallback'), 'fallback');
  });
});
