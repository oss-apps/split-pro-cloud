/**
 * Expenses saved with main's calculator must keep every stored cent when they are edited without
 * changing their amount, split type, shares or people: the exact calculator only applies to
 * splits that are recalculated. Old expenses are created exactly as main computed and stored
 * them (./fixtures/legacyCalculator.ts, ./fixtures/legacySplit.ts).
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { SplitType } from '@prisma/client';
import fc from 'fast-check';

import {
  getEditFormState,
  getParticipantsToSave,
  matchesEditSnapshot,
  useAddExpenseStore,
} from '~/store/addStore';
import { toFixedNumber, toInteger } from '~/utils/numbers';

import { storedByMain } from './helpers/legacyExpense';
import { fcOptions, fcRuns } from './helpers/multiPayerArbitraries';
import { type UnitCase, unitCaseArb } from './helpers/splitOracle';

const open = (c: UnitCase, stored: NonNullable<ReturnType<typeof storedByMain>>) => {
  useAddExpenseStore.getState().actions.resetState();
  useAddExpenseStore.setState({
    ...getEditFormState({
      amount: c.amount,
      splitType: c.type,
      category: 'general',
      currency: 'USD',
      name: 'Stored',
      expenseDate: new Date(),
      fileKey: null,
      group: null,
      paidByUser: stored.payer,
      expenseParticipants: stored.rows.map((r) => ({
        amount: r.amount,
        user: stored.people.find((p) => p.id === r.userId)!,
      })),
    }),
    currentUser: stored.payer,
  });
};

const savedCents = () =>
  getParticipantsToSave(useAddExpenseStore.getState())
    .map((p) => ({ userId: p.id, amount: toInteger(p.amount ?? 0) }))
    .sort((a, b) => a.userId - b.userId);

const sorted = (rows: { userId: number; amount: number }[]) =>
  [...rows].sort((a, b) => a.userId - b.userId);

afterEach(() => {
  useAddExpenseStore.getState().actions.resetState();
});

void describe('expenses stored by main keep every cent when edited without changing the split', () => {
  void it('opened and saved as is', () => {
    let checked = 0;
    fc.assert(
      fc.property(
        unitCaseArb({ maxPeople: 8, maxAmount: 1_000_000 }),
        fc.nat(),
        (c, payerIndex) => {
          const stored = storedByMain(c, payerIndex);
          fc.pre(undefined !== stored);
          open(c, stored);
          assert.ok(matchesEditSnapshot(useAddExpenseStore.getState()));
          assert.deepEqual(savedCents(), sorted(stored.rows));
          checked += 1;
        },
      ),
      fcOptions(3_000),
    );
    // Most generated splits are ones main could save.
    assert.ok(0.8 * fcRuns(3_000) < checked, `${checked}`);
  });

  void it('after changing the split type, amount or payer and changing them back', () => {
    fc.assert(
      fc.property(
        unitCaseArb({ maxPeople: 8, maxAmount: 1_000_000 }),
        fc.nat(),
        fc.constantFrom(SplitType.EQUAL, SplitType.PERCENTAGE, SplitType.SHARE, SplitType.EXACT),
        fc.integer({ min: 1, max: 100_000 }),
        fc.nat(),
        (c, payerIndex, otherType, otherCents, otherPayer) => {
          const stored = storedByMain(c, payerIndex);
          fc.pre(undefined !== stored);
          open(c, stored);
          const { actions } = useAddExpenseStore.getState();

          actions.setSplitType(otherType);
          actions.setSplitType(c.type);
          assert.deepEqual(savedCents(), sorted(stored.rows), 'split type changed and back');

          actions.setAmount(toFixedNumber(otherCents));
          actions.setAmount(toFixedNumber(c.amount));
          assert.deepEqual(savedCents(), sorted(stored.rows), 'amount changed and back');

          actions.setPaidBy(stored.people[otherPayer % stored.people.length]!);
          actions.setPaidBy(stored.payer);
          assert.deepEqual(savedCents(), sorted(stored.rows), 'payer changed and back');
        },
      ),
      fcOptions(2_000),
    );
  });
});
