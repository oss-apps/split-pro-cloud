/**
 * The web's "Paid by: multiple people": the sheet's math, the add form's store, what it sends,
 * the feature flag, and how payers are named. Money is only ever integer cents here: a property
 * fails if the form could send paid amounts that don't add up to the amount, or anything the
 * server's own validation (src/utils/multiPayer.ts) would refuse.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType, type User } from '@prisma/client';
import fc from 'fast-check';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

import {
  type Participant,
  calculateParticipantSplit,
  canChooseSeveralPayers,
  NO_PAYER_MESSAGE,
  getEditFormState,
  getExpenseToSave,
  hasNoPayer,
  useAddExpenseStore,
} from '~/store/addStore';
import { getNetShareLabel, getNetWithFriend, hasShareWithFriend } from '~/utils/expenseLabels';
import { toFriendCsvRow } from '~/utils/friendExport';
import {
  CLIENT_FEATURES_HEADER,
  MULTI_PAYER_FEATURE,
  type Payer,
  getPrimaryPayer,
  normalizePayers,
  parseClientFeatures,
  toStoredParticipants,
} from '~/utils/multiPayer';
import { computePositions, toExpenseInput } from '~/utils/multiPayerSplit';
import { MAX_AMOUNT_CENTS, toFixedNumber, toInteger } from '~/utils/numbers';
import {
  formatPaidCents,
  getPayerDraftStatus,
  getPayersDifference,
  parsePaidCents,
  toPayerDraft,
} from '~/utils/payerDraft';
import { summarizePayers } from '~/utils/payerText';
import { InvalidExpenseError } from '~/utils/splits';
import { isMultiPayerUiEnabled } from '~/server/featureFlags';
import { PaidByOptions } from '~/components/AddExpense/PaidBySection';
import {
  type ExpenseCase,
  createUser,
  expenseCaseArb,
  fcOptions,
  fcRuns,
} from './helpers/multiPayerArbitraries';

const store = useAddExpenseStore;
const actions = () => store.getState().actions;

/** A fresh add form for an expense case: its people, split inputs and amount, `paidBy` first. */
const openForm = (c: Pick<ExpenseCase, 'amount' | 'splitType' | 'participants'>) => {
  const [first] = c.participants;
  actions().setCurrentUser(first!);
  actions().resetState();
  const amount = toFixedNumber(c.amount);
  store.setState({
    amount,
    amountStr: String(amount),
    splitType: c.splitType,
    paidBy: first,
    ...calculateParticipantSplit(amount, c.participants, c.splitType, first),
  });
};

/** What the server stores for an API request, or the error it answers with. */
const serverAccepts = (
  amount: number,
  splitType: SplitType,
  toSave: ReturnType<typeof getExpenseToSave>,
) => {
  const payers = normalizePayers(
    amount,
    toSave.paidBy,
    toSave.participants.map((p) => p.userId),
    toSave.payers,
  );
  return toStoredParticipants({
    amount,
    paidBy: toSave.paidBy,
    participants: toSave.participants,
    payers,
    splitType,
  });
};

const sumCents = (values: { amount: number }[] | undefined) =>
  (values ?? []).reduce((sum, value) => sum + toInteger(value.amount), 0);

/** Values someone might type in the sheet, from exact amounts to junk. */
const typedValueArb = (exact: number) =>
  fc.oneof(
    { weight: 4, arbitrary: fc.constant(formatPaidCents(exact)) },
    { weight: 1, arbitrary: fc.constant(formatPaidCents(exact).replace('.', ',')) },
    { weight: 1, arbitrary: fc.constant(`${(Math.abs(exact) / 100).toFixed(2)}`) },
    { weight: 1, arbitrary: fc.constant('') },
    {
      weight: 2,
      arbitrary: fc.integer({ min: 0, max: MAX_AMOUNT_CENTS }).map(formatPaidCents),
    },
    {
      weight: 1,
      arbitrary: fc
        .integer({ min: -2, max: 2 })
        .map((delta) => formatPaidCents(Math.max(0, Math.abs(exact) + delta))),
    },
    {
      weight: 1,
      arbitrary: fc.constantFrom('-5', '1e3', '1.234', 'abc', '.', '1.2.3', ' 4 ', '0.001', '+1'),
    },
  );

/** The exact amount as someone might type it: `80`, `80,00`, `80.00`, or nothing for 0. */
const exactValueArb = (exact: number) =>
  fc.constantFrom(
    0 === exact ? '' : formatPaidCents(exact),
    formatPaidCents(exact).replace('.', ','),
    (Math.abs(exact) / 100).toFixed(2),
  );

