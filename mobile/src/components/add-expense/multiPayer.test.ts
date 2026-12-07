/**
 * "Paid by: multiple people" in the app's add form: the same store as the web, saved the way
 * useSaveExpense saves it (getSaveProblem first, then getExpenseToSave). Money is integer cents:
 * a property fails if Save could send paid amounts that don't add up, anything the server's own
 * validation would refuse, or a share that changed because only who paid changed.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { SplitType, type User } from '@prisma/client';
import * as fc from 'fast-check';

import {
  type ExpenseCase,
  createUser,
  expenseCaseArb,
  fcOptions,
  fcRuns,
} from '~/tests/helpers/multiPayerArbitraries';
import { getPrimaryPayer, normalizePayers, toStoredParticipants } from '~/utils/multiPayer';
import { computePositions, toExpenseInput } from '~/utils/multiPayerSplit';
import { MAX_AMOUNT_CENTS, toFixedNumber, toInteger } from '~/utils/numbers';
import {
  formatPaidCents,
  getPayerDraftStatus,
  getPayersDifference,
  toPayerDraft,
} from '~/utils/payerDraft';
import { InvalidExpenseError } from '~/utils/splits';

import { DEFAULT_CONFIG } from '@/lib/appConfigDefaults';
import { getRequestHeaders } from '@/lib/requestHeaders';
import {
  calculateParticipantSplit,
  canChooseSeveralPayers,
  getEditFormState,
  getExpenseToSave,
  hasNoPayer,
  useAddExpenseStore,
} from '@/store/addExpenseStore';

import { getSaveProblem } from './saveValidation';

const store = useAddExpenseStore;
const actions = () => store.getState().actions;

/** A new form like the add screen opens it, with a description so only money can block Save. */
const openForm = (c: Pick<ExpenseCase, 'amount' | 'splitType' | 'participants'>) => {
  const [first] = c.participants;
  actions().setCurrentUser(first!);
  actions().resetState();
  const amount = toFixedNumber(c.amount);
  store.setState({
    amount,
    amountStr: String(amount),
    description: 'Dinner',
    splitType: c.splitType,
    paidBy: first,
    showFriends: false,
    ...calculateParticipantSplit(amount, c.participants, c.splitType, first),
  });
};

/** What pressing Save sends, or why it can't: the app's own order of checks. */
const pressSave = () => {
  const state = store.getState();
  const problem = getSaveProblem(state);
  if (problem) {
    return { problem: problem.reason };
  }
  return { input: getExpenseToSave(state) };
};

/** What the server stores for that input (throws what it would refuse). */
const serverStores = (
  amount: number,
  splitType: SplitType,
  input: ReturnType<typeof getExpenseToSave>,
) =>
  toStoredParticipants({
    amount,
    paidBy: input.paidBy,
    participants: input.participants,
    payers: normalizePayers(
      amount,
      input.paidBy,
      input.participants.map((p) => p.userId),
      input.payers,
    ),
    splitType,
  });

const typedArb = (exact: number) =>
  fc.oneof(
    { weight: 4, arbitrary: fc.constant(0 === exact ? '' : formatPaidCents(exact)) },
    { weight: 1, arbitrary: fc.constant(formatPaidCents(exact).replace('.', ',')) },
    { weight: 1, arbitrary: fc.integer({ min: 0, max: MAX_AMOUNT_CENTS }).map(formatPaidCents) },
    { weight: 1, arbitrary: fc.constantFrom('', '-5', '1e3', '1.234', 'abc', '.') },
  );

/** One value per person: mostly all exact (Done enabled), else anything. */
const typedDraftArb = (c: ExpenseCase) => {
  const paidOf = (id: number) => c.payers.find((payer) => payer.userId === id)?.paid ?? 0;
  const exactArb = (cents: number) =>
    fc.constantFrom(
      0 === cents ? '' : formatPaidCents(cents),
      formatPaidCents(cents).replace('.', ','),
      (Math.abs(cents) / 100).toFixed(2),
    );
  return fc.oneof(
    { weight: 3, arbitrary: fc.tuple(...c.participants.map((p) => exactArb(paidOf(p.id)))) },
    { weight: 2, arbitrary: fc.tuple(...c.participants.map((p) => typedArb(paidOf(p.id)))) },
  );
};

