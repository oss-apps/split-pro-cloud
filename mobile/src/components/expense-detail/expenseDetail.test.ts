/** Edit and Delete are offered only when the server would accept them. */
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { canChangeExpense } from './expenseDetail';

const expense = { deletedBy: null, expenseParticipants: [{ userId: 1 }, { userId: 2 }] };

it('lets only the people in an expense change it', () => {
  assert.equal(canChangeExpense(expense, 1), true);
  // Someone else in the group sees the expense, but the server refuses their changes
  assert.equal(canChangeExpense({ ...expense, group: { archivedAt: null } }, 3), false);
});

it('locks deleted expenses and archived groups', () => {
  assert.equal(canChangeExpense({ ...expense, deletedBy: 2 }, 1), false);
  assert.equal(canChangeExpense({ ...expense, group: { archivedAt: new Date() } }, 1), false);
  assert.equal(canChangeExpense({ ...expense, group: { archivedAt: null } }, 1), true);
});
