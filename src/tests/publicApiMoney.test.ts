/**
 * The public API's money core, without a database: amounts are parsed exactly, and the split it
 * computes from an API request is exactly what the web form computes for the same split, always
 * adds up, and is never accepted when an exact split, percentages or payers don't add up.
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SplitType } from '@prisma/client';
import fc from 'fast-check';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:5432/unused_test';

const { ApiError } = await import('~/server/api/public/errors');
const { formatMinor, parseAmount, parseHundredths, toMoney } = await import('~/server/api/public/money');
const { computeExpense } = await import('~/server/api/public/split');
const { calculateParticipantSplit } = await import('~/store/addStore');
const { toInteger } = await import('~/utils/numbers');

const errorCode = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof ApiError, `expected an ApiError, got ${String(error)}`);
    return error.code;
  }
  assert.fail('expected an error');
};

void describe('parseAmount', () => {
  void test('reads decimal strings exactly, in hundredths', () => {
    assert.equal(parseAmount('12.50', 'USD', 'amount'), 1250);
    assert.equal(parseAmount('0.01', 'USD', 'amount'), 1);
    assert.equal(parseAmount('12.5', 'USD', 'amount'), 1250);
    assert.equal(parseAmount('1500', 'JPY', 'amount'), 150000);
    assert.equal(parseAmount('21474836.47', 'USD', 'amount'), 2147483647);
    // 0.1 + 0.2 style float traps never apply: no floats are involved
    assert.equal(parseAmount('0.29', 'USD', 'amount'), 29);
    assert.equal(parseAmount('1.15', 'EUR', 'amount'), 115);
  });

  void test('rejects more decimals than the currency has, and anything not a plain decimal', () => {
    assert.equal(errorCode(() => parseAmount('1.234', 'USD', 'amount')), 'invalid_input');
    assert.equal(errorCode(() => parseAmount('1500.5', 'JPY', 'amount')), 'invalid_input');
    ['1,50', '-1.00', '1e3', '$5', ' 5', '', '.5', 'NaN', 'Infinity', '0x10'].forEach((value) =>
      assert.equal(errorCode(() => parseAmount(value, 'USD', 'amount')), 'invalid_input', value),
    );
    assert.equal(errorCode(() => parseAmount('21474836.48', 'USD', 'amount')), 'invalid_input');
    assert.equal(errorCode(() => parseAmount('0', 'USD', 'amount')), 'invalid_input');
    assert.equal(parseAmount('0', 'USD', 'amount', { allowZero: true }), 0);
  });

  void test('the message names the field and the fix', () => {
    try {
      parseAmount('1.234', 'USD', 'split.participants[1].amount');
    } catch (error) {
      assert.ok(error instanceof ApiError);
      assert.match(error.message, /split\.participants\[1\]\.amount/);
      assert.match(error.message, /at most 2 decimals/);
      assert.deepEqual(error.toBody().error.details, {
        issues: [{ field: 'split.participants[1].amount', message: 'USD amounts have at most 2 decimals, got "1.234"' }],
      });
    }
  });

  void test('round-trips with formatMinor for every stored amount', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2_147_483_647 }), (minor) => {
        assert.equal(parseAmount(formatMinor(minor), 'USD', 'amount'), minor);
        assert.deepEqual(toMoney(-minor, 'USD'), { currency: 'USD', amount: `-${formatMinor(minor)}`, minor: -minor });
      }),
    );
  });
});

void describe('parseHundredths', () => {
  void test('percentages and shares with at most 2 decimals', () => {
    assert.equal(parseHundredths('33.33', 'p', 100), 3333);
    assert.equal(parseHundredths('100', 'p', 100), 10000);
    assert.equal(errorCode(() => parseHundredths('100.01', 'p', 100)), 'invalid_input');
    assert.equal(errorCode(() => parseHundredths('33.333', 'p', 100)), 'invalid_input');
    assert.equal(errorCode(() => parseHundredths('-1', 'p', 100)), 'invalid_input');
  });
});

/** Random people (unique ids), an amount and a split of each type that adds up. */
const ids = fc.uniqueArray(fc.integer({ min: 1, max: 10_000 }), { minLength: 1, maxLength: 8 });
const amountMinor = fc.integer({ min: 1, max: 50_000_000 });