describe('Save with several payers', () => {
  it('never sends paid amounts that do not add up, and the server takes what it sends', () => {
    const seen = { savedSeveral: 0, blocked: 0 };
    fc.assert(
      fc.property(
        expenseCaseArb().chain((c) =>
          fc.record({
            c: fc.constant(c),
            typed: typedDraftArb(c),
            newAmount: fc.oneof(
              { weight: 3, arbitrary: fc.constant(null) },
              {
                weight: 1,
                arbitrary: fc
                  .integer({ min: -MAX_AMOUNT_CENTS, max: MAX_AMOUNT_CENTS })
                  .filter(Boolean),
              },
            ),
          }),
        ),
        ({ c, typed, newAmount }) => {
          openForm(c);
          const ids = c.participants.map((p) => p.id);
          const draft = Object.fromEntries(ids.map((id, index) => [id, typed[index]!]));
          const status = getPayerDraftStatus(toInteger(store.getState().amount), draft, ids);
          // Done only works when exact.
          if (status.isExact) {
            actions().setPayers(status.payers);
          }
          if (null !== newAmount) {
            actions().setAmount(toFixedNumber(newAmount));
          }

          const state = store.getState();
          const amountCents = toInteger(state.amount);
          const saved = pressSave();
          if (0 !== getPayersDifference(amountCents, state.payers)) {
            seen.blocked += 1;
            assert.equal(saved.problem, 'payers_mismatch');
            assert.throws(() => getExpenseToSave(state), InvalidExpenseError);
            return;
          }
          if (!saved.input) {
            return;
          }

          const { input } = saved;
          if (input.payers) {
            seen.savedSeveral += 1;
            assert.equal(
              input.payers.reduce((sum, p) => sum + toInteger(p.amount), 0),
              amountCents,
            );
            assert.equal(
              input.paidBy,
              getPrimaryPayer(
                input.payers.map((p) => ({ userId: p.userId, paid: toInteger(p.amount) })),
              ),
            );
            assert.deepEqual(
              input,
              toExpenseInput(
                computePositions(amountCents, state.participants, state.splitType, state.payers!),
              ),
            );
          }
          const stored = serverStores(state.amount, state.splitType, input);
          assert.equal(
            stored.reduce((sum, row) => sum + row.amount, 0),
            0,
          );
        },
      ),
      fcOptions(2_000),
    );
    assert.ok(fcRuns(2_000) / 10 <= seen.savedSeveral, JSON.stringify(seen));
    assert.ok(fcRuns(2_000) / 40 <= seen.blocked, JSON.stringify(seen));
  });

  it('opens the payers sheet with what was entered after the total changes', () => {
    const people = [createUser(1), createUser(2), createUser(3)];
    openForm({
      amount: 12_000,
      splitType: SplitType.EQUAL,
      participants: people.map((p) => ({ ...p, splitShare: 1 })),
    });
    actions().setPayers([
      { userId: 1, paid: 8_000 },
      { userId: 2, paid: 4_000 },
    ]);
    actions().setAmount(130);
    assert.deepEqual(pressSave(), { problem: 'payers_mismatch' });
    assert.deepEqual(toPayerDraft(store.getState().payers), { 1: '80', 2: '40' });
  });

  it('asks who paid when every payer leaves, and keeps the single-payer fallback', () => {
    const people = [createUser(1), createUser(2), createUser(3)];
    const lunch = {
      amount: 9_000,
      splitType: SplitType.EQUAL,
      participants: people.map((p) => ({ ...p, splitShare: 1 })),
    };
    openForm(lunch);
    actions().setPayers([
      { userId: 2, paid: 5_000 },
      { userId: 3, paid: 4_000 },
    ]);
    actions().removeParticipant(2);
    actions().removeParticipant(3);
    assert.equal(hasNoPayer(store.getState()), true);
    assert.deepEqual(pressSave(), { problem: 'no_participants' });
    actions().addOrUpdateParticipant(people[2]!);
    assert.deepEqual(pressSave(), { problem: 'no_payer' });

    // One payer who leaves: the current user pays, as before.
    openForm(lunch);
    actions().setPaidBy(people[1]!);
    actions().removeParticipant(2);
    assert.equal(store.getState().paidBy?.id, 1);
    assert.equal(store.getState().payers, null);
    assert.equal(pressSave().input?.paidBy, 1);
  });
});

/** `total` (≥ 0) cut into `parts` whole non-negative pieces. */
const cutsArb = (total: number, parts: number) =>
  fc
    .array(fc.integer({ min: 0, max: total }), { minLength: parts - 1, maxLength: parts - 1 })
    .map((cuts) => {
      const sorted = [...cuts].sort((a, b) => a - b);
      return [...sorted, total].map((cut, i) => cut - (0 === i ? 0 : sorted[i - 1]!));
    });

const shownOwed = () => {
  const state = store.getState();
  const amountCents = toInteger(state.amount);
  return Object.fromEntries(
    state.participants.map((p) => [
      p.id,
      (p.id === state.paidBy?.id ? amountCents : 0) - toInteger(p.amount ?? 0) || 0,
    ]),
  );
};