/** One typed value per participant: mostly all exact (Done enabled), else anything. */
const typedDraftArb = (c: ExpenseCase) => {
  const paidOf = (id: number) => c.payers.find((payer) => payer.userId === id)?.paid ?? 0;
  return fc.oneof(
    { weight: 3, arbitrary: fc.tuple(...c.participants.map((p) => exactValueArb(paidOf(p.id)))) },
    { weight: 2, arbitrary: fc.tuple(...c.participants.map((p) => typedValueArb(paidOf(p.id)))) },
  );
};

void describe('typed paid amounts', () => {
  void it('reads decimals exactly, with a dot or comma, and refuses anything else', () => {
    assert.equal(parsePaidCents(''), 0);
    assert.equal(parsePaidCents('80'), 8000);
    assert.equal(parsePaidCents('40.5'), 4050);
    assert.equal(parsePaidCents('40,05'), 4005);
    assert.equal(parsePaidCents('.5'), 50);
    assert.equal(parsePaidCents('12.'), 1200);
    // 0.1 + 0.2 in floats is 0.30000000000000004; here it is 30 cents.
    assert.equal(parsePaidCents('0.1')! + parsePaidCents('0.2')!, parsePaidCents('0.3'));
    assert.equal(parsePaidCents('21474836.47'), MAX_AMOUNT_CENTS);
    for (const junk of ['21474836.48', '-5', '+1', '1e3', '1.234', 'abc', '.', '1.2.3', '1 2']) {
      assert.equal(parsePaidCents(junk), null, junk);
    }
  });

  void it('round-trips every amount through its input value', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_AMOUNT_CENTS }), (cents) => {
        assert.equal(parsePaidCents(formatPaidCents(cents)), cents);
        assert.equal(parsePaidCents(formatPaidCents(-cents)), cents);
      }),
      fcOptions(2_000),
    );
  });
});

void describe('the payers sheet', () => {
  void it('shows what is left, what is over, and allows Done only when exact', () => {
    const ids = [1, 2, 3];
    const empty = getPayerDraftStatus(12_000, {}, ids);
    assert.deepEqual([empty.remainingCents, empty.isExact], [12_000, false]);
    const partial = getPayerDraftStatus(12_000, { 1: '80' }, ids);
    assert.deepEqual([partial.remainingCents, partial.isExact], [4_000, false]);
    const over = getPayerDraftStatus(12_000, { 1: '80', 2: '40.01' }, ids);
    assert.deepEqual([over.remainingCents, over.isExact], [-1, false]);
    const exact = getPayerDraftStatus(12_000, { 1: '80', 2: '40' }, ids);
    assert.equal(exact.isExact, true);
    assert.deepEqual(exact.payers, [
      { userId: 1, paid: 8_000 },
      { userId: 2, paid: 4_000 },
    ]);
    // A refund is typed as positive amounts and paid back with its sign.
    assert.deepEqual(getPayerDraftStatus(-12_000, { 1: '80', 2: '40' }, ids).payers, [
      { userId: 1, paid: -8_000 },
      { userId: 2, paid: -4_000 },
    ]);
    // A value that can't be read blocks Done even when the rest adds up.
    const junk = getPayerDraftStatus(12_000, { 1: '120', 2: '1e3' }, ids);
    assert.deepEqual([junk.invalidIds, junk.isExact], [[2], false]);
    // Only participants pay: a value left from someone who left doesn't count.
    assert.equal(getPayerDraftStatus(12_000, { 1: '80', 9: '40' }, ids).isExact, false);
  });

  void it('is exact exactly when the readable values add up to the amount, in cents', () => {
    fc.assert(
      fc.property(
        expenseCaseArb().chain((c) =>
          fc.record({
            c: fc.constant(c),
            typed: typedDraftArb(c),
          }),
        ),
        ({ c, typed }) => {
          const ids = c.participants.map((p) => p.id);
          const draft = Object.fromEntries(ids.map((id, index) => [id, typed[index]!]));
          const status = getPayerDraftStatus(c.amount, draft, ids);
          const parsed = ids.map((id) => parsePaidCents(draft[id]!));
          const readable = parsed.every((cents) => null !== cents);
          const total = parsed.reduce<number>((sum, cents) => sum + (cents ?? 0), 0);

          assert.equal(status.isExact, readable && total === Math.abs(c.amount));
          if (status.isExact) {
            assert.equal(
              status.payers.reduce((sum, payer) => sum + payer.paid, 0),
              c.amount,
            );
            assert.ok(status.payers.every((payer) => 0 < payer.paid * c.amount));
            assert.ok(status.payers.every((payer) => ids.includes(payer.userId)));
          }
        },
      ),
      fcOptions(3_000),
    );
  });
});