const splitCase = fc
  .record({ ids, amountMinor, type: fc.constantFrom('equal', 'exact', 'percent', 'shares') })
  .chain(({ ids, amountMinor, type }) => {
    const n = ids.length;
    const parts = (total: number) =>
      fc.array(fc.integer({ min: 0, max: total }), { minLength: n - 1, maxLength: n - 1 }).map((cuts) => {
        const sorted = [...cuts, 0, total].sort((a, b) => a - b);
        return ids.map((_, i) => sorted[i + 1]! - sorted[i]!);
      });
    const values =
      'exact' === type
        ? parts(amountMinor)
        : 'percent' === type
          ? parts(10_000)
          : 'shares' === type
            ? fc.array(fc.integer({ min: 0, max: 1_000 }), { minLength: n, maxLength: n }).filter((v) => v.some(Boolean))
            : fc.constant(ids.map(() => 100));
    return fc.record({
      ids: fc.constant(ids),
      amountMinor: fc.constant(amountMinor),
      type: fc.constant(type as 'equal' | 'exact' | 'percent' | 'shares'),
      values,
      payerIndex: fc.integer({ min: 0, max: n }),
    });
  });

const SPLIT_TYPE = { equal: SplitType.EQUAL, exact: SplitType.EXACT, percent: SplitType.PERCENTAGE, shares: SplitType.SHARE };

const toSpecParticipant = (type: string, id: number, value: number) =>
  'exact' === type
    ? { user_id: id, amount: formatMinor(value) }
    : 'percent' === type
      ? { user_id: id, percent: formatMinor(value) }
      : 'shares' === type
        ? { user_id: id, shares: formatMinor(value) }
        : { user_id: id };