describe('changing who paid in the app', () => {
  it('never changes anyone’s owed share, for any stored expense', () => {
    let saved = 0;
    fc.assert(
      fc.property(
        fc
          .record({
            ids: fc.uniqueArray(fc.integer({ min: 1, max: 10_000 }), {
              minLength: 2,
              maxLength: 8,
            }),
            abs: fc.integer({ min: 1, max: 10_000_000 }),
            refund: fc.boolean(),
            splitType: fc.constantFrom(
              SplitType.EQUAL,
              SplitType.PERCENTAGE,
              SplitType.SHARE,
              SplitType.EXACT,
              SplitType.ADJUSTMENT,
            ),
          })
          .chain(({ ids, abs, refund, splitType }) =>
            fc.record({
              ids: fc.constant(ids),
              amount: fc.constant(refund ? -abs : abs),
              splitType: fc.constant(splitType),
              owed: cutsArb(abs, ids.length),
              paid: cutsArb(abs, ids.length),
              changes: fc.array(
                fc.oneof(
                  fc.integer({ min: 0, max: ids.length - 1 }).map((one) => ({ one })),
                  cutsArb(abs, ids.length).map((parts) => ({ parts })),
                ),
                { minLength: 1, maxLength: 4 },
              ),
            }),
          ),
        ({ ids, amount, splitType, owed, paid, changes }) => {
          const sign = 0 > amount ? -1 : 1;
          const users: User[] = ids.map(createUser);
          const payers = ids
            .map((userId, index) => ({ userId, paid: sign * paid[index]! }))
            .filter((payer) => 0 !== payer.paid);
          const several = 1 < payers.length;
          const paidById = getPrimaryPayer(payers)!;
          const owedById = Object.fromEntries(ids.map((id, i) => [id, sign * owed[i]! || 0]));

          actions().setCurrentUser(users[0]!);
          actions().resetState();
          store.setState({
            ...getEditFormState({
              amount,
              splitType,
              category: 'general',
              currency: 'USD',
              name: 'Stored',
              expenseDate: new Date('2026-12-01'),
              fileKey: null,
              group: null,
              paidByUser: users.find((u) => u.id === paidById)!,
              expenseParticipants: users.map((user) => {
                const userPaid = several
                  ? (payers.find((p) => p.userId === user.id)?.paid ?? 0)
                  : user.id === paidById
                    ? amount
                    : 0;
                return {
                  amount: userPaid - owedById[user.id]!,
                  paid: several ? userPaid : null,
                  user,
                };
              }),
              recurring: null,
            }),
          });
          assert.deepEqual(shownOwed(), owedById);

          changes.forEach((change) => {
            if ('one' in change) {
              actions().setPaidBy(users[change.one]!);
            } else {
              actions().setPayers(
                ids.map((userId, i) => ({ userId, paid: sign * change.parts[i]! })),
              );
            }
            assert.deepEqual(shownOwed(), owedById);
            const { input } = pressSave();
            assert.ok(input);
            const paidOf = new Map(
              input.payers
                ? input.payers.map((p) => [p.userId, toInteger(p.amount)])
                : [[input.paidBy, amount]],
            );
            assert.deepEqual(
              Object.fromEntries(
                input.participants.map((p) => [
                  p.userId,
                  (paidOf.get(p.userId) ?? 0) - toInteger(p.amount) || 0,
                ]),
              ),
              owedById,
            );
            if (input.payers) {
              saved += 1;
              assert.doesNotThrow(() => serverStores(store.getState().amount, splitType, input));
            }
          });
        },
      ),
      fcOptions(1_000),
    );
    assert.ok(fcRuns(1_000) / 4 <= saved, String(saved));
  });
});

describe('the multiple people option in the app', () => {
  const people = [createUser(1), createUser(2)];
  const form = {
    payers: null,
    splitType: SplitType.EQUAL,
    recurrence: null,
    hasRecurringRule: false,
    participants: people,
  };

  it('is off until the server config turns it on', () => {
    assert.equal(DEFAULT_CONFIG.multiPayerEnabled, false);
    assert.equal(canChooseSeveralPayers(form, DEFAULT_CONFIG.multiPayerEnabled), false);
    assert.equal(canChooseSeveralPayers(form, true), true);
  });

  it('is not offered for payments, repeating expenses, invites or one person', () => {
    assert.equal(canChooseSeveralPayers({ ...form, splitType: SplitType.SETTLEMENT }, true), false);
    assert.equal(canChooseSeveralPayers({ ...form, recurrence: 'MONTHLY' }, true), false);
    assert.equal(canChooseSeveralPayers({ ...form, hasRecurringRule: true }, true), false);
    assert.equal(canChooseSeveralPayers({ ...form, participants: [people[0]!] }, true), false);
    assert.equal(
      canChooseSeveralPayers({ ...form, participants: [people[0]!, createUser(-1)] }, true),
      false,
    );
  });

  it('sends the multi-payer feature header with every request', () => {
    assert.deepEqual(getRequestHeaders(null), { 'x-splitpro-features': 'multi-payer' });
    assert.deepEqual(getRequestHeaders('tok'), {
      'x-splitpro-features': 'multi-payer',
      Authorization: 'Bearer tok',
    });
  });
});