void describe('the add form with several payers', () => {
  const people = [createUser(1), createUser(2), createUser(3), createUser(4)];
  const dinner = {
    amount: 12_000,
    splitType: SplitType.EQUAL,
    participants: people.map((p) => ({ ...p, splitShare: 1 })),
  };

  void it('saves what each paid, with the primary payer as paidBy', () => {
    openForm(dinner);
    actions().setPayers([
      { userId: 2, paid: 4_000 },
      { userId: 1, paid: 8_000 },
    ]);
    const state = store.getState();
    assert.equal(state.paidBy?.id, 1);
    const toSave = getExpenseToSave(state);
    assert.deepEqual(toSave, {
      paidBy: 1,
      participants: [
        { userId: 1, amount: 50 },
        { userId: 2, amount: 10 },
        { userId: 3, amount: -30 },
        { userId: 4, amount: -30 },
      ],
      payers: [
        { userId: 1, amount: 80 },
        { userId: 2, amount: 40 },
      ],
    });
    assert.doesNotThrow(() => serverAccepts(120, SplitType.EQUAL, toSave));
  });

  void it('keeps the paid amounts when the total changes, and refuses to save until fixed', () => {
    openForm(dinner);
    actions().setPayers([
      { userId: 1, paid: 8_000 },
      { userId: 2, paid: 4_000 },
    ]);
    actions().setAmount(130);
    const state = store.getState();
    // Not rescaled: the paid amounts stay as entered and show the mismatch.
    assert.deepEqual(state.payers, [
      { userId: 1, paid: 8_000 },
      { userId: 2, paid: 4_000 },
    ]);
    assert.equal(getPayersDifference(toInteger(state.amount), state.payers), -1_000);
    assert.throws(
      () => getExpenseToSave(state),
      (error: Error) =>
        error instanceof InvalidExpenseError &&
        'Paid amounts must add up to the expense amount' === error.message,
    );
    // The sheet opens with what was entered, 10 short.
    const draft = toPayerDraft(state.payers);
    assert.deepEqual(draft, { 1: '80', 2: '40' });
    assert.equal(getPayerDraftStatus(13_000, draft, [1, 2, 3, 4]).remainingCents, 1_000);
  });

  void it('clears the paid amounts when one person pays again', () => {
    openForm(dinner);
    actions().setPayers([
      { userId: 1, paid: 8_000 },
      { userId: 2, paid: 4_000 },
    ]);
    // The primary payer again: still back to one payer.
    actions().setPaidBy(people[0]!);
    assert.equal(store.getState().payers, null);
    assert.deepEqual(toPayerDraft(store.getState().payers), {});
    assert.equal(getExpenseToSave(store.getState()).payers, undefined);
  });

  void it('treats one person paying it all in the sheet as a single payer', () => {
    openForm(dinner);
    actions().setPayers([{ userId: 3, paid: 12_000 }]);
    const state = store.getState();
    assert.equal(state.payers, null);
    assert.equal(state.paidBy?.id, 3);
  });

  void it('drops a payer who leaves the expense, so the rest must be fixed by hand', () => {
    openForm(dinner);
    actions().setPayers([
      { userId: 1, paid: 8_000 },
      { userId: 2, paid: 4_000 },
    ]);
    actions().removeParticipant(2);
    const state = store.getState();
    assert.deepEqual(state.payers, [{ userId: 1, paid: 8_000 }]);
    assert.equal(getPayersDifference(toInteger(state.amount), state.payers), -4_000);
    assert.throws(() => getExpenseToSave(state), InvalidExpenseError);
  });

  void it('never sends paid amounts that do not add up, and the server takes what it sends', () => {
    // What the runs covered, so the property can't pass by never reaching a save.
    const seen = { exactSheet: 0, mismatchBlocked: 0, savedSeveral: 0, savedOne: 0 };
    fc.assert(
      fc.property(
        expenseCaseArb().chain((c) =>
          fc.record({
            c: fc.constant(c),
            typed: typedDraftArb(c),
            // Sometimes the total changes after the payers are entered.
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
          // Done is only enabled when exact.
          if (status.isExact) {
            seen.exactSheet += 1;
            actions().setPayers(status.payers);
          }
          if (null !== newAmount) {
            actions().setAmount(toFixedNumber(newAmount));
          }

          const state = store.getState();
          const amountCents = toInteger(state.amount);
          // The page opens the sheet instead of saving when the payers don't add up.
          if (0 !== getPayersDifference(amountCents, state.payers)) {
            seen.mismatchBlocked += 1;
            assert.throws(() => getExpenseToSave(state), InvalidExpenseError);
            return;
          }
          if (!state.canSplitScreenClosed) {
            return;
          }

          const toSave = getExpenseToSave(state);
          seen[toSave.payers ? 'savedSeveral' : 'savedOne'] += 1;
          if (toSave.payers) {
            assert.ok(2 <= toSave.payers.length);
            assert.equal(sumCents(toSave.payers), amountCents);
            assert.equal(
              toSave.paidBy,
              getPrimaryPayer(
                toSave.payers.map((p) => ({ userId: p.userId, paid: toInteger(p.amount) })),
              ),
            );
          }
          // What the server stores from it: rows that add up to zero, paid that adds up to the
          // amount, and the same as the shared client calculator gives.
          const stored = serverAccepts(state.amount, state.splitType, toSave);
          assert.equal(
            stored.reduce((sum, row) => sum + row.amount, 0),
            0,
          );
          if (toSave.payers) {
            assert.equal(
              stored.reduce((sum, row) => sum + (row.paid ?? 0), 0),
              amountCents,
            );
            const expected = toExpenseInput(
              computePositions(amountCents, state.participants, state.splitType, state.payers!),
            );
            assert.deepEqual(toSave, expected);
          }
        },
      ),
      fcOptions(2_000),
    );
    console.info('several payers in the add form:', seen);
    assert.ok(fcRuns(2_000) / 8 <= seen.savedSeveral, JSON.stringify(seen));
    assert.ok(fcRuns(2_000) / 40 <= seen.mismatchBlocked, JSON.stringify(seen));
  });
});

/** A multi-payer expense as the server stores it, and as the edit page loads it. */
const storedExpense = (c: ExpenseCase) => {
  const positions = computePositions(c.amount, c.participants, c.splitType, c.payers);
  const input = toExpenseInput(positions);
  const rows = toStoredParticipants({
    amount: toFixedNumber(c.amount),
    paidBy: input.paidBy,
    participants: input.participants,
    payers: normalizePayers(
      toFixedNumber(c.amount),
      input.paidBy,
      c.participants.map((p) => p.id),
      input.payers,
    ),
    splitType: c.splitType,
  });
  const userOf = (id: number) => c.participants.find((p) => p.id === id)! as User;
  return {
    input,
    rows,
    expense: {
      amount: c.amount,
      splitType: c.splitType,
      category: 'general',
      currency: 'USD',
      name: 'Dinner',
      expenseDate: new Date('2026-12-01'),
      fileKey: null,
      group: null,
      paidByUser: userOf(input.paidBy),
      expenseParticipants: rows.map((row) => ({
        amount: row.amount,
        paid: row.paid,
        user: userOf(row.userId),
      })),
      recurring: null,
    },
  };
};

const multiPayerCaseArb = expenseCaseArb({ maxPeople: 8 }).filter(
  (c) => 2 <= c.payers.filter((payer) => 0 !== payer.paid).length,
);

void describe('editing an expense several people paid', () => {
  const editForm = (expense: ReturnType<typeof storedExpense>['expense']) => {
    actions().setCurrentUser(expense.expenseParticipants[0]!.user);
    actions().resetState();
    store.setState(getEditFormState(expense));
  };
  const asSent = (rows: ReturnType<typeof storedExpense>['rows']) => ({
    participants: rows.map((row) => ({ userId: row.userId, amount: toFixedNumber(row.amount) })),
    payers: rows
      .filter((row) => 0 !== row.paid)
      .sort((a, b) => a.userId - b.userId)
      .map((row) => ({ userId: row.userId, amount: toFixedNumber(row.paid ?? 0) })),
  });

  void it('loads the payers and shows everyone the share they owe', () => {
    fc.assert(
      fc.property(multiPayerCaseArb, (c) => {
        const { rows, input, expense } = storedExpense(c);
        editForm(expense);
        const state = store.getState();
        assert.deepEqual(
          state.payers,
          rows
            .filter((row) => 0 !== row.paid)
            .sort((a, b) => a.userId - b.userId)
            .map((row) => ({ userId: row.userId, paid: row.paid })),
        );
        assert.equal(state.paidBy?.id, input.paidBy);
        // The split screen's shares are what each person owes as stored.
        state.participants.forEach((p) => {
          const row = rows.find((r) => r.userId === p.id)!;
          const shown = (p.id === state.paidBy?.id ? c.amount : 0) - toInteger(p.amount ?? 0);
          assert.equal(shown, (row.paid ?? 0) - row.amount);
        });
      }),
      fcOptions(500),
    );
  });

  void it('saves it unchanged, also after changing the amount or payer and back', () => {
    fc.assert(
      fc.property(multiPayerCaseArb, fc.integer({ min: 1, max: 1_000 }), (c, delta) => {
        const { rows, input, expense } = storedExpense(c);
        const unchanged = { paidBy: input.paidBy, ...asSent(rows) };

        editForm(expense);
        assert.deepEqual(getExpenseToSave(store.getState()), unchanged);

        const amount = store.getState().amount;
        actions().setAmount(toFixedNumber(c.amount + delta * Math.sign(c.amount)));
        actions().setAmount(amount);
        assert.deepEqual(getExpenseToSave(store.getState()), unchanged);

        const payers = store.getState().payers!;
        actions().setPaidBy(store.getState().participants[0]!);
        assert.equal(getExpenseToSave(store.getState()).payers, undefined);
        actions().setPayers(payers);
        assert.deepEqual(getExpenseToSave(store.getState()), unchanged);
      }),
      fcOptions(300),
    );
  });

  void it('saves new payers through the same checks as the server', () => {
    fc.assert(
      fc.property(multiPayerCaseArb, (c) => {
        const { expense } = storedExpense(c);
        editForm(expense);
        // Everyone who paid now paid an equal part, the rest to the lowest id.
        const ids = store.getState().participants.map((p) => p.id);
        const abs = Math.abs(c.amount);
        const each = Math.floor(abs / ids.length);
        const payers: Payer[] = ids
          .map((userId, index) => ({
            userId,
            paid: Math.sign(c.amount) * (each + (0 === index ? abs - each * ids.length : 0)),
          }))
          .filter((payer) => 0 !== payer.paid);
        actions().setPayers(payers);
        const state = store.getState();
        const toSave = getExpenseToSave(state);
        assert.equal(sumCents(toSave.payers ?? [{ amount: state.amount }]), c.amount);
        assert.doesNotThrow(() => serverAccepts(state.amount, state.splitType, toSave));
      }),
      fcOptions(300),
    );
  });
});

void describe('the multiple people option', () => {
  const people = [createUser(1), createUser(2)];
  const form = {
    payers: null,
    splitType: SplitType.EQUAL,
    recurrence: null,
    hasRecurringRule: false,
    participants: people as Participant[],
  };

  void it('is off unless the server flag is on', () => {
    assert.equal(isMultiPayerUiEnabled(undefined), false);
    assert.equal(isMultiPayerUiEnabled(''), false);
    assert.equal(isMultiPayerUiEnabled('false'), false);
    assert.equal(isMultiPayerUiEnabled('1'), false);
    assert.equal(isMultiPayerUiEnabled('true'), true);
    assert.equal(isMultiPayerUiEnabled(' TRUE '), true);
    const saved = process.env.MULTI_PAYER_UI_ENABLED;
    delete process.env.MULTI_PAYER_UI_ENABLED;
    assert.equal(isMultiPayerUiEnabled(), false);
    if (undefined !== saved) {
      process.env.MULTI_PAYER_UI_ENABLED = saved;
    }
  });

  void it('is hidden when the flag is off, and shown when it is on', () => {
    assert.equal(canChooseSeveralPayers(form, false), false);
    assert.equal(canChooseSeveralPayers(form, true), true);
    const render = (showSeveralPayers: boolean) =>
      renderToString(
        createElement(PaidByOptions, {
          // Without people, so only the option itself renders (no avatars on the server).
          participants: [],
          paidById: 1,
          isSeveral: false,
          showSeveralPayers,
          onSelectPayer: () => undefined,
          onSelectSeveral: () => undefined,
        }),
      );
    assert.ok(!render(canChooseSeveralPayers(form, false)).includes('several-payers'));
    assert.ok(render(canChooseSeveralPayers(form, true)).includes('several-payers'));
  });

  void it('is not offered for payments, repeating expenses or one person', () => {
    assert.equal(canChooseSeveralPayers({ ...form, splitType: SplitType.SETTLEMENT }, true), false);
    assert.equal(canChooseSeveralPayers({ ...form, recurrence: 'MONTHLY' }, true), false);
    assert.equal(canChooseSeveralPayers({ ...form, hasRecurringRule: true }, true), false);
    assert.equal(canChooseSeveralPayers({ ...form, participants: [people[0]!] }, true), false);
    // A pending invite can't pay.
    assert.equal(
      canChooseSeveralPayers({ ...form, participants: [people[0]!, createUser(-1)] }, true),
      false,
    );
  });

  void it('stays shown for an expense several people already paid, whatever the flag', () => {
    assert.equal(
      canChooseSeveralPayers(
        {
          ...form,
          payers: [
            { userId: 1, paid: 1 },
            { userId: 2, paid: 1 },
          ],
        },
        false,
      ),
      true,
    );
  });
});

void describe('the web client', () => {
  void it('tells the server it supports several payers', async () => {
    const { CLIENT_FEATURE_HEADERS } = await import('~/utils/api');
    assert.deepEqual(CLIENT_FEATURE_HEADERS, { [CLIENT_FEATURES_HEADER]: MULTI_PAYER_FEATURE });
    assert.ok(
      parseClientFeatures(CLIENT_FEATURE_HEADERS[CLIENT_FEATURES_HEADER]).includes(
        MULTI_PAYER_FEATURE,
      ),
    );
  });
});

void describe('naming the payers', () => {
  const row = (userId: number, name: string, paid: number | null) => ({
    userId,
    paid,
    user: { name, email: null },
  });

  void it('names two payers, or the first and how many others, who paid the most first', () => {
    assert.equal(summarizePayers([row(1, 'Ana', null), row(2, 'Ben', null)], 1), null);
    assert.deepEqual(summarizePayers([row(1, 'Ana', 4_000), row(2, 'Ben', 8_000)], 9), {
      actor: 'other',
      name: 'Ben',
      other: 'Ana',
      count: 1,
    });
    assert.deepEqual(
      summarizePayers([row(1, 'Ana', 4_000), row(2, 'Ben', 8_000), row(3, 'Cy', 0)], 2),
      { actor: 'you', name: 'Ana', other: 'Ana', count: 1 },
    );
    assert.deepEqual(
      summarizePayers(
        [row(1, 'Ana', 1_000), row(2, 'Ben', 8_000), row(3, 'Cy', 3_000), row(4, 'Dee', 0)],
        9,
      ),
      { actor: 'other', name: 'Ben', other: 'Cy', count: 2 },
    );
  });
});

/** What each person owes as the form shows it: (all of it for `paidBy`) minus their amount. */
const shownOwed = () => {
  const state = store.getState();
  const amountCents = toInteger(state.amount);
  return Object.fromEntries(
    state.participants.map((p) => [
      p.id,
      // `|| 0`: -0 and 0 are the same cents.
      (p.id === state.paidBy?.id ? amountCents : 0) - toInteger(p.amount ?? 0) || 0,
    ]),
  );
};

/** What each person owes in what would be sent: what they paid minus their amount. */
const sentOwed = (toSave: ReturnType<typeof getExpenseToSave>, amountCents: number) => {
  const paid = new Map(
    toSave.payers
      ? toSave.payers.map((p) => [p.userId, toInteger(p.amount)])
      : [[toSave.paidBy, amountCents]],
  );
  return Object.fromEntries(
    toSave.participants.map((p) => [
      p.userId,
      (paid.get(p.userId) ?? 0) - toInteger(p.amount) || 0,
    ]),
  );
};

/** `total` (≥ 0) cut into `parts` whole non-negative pieces. */
const cutsArb = (total: number, parts: number) =>
  fc
    .array(fc.integer({ min: 0, max: total }), { minLength: parts - 1, maxLength: parts - 1 })
    .map((cuts) => {
      const sorted = [...cuts].sort((a, b) => a - b);
      return [...sorted, total].map((cut, i) => cut - (0 === i ? 0 : sorted[i - 1]!));
    });

/**
 * A stored expense whose owed shares are anything that adds up (so also imported ones that its
 * split type can't express, e.g. 80/20 marked EQUAL), paid by one or several people.
 */
const storedSharesArb = fc
  .record({
    ids: fc.uniqueArray(fc.integer({ min: 1, max: 10_000 }), { minLength: 2, maxLength: 8 }),
    abs: fc.oneof(
      fc.integer({ min: 1, max: 100_000 }),
      fc.integer({ min: 1, max: MAX_AMOUNT_CENTS }),
    ),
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
      // Payer changes to make: one person, or several with these parts.
      changes: fc.array(
        fc.oneof(
          fc.integer({ min: 0, max: ids.length - 1 }).map((index) => ({ one: index })),
          cutsArb(abs, ids.length).map((parts) => ({ parts })),
        ),
        { minLength: 1, maxLength: 4 },
      ),
    }),
  );

void describe('changing who paid', () => {
  void it('keeps an imported 80/20 split marked equal when two people pay', () => {
    const [alice, bob] = [createUser(1), createUser(2)];
    store.getState().actions.setCurrentUser(alice);
    actions().resetState();
    store.setState(
      getEditFormState({
        amount: 10_000,
        splitType: SplitType.EQUAL,
        category: 'general',
        currency: 'USD',
        name: 'Imported',
        expenseDate: new Date('2026-12-01'),
        fileKey: null,
        group: null,
        paidByUser: alice,
        expenseParticipants: [
          { amount: 2_000, paid: null, user: alice },
          { amount: -2_000, paid: null, user: bob },
        ],
        recurring: null,
      }),
    );
    assert.deepEqual(shownOwed(), { 1: 8_000, 2: 2_000 });
    actions().setPayers([
      { userId: 1, paid: 5_000 },
      { userId: 2, paid: 5_000 },
    ]);
    assert.deepEqual(shownOwed(), { 1: 8_000, 2: 2_000 });
    const toSave = getExpenseToSave(store.getState());
    assert.deepEqual(toSave.participants, [
      { userId: 1, amount: -30 },
      { userId: 2, amount: 30 },
    ]);
    // Bob paying it all instead: still 80/20.
    actions().setPaidBy(bob);
    assert.deepEqual(shownOwed(), { 1: 8_000, 2: 2_000 });
    assert.deepEqual(getExpenseToSave(store.getState()).participants, [
      { userId: 1, amount: -80 },
      { userId: 2, amount: 80 },
    ]);
  });

  void it('never changes anyone’s owed share, for any stored expense', () => {
    let saved = 0;
    fc.assert(
      fc.property(storedSharesArb, ({ ids, amount, splitType, owed, paid, changes }) => {
        const sign = 0 > amount ? -1 : 1;
        const users = ids.map(createUser);
        const payers = ids
          .map((userId, index) => ({ userId, paid: sign * paid[index]! }))
          .filter((payer) => 0 !== payer.paid);
        const several = 1 < payers.length;
        const paidById = getPrimaryPayer(payers)!;
        const owedById = Object.fromEntries(ids.map((id, index) => [id, sign * owed[index]! || 0]));
        const rows = users.map((user) => {
          const userPaid = several
            ? payers.find((payer) => payer.userId === user.id)?.paid ?? 0
            : user.id === paidById
              ? amount
              : 0;
          return { amount: userPaid - owedById[user.id]!, paid: several ? userPaid : null, user };
        });

        actions().setCurrentUser(users[0]!);
        actions().resetState();
        store.setState(
          getEditFormState({
            amount,
            splitType,
            category: 'general',
            currency: 'USD',
            name: 'Stored',
            expenseDate: new Date('2026-12-01'),
            fileKey: null,
            group: null,
            paidByUser: users.find((u) => u.id === paidById)!,
            expenseParticipants: rows,
            recurring: null,
          }),
        );
        assert.deepEqual(shownOwed(), owedById);

        changes.forEach((change) => {
          if ('one' in change) {
            actions().setPaidBy(users[change.one]!);
          } else {
            actions().setPayers(
              ids.map((userId, index) => ({ userId, paid: sign * change.parts[index]! })),
            );
          }
          assert.deepEqual(shownOwed(), owedById);
          const state = store.getState();
          const toSave = getExpenseToSave(state);
          assert.deepEqual(sentOwed(toSave, amount), owedById);
          if (toSave.payers) {
            assert.doesNotThrow(() => serverAccepts(state.amount, splitType, toSave));
            saved += 1;
          }
        });
      }),
      fcOptions(1_000),
    );
    assert.ok(fcRuns(1_000) / 4 <= saved, String(saved));
  });
});

void describe('nobody chosen as payer', () => {
  const people = [createUser(1), createUser(2), createUser(3)];
  const lunch = {
    amount: 9_000,
    splitType: SplitType.EQUAL,
    participants: people.map((p) => ({ ...p, splitShare: 1 })),
  };

  void it('never picks someone when everyone who paid leaves', () => {
    openForm(lunch);
    actions().setPayers([
      { userId: 2, paid: 5_000 },
      { userId: 3, paid: 4_000 },
    ]);
    actions().removeParticipant(2);
    actions().removeParticipant(3);
    const state = store.getState();
    assert.deepEqual(state.payers, []);
    assert.equal(hasNoPayer(state), true);
    assert.throws(
      () => getExpenseToSave(state),
      (error: Error) => error instanceof InvalidExpenseError && NO_PAYER_MESSAGE === error.message,
    );
    // The option shows as not chosen, and the sheet can't be finished empty.
    assert.equal(getPayerDraftStatus(toInteger(state.amount), {}, [1]).isExact, false);
    // Choosing someone makes it saveable again.
    actions().setPaidBy(people[0]!);
    assert.equal(store.getState().payers, null);
    assert.equal(getExpenseToSave(store.getState()).paidBy, 1);
  });

  void it('falls back to the current user when the only payer leaves, as main does', () => {
    // Three people, Ben (2) paid it all; Ana (1) is the current user. Main: Ana becomes the payer
    // and the split is worked out again among who is left.
    openForm(lunch);
    actions().setPaidBy(people[1]!);
    actions().removeParticipant(2);
    const state = store.getState();
    assert.equal(state.payers, null);
    assert.equal(hasNoPayer(state), false);
    assert.equal(state.paidBy?.id, 1);
    const remaining = lunch.participants.filter((p) => 2 !== p.id);
    assert.deepEqual(
      state.participants,
      calculateParticipantSplit(toFixedNumber(lunch.amount), remaining, SplitType.EQUAL, people[0])
        .participants,
    );
    assert.deepEqual(getExpenseToSave(state), {
      paidBy: 1,
      participants: [
        { userId: 1, amount: 45 },
        { userId: 3, amount: -45 },
      ],
    });
  });

  void it('keeps the payers who are still in when only some leave', () => {
    openForm(lunch);
    actions().setPayers([
      { userId: 2, paid: 5_000 },
      { userId: 3, paid: 4_000 },
    ]);
    actions().removeParticipant(3);
    assert.deepEqual(store.getState().payers, [{ userId: 2, paid: 5_000 }]);
    assert.equal(hasNoPayer(store.getState()), false);
  });
});

void describe('lent or owed with a friend when several paid', () => {
  // 120 split four ways: Ana (1) paid 80 and is paidBy, Ben (2) paid 40. Ana owes Ben 10.
  const dinner = {
    paidBy: 1,
    name: 'Dinner',
    category: 'food',
    amount: 12_000,
    splitType: 'EQUAL',
    expenseDate: new Date('2026-12-05T20:00:00Z'),
    currency: 'USD',
    expenseParticipants: [
      { userId: 1, amount: 5_000 },
      { userId: 2, amount: 1_000 },
      { userId: 3, amount: -3_000 },
      { userId: 4, amount: -3_000 },
    ],
  };

  void it('says Ben lent 10 to Ana, and Ana owes Ben 10', () => {
    assert.equal(getNetWithFriend(dinner, 2, 1), 1_000);
    assert.equal(getNetWithFriend(dinner, 1, 2), -1_000);
    assert.equal(getNetShareLabel(getNetWithFriend(dinner, 2, 1)).kind, 'lent');
    assert.equal(getNetShareLabel(getNetWithFriend(dinner, 1, 2)).kind, 'owe');
    // Ben and Cy: Cy's balance goes to Ana, so nothing between them.
    assert.equal(getNetWithFriend(dinner, 2, 3), 0);
    assert.equal(hasShareWithFriend(dinner, 2, 3), false);
    assert.equal(hasShareWithFriend(dinner, 2, 1), true);
  });

  void it('exports it in the right column of the friend CSV', () => {
    const lentOwed = (row: (string | number)[]) => row.slice(7);
    assert.deepEqual(lentOwed(toFriendCsvRow(dinner, 2, 1, 'Ana')), ['10.00', 0, 0]);
    assert.deepEqual(lentOwed(toFriendCsvRow(dinner, 1, 2, 'Ben')), [0, '10.00', 0]);
    assert.deepEqual(lentOwed(toFriendCsvRow(dinner, 3, 1, 'Ana')), [0, '30.00', 0]);
    assert.deepEqual(lentOwed(toFriendCsvRow(dinner, 1, 3, 'Cy')), ['30.00', 0, 0]);
    assert.equal(toFriendCsvRow(dinner, 2, 1, 'Ana')[0], 'Ana');
  });

  void it('keeps single-payer rows as they were, refunds included', () => {
    const lunch = {
      ...dinner,
      amount: 3_000,
      expenseParticipants: [
        { userId: 1, amount: 2_000 },
        { userId: 2, amount: -1_000 },
        { userId: 3, amount: -1_000 },
      ],
    };
    assert.deepEqual(toFriendCsvRow(lunch, 1, 2, 'Ben').slice(7), ['10.00', 0, 0]);
    assert.deepEqual(toFriendCsvRow(lunch, 2, 1, 'Ana').slice(7), [0, '10.00', 0]);
    const refund = {
      ...lunch,
      amount: -3_000,
      expenseParticipants: lunch.expenseParticipants.map((p) => ({ ...p, amount: -p.amount })),
    };
    // Ana got the refund and owes Ben his part of it.
    assert.deepEqual(toFriendCsvRow(refund, 1, 2, 'Ben').slice(7), [0, '10.00', 0]);
    assert.deepEqual(toFriendCsvRow(refund, 2, 1, 'Ana').slice(7), ['10.00', 0, 0]);
  });
});
