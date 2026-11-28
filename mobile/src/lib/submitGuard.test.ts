import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createSubmitGuard } from './submitGuard';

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
