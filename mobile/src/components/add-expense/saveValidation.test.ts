import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType, type User } from '@prisma/client';

import { getSaveProblem } from './saveValidation';

const createUser = (id: number): User => ({
  id,
  name: `User ${id}`,
  email: `user-${id}@example.com`,
  emailVerified: null,
  image: null,
  currency: 'USD',
  deletedAt: null,
  createdAt: null,
});

const validState = {
  participants: [createUser(1), createUser(2)],
  group: undefined,
  amount: 50,
  description: 'Dinner',
  isFileUploading: false,
  canSplitScreenClosed: true,
  splitType: SplitType.EQUAL,
  manualSplit: undefined,
  pendingInviteSplit: {},
  paidBy: createUser(1),
} as unknown as Parameters<typeof getSaveProblem>[0];

const reasonFor = (overrides: Partial<typeof validState>) =>
  getSaveProblem({ ...validState, ...overrides })?.reason;

describe('getSaveProblem', () => {
  it('should refuse a payment edited to include more than two people, saying why', () => {
    const payment = { splitType: SplitType.SETTLEMENT, canSplitScreenClosed: false };
    assert.equal(
      reasonFor({ ...payment, participants: [createUser(1), createUser(2), createUser(3)] }),
      'settlement_parties',
    );
    assert.equal(
      reasonFor({ splitType: SplitType.SETTLEMENT, participants: [createUser(1), createUser(2)] }),
      undefined,
    );
  });

  it('should allow a complete expense', () => {
    assert.equal(getSaveProblem(validState), undefined);
  });

  it('should ask for someone to split with first', () => {
    assert.equal(
      reasonFor({ participants: [createUser(1)], amount: 0, description: '' }),
      'no_participants',
    );
  });

  it('should ask for the amount before the description', () => {
    assert.equal(reasonFor({ amount: 0, description: '' }), 'no_amount');
  });

  it('should flag an amount over the limit', () => {
    assert.equal(reasonFor({ amount: 1e15 }), 'amount_too_large');
  });

  it('should ask for a description, ignoring spaces', () => {
    assert.equal(reasonFor({ description: '' }), 'no_description');
    assert.equal(reasonFor({ description: '   ' }), 'no_description');
  });

  it('should wait for a receipt upload', () => {
    assert.equal(reasonFor({ isFileUploading: true }), 'receipt_uploading');
  });

  it('should wait for a pending invite', () => {
    assert.equal(reasonFor({ participants: [createUser(1), createUser(-1)] }), 'invite_pending');
  });

  it('should explain a split that does not work', () => {
    assert.equal(reasonFor({ canSplitScreenClosed: false }), 'nobody_in_split');
    assert.equal(
      reasonFor({ canSplitScreenClosed: false, splitType: SplitType.EXACT }),
      'split_mismatch',
    );
  });
});
