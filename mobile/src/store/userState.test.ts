import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { type User } from '@prisma/client';

import { useAddExpenseStore } from '@/store/addExpenseStore';

import { clearAddExpenseUser, isSameSession } from './userState';

const createUser = (id: number, currency: string): User => ({
  id,
  name: `User ${id}`,
  email: `user-${id}@example.com`,
  emailVerified: null,
  image: null,
  currency,
  createdAt: null,
  deletedAt: null,
});

const state = () => useAddExpenseStore.getState();

describe('clearAddExpenseUser', () => {
  beforeEach(() => {
    useAddExpenseStore.setState({ currentUser: undefined, preferredCurrency: undefined });
  });

  it('should forget the default currency and who was adding expenses', () => {
    state().actions.setCurrentUser(createUser(1, 'USD'));
    state().actions.setPreferredCurrency('EUR');

    clearAddExpenseUser();

    assert.equal(state().preferredCurrency, undefined);
    assert.equal(state().currentUser, undefined);
  });

  it("should start the next account's expenses in its own currency", () => {
    state().actions.setCurrentUser(createUser(1, 'USD'));
    state().actions.setPreferredCurrency('EUR');
    state().actions.resetState();
    assert.equal(state().currency, 'EUR');

    clearAddExpenseUser();
    state().actions.setCurrentUser(createUser(2, 'INR'));
    state().actions.resetState();

    assert.equal(state().currency, 'INR');
  });

  it("would leak the previous user's currency without clearing", () => {
    state().actions.setCurrentUser(createUser(1, 'USD'));
    state().actions.setPreferredCurrency('EUR');

    state().actions.setCurrentUser(createUser(2, 'INR'));
    state().actions.resetState();

    assert.equal(state().currency, 'EUR');
  });
});

describe('isSameSession', () => {
  it('should be true while the session is unchanged', () => {
    assert.equal(isSameSession('token-a', 'token-a'), true);
  });

  it('should be false after signing out', () => {
    assert.equal(isSameSession('token-a', null), false);
  });

  it('should be false after switching accounts', () => {
    assert.equal(isSameSession('token-a', 'token-b'), false);
  });

  it('should be false when the call started signed out', () => {
    assert.equal(isSameSession(null, null), false);
  });
});