void describe('computeExpense', () => {
  void test('equals the web form, adds up exactly, and is never anything else', () => {
    fc.assert(
      fc.property(splitCase, ({ ids, amountMinor, type, values, payerIndex }) => {
        // The payer is one of the participants, or someone outside the split (index n).
        const payerId = payerIndex < ids.length ? ids[payerIndex]! : 20_000;
        const computed = computeExpense({
          amount: formatMinor(amountMinor),
          currency: 'USD',
          paidBy: payerId,
          split: { type, participants: ids.map((id, i) => toSpecParticipant(type, id, values[i]!)) },
          callerId: ids[0]!,
          multiPayerEnabled: false,
        });

        // What the web form sends for the same split (the payer, if not in it, shares nothing).
        const webParticipants = [
          ...ids.map((id, i) => ({ id, splitShare: values[i]! / 100 })),
          ...(payerIndex < ids.length ? [] : [{ id: payerId, splitShare: 0 }]),
        ];
        const web = calculateParticipantSplit(
          amountMinor / 100,
          webParticipants as never,
          SPLIT_TYPE[type],
          { id: payerId } as never,
        );
        assert.equal(web.canSplitScreenClosed, true);
        assert.deepEqual(
          computed.participants,
          web.participants.map((p) => ({ userId: p.id, amount: p.amount ?? 0 })),
        );

        const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
        assert.equal(sum(computed.rows.map((r) => r.owed)), amountMinor);
        assert.equal(sum(computed.rows.map((r) => r.paid)), amountMinor);
        assert.equal(sum(computed.rows.map((r) => r.net)), 0);
        computed.rows.forEach((row, i) => {
          assert.equal(row.net, row.paid - row.owed);
          assert.equal(toInteger(computed.participants[i]!.amount), row.net);
          if ('exact' === type && i < ids.length) {
            assert.equal(row.owed, values[i]);
          }
          if ('exact' !== type) {
            assert.ok(0 <= row.owed && row.owed <= amountMinor);
          }
        });
      }),
      { numRuns: 400 },
    );
  });

  void test('never accepts an exact split that does not add up to the amount', () => {
    fc.assert(
      fc.property(
        ids,
        amountMinor,
        fc.array(fc.integer({ min: 0, max: 60_000_000 }), { minLength: 8, maxLength: 8 }),
        (ids, amountMinor, raw) => {
          const values = ids.map((_, i) => raw[i]!);
          fc.pre(values.reduce((a, b) => a + b, 0) !== amountMinor);
          const code = errorCode(() =>
            computeExpense({
              amount: formatMinor(amountMinor),
              currency: 'USD',
              split: { type: 'exact', participants: ids.map((id, i) => ({ user_id: id, amount: formatMinor(values[i]!) })) },
              callerId: ids[0]!,
              multiPayerEnabled: true,
            }),
          );
          assert.ok(['amounts_do_not_add_up', 'invalid_input'].includes(code), code);
        },
      ),
      { numRuns: 300 },
    );
  });

  void test('never accepts percentages that do not add up to 100', () => {
    fc.assert(
      fc.property(ids, fc.array(fc.integer({ min: 0, max: 10_000 }), { minLength: 8, maxLength: 8 }), (ids, raw) => {
        const values = ids.map((_, i) => raw[i]!);
        fc.pre(values.reduce((a, b) => a + b, 0) !== 10_000);
        assert.equal(
          errorCode(() =>
            computeExpense({
              amount: '100.00',
              currency: 'USD',
              split: { type: 'percent', participants: ids.map((id, i) => ({ user_id: id, percent: formatMinor(values[i]!) })) },
              callerId: ids[0]!,
              multiPayerEnabled: true,
            }),
          ),
          'amounts_do_not_add_up',
        );
      }),
    );
  });

  void test('several payers: exact, and only when they add up and the feature is on', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 10_000 }), { minLength: 2, maxLength: 6 }),
        amountMinor,
        fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 6, maxLength: 6 }),
        (ids, amountMinor, weights) => {
          fc.pre(amountMinor >= ids.length);
          // Everyone pays a part (at least a cent each), adding up exactly
          const w = ids.map((_, i) => weights[i]!);
          const total = w.reduce((a, b) => a + b, 0);
          const paid = w.map((x) => 1 + Math.floor(((amountMinor - ids.length) * x) / total));
          paid[0] = paid[0]! + amountMinor - paid.reduce((a, b) => a + b, 0);
          const payers = ids.map((id, i) => ({ user_id: id, amount: formatMinor(paid[i]!) }));
          const split = { type: 'equal' as const, participants: ids.map((id) => ({ user_id: id })) };
          const args = { amount: formatMinor(amountMinor), currency: 'USD', split, callerId: ids[0]!, payers };

          assert.equal(errorCode(() => computeExpense({ ...args, multiPayerEnabled: false })), 'multi_payer_disabled');
          const computed = computeExpense({ ...args, multiPayerEnabled: true });
          const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
          assert.equal(sum(computed.rows.map((r) => r.paid)), amountMinor);
          assert.equal(sum(computed.rows.map((r) => r.owed)), amountMinor);
          assert.equal(sum(computed.rows.map((r) => r.net)), 0);
          assert.deepEqual(
            computed.rows.map((r) => r.paid),
            paid,
          );

          // One cent off: refused, with the totals
          const wrong = payers.map((p, i) => (0 === i ? { ...p, amount: formatMinor(paid[0]! + 1) } : p));
          assert.equal(
            errorCode(() => computeExpense({ ...args, payers: wrong, multiPayerEnabled: true })),
            'amounts_do_not_add_up',
          );
        },
      ),
      { numRuns: 200 },
    );
  });

  void test('says what to fix', () => {
    const base = { amount: '10.00', currency: 'USD', callerId: 1, multiPayerEnabled: false };
    assert.equal(errorCode(() => computeExpense({ ...base, split: { type: 'equal' } })), 'invalid_input');
    assert.equal(
      errorCode(() =>
        computeExpense({ ...base, split: { type: 'equal', participants: [{ user_id: 1 }, { user_id: 1 }] } }),
      ),
      'invalid_input',
    );
    assert.equal(
      errorCode(() =>
        computeExpense({ ...base, split: { type: 'exact', participants: [{ user_id: 1, percent: '50' }] } }),
      ),
      'invalid_input',
    );
    assert.equal(
      errorCode(() => computeExpense({ ...base, paidBy: 2, payers: [{ user_id: 2, amount: '10.00' }], split: { type: 'equal', participants: [{ user_id: 1 }] } })),
      'invalid_input',
    );
    // One payer listed in payers is a plain single-payer expense, even with the feature off
    const single = computeExpense({
      ...base,
      payers: [{ user_id: 2, amount: '10.00' }],
      split: { type: 'equal', participants: [{ user_id: 1 }, { user_id: 2 }] },
    });
    assert.equal(single.paidBy, 2);
    assert.equal(single.payers, undefined);
  });
});
