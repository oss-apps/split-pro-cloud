/**
 * Example-based tests of every rule in the multi-payer money code, each with its exact message,
 * and the edit round trip. Written to close the gaps mutation testing found (see the PR).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType } from '@prisma/client';
import fc from 'fast-check';

import { calculateSplitShareBasedOnAmount } from '~/store/addStore';
import {
  formatPayerNames,
  getBalanceRows,
  getPrimaryPayer,
  getStoredPayers,
  MULTI_PAYER_UPDATE_MESSAGE,
  isMultiPayer,
  orderPayers,
  normalizePayers,
  toStoredParticipants,
} from '~/utils/multiPayer';
import { computePositions, toAnchoredAmounts, toExpenseInput } from '~/utils/multiPayerSplit';
import { MAX_AMOUNT_CENTS, toFixedNumber } from '~/utils/numbers';
import { InvalidExpenseError } from '~/utils/splits';

import { createUser, expenseCaseArb, fcOptions } from './helpers/multiPayerArbitraries';

const people = (shares: number[]) =>
  shares.map((splitShare, i) => ({ ...createUser(i + 1), splitShare }));

const throwsWith = (fn: () => unknown, message: string) =>
  assert.throws(fn, (error: Error) => {
    assert.ok(error instanceof InvalidExpenseError);
    assert.equal(error.message, message);
    return true;
  });

const TOO_LARGE = /This amount is too large/;

void describe('computePositions refuses', () => {
  const four = people([1, 1, 1, 1]);
  const save = (
    amount: number,
    payers: { userId: number; paid: number }[],
    splitType: SplitType = SplitType.EQUAL,
    who = four,
  ) => computePositions(amount, who, splitType, payers);

  void it('amounts beyond int4, and accepts int4 max itself', () => {
    assert.throws(
      () => save(MAX_AMOUNT_CENTS + 1, [{ userId: 1, paid: MAX_AMOUNT_CENTS + 1 }]),
      TOO_LARGE,
    );
    assert.throws(() => save(1.5, [{ userId: 1, paid: 1.5 }]), TOO_LARGE);
    const max = save(MAX_AMOUNT_CENTS, [
      { userId: 1, paid: MAX_AMOUNT_CENTS - 1 },
      { userId: 2, paid: 1 },
    ]);
    assert.equal(
      max.reduce((s, p) => s + p.owed, 0),
      MAX_AMOUNT_CENTS,
    );
    assert.equal(
      save(-MAX_AMOUNT_CENTS, [{ userId: 1, paid: -MAX_AMOUNT_CENTS }]).reduce(
        (s, p) => s + p.owed,
        0,
      ),
      -MAX_AMOUNT_CENTS,
    );
  });

  void it('a zero amount, no payers, a duplicate or outside payer', () => {
    throwsWith(() => save(0, [{ userId: 1, paid: 0 }]), 'Enter an amount to split');
    throwsWith(() => save(100, []), 'An expense needs a payer');
    throwsWith(
      () =>
        save(100, [
          { userId: 1, paid: 50 },
          { userId: 1, paid: 50 },
        ]),
      'Each payer can only be listed once',
    );
    throwsWith(
      () => save(100, [{ userId: 9, paid: 100 }]),
      'Every payer must be part of the expense',
    );
    throwsWith(
      () =>
        save(100, [
          { userId: 1, paid: 50 },
          { userId: 9, paid: 50 },
        ]),
      'Every payer must be part of the expense',
    );
  });

  void it('paid amounts with the wrong sign, not whole cents, or not adding up', () => {
    const sign = 'Paid amounts must have the same sign as the expense';
    throwsWith(
      () =>
        save(100, [
          { userId: 1, paid: 150 },
          { userId: 2, paid: -50 },
        ]),
      sign,
    );
    throwsWith(
      () =>
        save(-100, [
          { userId: 1, paid: -150 },
          { userId: 2, paid: 50 },
        ]),
      sign,
    );
    throwsWith(() => save(-100, [{ userId: 1, paid: 100 }]), sign);
    throwsWith(
      () =>
        save(100, [
          { userId: 1, paid: 99.5 },
          { userId: 2, paid: 0.5 },
        ]),
      sign,
    );
    throwsWith(
      () =>
        save(100, [
          { userId: 1, paid: 60 },
          { userId: 2, paid: 39 },
        ]),
      'Paid amounts must add up to the expense amount',
    );
  });

  void it('several payers on a payment, but not one payer listed with others at zero', () => {
    const pair = people([0, 0]);
    throwsWith(
      () =>
        save(
          100,
          [
            { userId: 1, paid: 60 },
            { userId: 2, paid: 40 },
          ],
          SplitType.SETTLEMENT,
          pair,
        ),
      'A payment has only one payer',
    );
    const ok = save(
      100,
      [
        { userId: 1, paid: 100 },
        { userId: 2, paid: 0 },
      ],
      SplitType.SETTLEMENT,
      pair,
    );
    assert.deepEqual(
      ok.map((p) => p.net),
      [100, -100],
    );
  });

  void it('a split that does not add up', () => {
    throwsWith(
      () =>
        save(
          100,
          [
            { userId: 1, paid: 60 },
            { userId: 2, paid: 40 },
          ],
          SplitType.PERCENTAGE,
          people([50, 40, 0, 0]),
        ),
      'The split does not add up to the expense amount',
    );
    // Adjustments over the amount: the shares shown still add up to it, but it isn't a split.
    throwsWith(
      () =>
        save(
          100,
          [
            { userId: 1, paid: 60 },
            { userId: 2, paid: 40 },
          ],
          SplitType.ADJUSTMENT,
          // Shown as 1.25 and -0.25, which add up to 1.00.
          people([1.5, 0]),
        ),
      'The split does not add up to the expense amount',
    );
  });

  void it('a net beyond int4: a payer whose negative adjustment lifts what they are owed', () => {
    // Ana's adjustment makes her owe exactly -X (X = int4 max - 51), within int4; Ben and Cy
    // owe (1.00 + X) / 2 each. Ana paid 0.99, so her net, 0.99 + X, would pass int4.
    // x is chosen so that (1.00 + x) / 2 is whole cents: adjustments are money.
    const x = MAX_AMOUNT_CENTS - 51;
    const r = (100 + x) / 2;
    assert.throws(
      () =>
        save(
          100,
          [
            { userId: 1, paid: 99 },
            { userId: 2, paid: 1 },
          ],
          SplitType.ADJUSTMENT,
          people([toFixedNumber(-(x + r)), 0, 0]),
        ),
      TOO_LARGE,
    );
    // A net of exactly int4 max is fine: Ana paid it all and isn't in the split.
    const positions = save(
      MAX_AMOUNT_CENTS,
      [{ userId: 1, paid: MAX_AMOUNT_CENTS }],
      SplitType.EQUAL,
      people([0, 1]),
    );
    assert.deepEqual(
      positions.map((p) => p.net),
      [MAX_AMOUNT_CENTS, -MAX_AMOUNT_CENTS],
    );
  });

  void it('payers who paid nothing do not count: the primary payer is among those who paid', () => {
    const positions = save(100, [
      { userId: 1, paid: 0 },
      { userId: 3, paid: 100 },
    ]);
    assert.equal(toExpenseInput(positions).paidBy, 3);
    assert.deepEqual(toExpenseInput(positions).payers, [{ userId: 3, amount: 1 }]);
  });
});

void describe('normalizePayers', () => {
  const ids = [1, 2, 3];
  void it('returns payers in cents, sorted by user id, without those who paid nothing', () => {
    assert.deepEqual(
      normalizePayers(1.2, 3, ids, [
        { userId: 3, amount: 0.8 },
        { userId: 2, amount: 0 },
        { userId: 1, amount: 0.4 },
      ]),
      [
        { userId: 1, paid: 40 },
        { userId: 3, paid: 80 },
      ],
    );
  });

  void it('returns null for no payers or one payer', () => {
    assert.equal(normalizePayers(1.2, 1, ids, undefined), null);
    assert.equal(
      normalizePayers(1.2, 1, ids, [
        { userId: 1, amount: 1.2 },
        { userId: 2, amount: 0 },
      ]),
      null,
    );
  });

  void it('refuses each problem with its own message', () => {
    throwsWith(
      () => normalizePayers(1, 1, ids, [{ userId: 1, amount: Number.NaN }]),
      'Paid amounts are not valid',
    );
    throwsWith(
      () => normalizePayers(Number.NaN, 1, ids, [{ userId: 1, amount: 1 }]),
      'Paid amounts are not valid',
    );
    throwsWith(
      () => normalizePayers(1, 1, ids, [{ userId: 1, amount: Number.POSITIVE_INFINITY }]),
      'Paid amounts are not valid',
    );
    assert.throws(
      () =>
        normalizePayers(1, 1, ids, [
          { userId: 1, amount: (MAX_AMOUNT_CENTS + 1) / 100 },
          { userId: 2, amount: -MAX_AMOUNT_CENTS / 100 },
        ]),
      TOO_LARGE,
    );
    assert.throws(() => normalizePayers((MAX_AMOUNT_CENTS + 1) / 100, 1, ids, []), TOO_LARGE);
    throwsWith(
      () =>
        normalizePayers(1, 1, ids, [
          { userId: 1, amount: 0.5 },
          { userId: 1, amount: 0.5 },
        ]),
      'Each payer can only be listed once',
    );
    throwsWith(
      () => normalizePayers(1, 1, ids, [{ userId: 7, amount: 1 }]),
      'Every payer must be part of the expense',
    );
    throwsWith(
      () =>
        normalizePayers(1, 1, ids, [
          { userId: 1, amount: 1.5 },
          { userId: 2, amount: -0.5 },
        ]),
      'Paid amounts must have the same sign as the expense',
    );
    throwsWith(
      () =>
        normalizePayers(1, 1, ids, [
          { userId: 1, amount: 0.5 },
          { userId: 2, amount: 0.49 },
        ]),
      'Paid amounts must add up to the expense amount',
    );
    throwsWith(
      () =>
        normalizePayers(1, 2, ids, [
          { userId: 1, amount: 0.6 },
          { userId: 2, amount: 0.4 },
        ]),
      'The payer must be whoever paid the most',
    );
  });
});

void describe('toStoredParticipants with several payers', () => {
  const payers = [
    { userId: 1, paid: 80 },
    { userId: 2, paid: 40 },
  ];
  const save = (
    participants: { userId: number; amount: number }[],
    splitType: SplitType = SplitType.EQUAL,
    amount = 1.2,
  ) => toStoredParticipants({ amount, paidBy: 1, participants, payers, splitType });
  const dinner = [
    { userId: 1, amount: 0.5 },
    { userId: 2, amount: 0.1 },
    { userId: 3, amount: -0.3 },
    { userId: 4, amount: -0.3 },
  ];

  void it('stores nets and paid in cents', () => {
    assert.deepEqual(save(dinner), [
      { userId: 1, amount: 50, paid: 80 },
      { userId: 2, amount: 10, paid: 40 },
      { userId: 3, amount: -30, paid: 0 },
      { userId: 4, amount: -30, paid: 0 },
    ]);
  });

  void it('refuses each problem with its own message', () => {
    throwsWith(
      () => save([...dinner.slice(0, 3), { userId: 4, amount: Number.NaN }]),
      'Expense amount is not valid',
    );
    assert.throws(
      () =>
        save(
          [
            { userId: 1, amount: (MAX_AMOUNT_CENTS + 1) / 100 },
            { userId: 2, amount: -(MAX_AMOUNT_CENTS + 1) / 100 },
          ],
          SplitType.EXACT,
        ),
      TOO_LARGE,
    );
    assert.throws(() => save(dinner, SplitType.EQUAL, (MAX_AMOUNT_CENTS + 1) / 100), TOO_LARGE);
    // One row beyond int4 among valid ones; a row of exactly int4 max is fine.
    const big = (
      rows: { userId: number; amount: number }[],
      payers = [
        { userId: 1, paid: MAX_AMOUNT_CENTS - 1 },
        { userId: 2, paid: 1 },
      ],
    ) =>
      toStoredParticipants({
        amount: MAX_AMOUNT_CENTS / 100,
        paidBy: 1,
        participants: rows,
        payers,
        splitType: SplitType.EXACT,
      });
    assert.throws(
      () =>
        big([
          { userId: 1, amount: (MAX_AMOUNT_CENTS + 1) / 100 },
          { userId: 2, amount: -MAX_AMOUNT_CENTS / 100 },
          { userId: 3, amount: -0.01 },
        ]),
      TOO_LARGE,
    );
    // A row of exactly int4 max (Ana paid it all and owes nothing; Ben owes it all) is fine.
    assert.deepEqual(
      big(
        [
          { userId: 1, amount: MAX_AMOUNT_CENTS / 100 },
          { userId: 2, amount: -MAX_AMOUNT_CENTS / 100 },
        ],
        [
          { userId: 1, paid: MAX_AMOUNT_CENTS },
          { userId: 2, paid: 0 },
        ],
      ).map((row) => row.amount),
      [MAX_AMOUNT_CENTS, -MAX_AMOUNT_CENTS],
    );
    // A share beyond int4 (Ben owing more than the largest amount) is refused.
    throwsWith(
      () =>
        big([
          { userId: 1, amount: MAX_AMOUNT_CENTS / 100 },
          { userId: 2, amount: -MAX_AMOUNT_CENTS / 100 },
        ]),
      'Participant amounts do not match the expense amount',
    );
    throwsWith(
      () => save([...dinner, { userId: 4, amount: 0 }]),
      'Expense participants must be unique',
    );
    throwsWith(
      () => save([...dinner.slice(0, 3), { userId: 4, amount: -0.31 }]),
      'Participant amounts must add up to the expense amount',
    );
    throwsWith(() => save(dinner, SplitType.SETTLEMENT), 'A payment has only one payer');
  });

  void it('keeps every share between nothing and the amount for EQUAL, PERCENTAGE and SHARE', () => {
    // Bob would get 10 back from a split he is in: a negative share.
    const negativeShare = [
      { userId: 1, amount: 0.3 },
      { userId: 2, amount: 0.5 },
      { userId: 3, amount: -0.4 },
      { userId: 4, amount: -0.4 },
    ];
    [SplitType.EQUAL, SplitType.PERCENTAGE, SplitType.SHARE].forEach((splitType) =>
      throwsWith(
        () => save(negativeShare, splitType),
        'Participant amounts do not match the expense amount',
      ),
    );
    // EXACT and ADJUSTMENT keep today's rules: no such bound, as for one payer.
    assert.equal(save(negativeShare, SplitType.EXACT).length, 4);
    assert.equal(save(negativeShare, SplitType.ADJUSTMENT).length, 4);
  });
});

void describe('small helpers', () => {
  void it('the message old apps get', () => {
    assert.equal(
      MULTI_PAYER_UPDATE_MESSAGE,
      'Several people paid for this expense. Update SplitPro to change its amount, payers or split.',
    );
  });

  void it('getPrimaryPayer of nobody is undefined', () => {
    assert.equal(getPrimaryPayer([]), undefined);
  });

  void it('isMultiPayer: any row with paid; none for no rows', () => {
    assert.equal(isMultiPayer([]), false);
    assert.equal(isMultiPayer([{ paid: null }, { paid: null }]), false);
    assert.equal(isMultiPayer([{ paid: null }, { paid: 0 }]), true);
    assert.deepEqual(getStoredPayers([{ userId: 1, amount: 0, paid: null }]), null);
  });

  void it('orderPayers: most paid first, ties by lowest id, refunds by size, no one who paid 0', () => {
    const rows = [
      { userId: 7, paid: 40 },
      { userId: 3, paid: 0 },
      { userId: 5, paid: 40 },
      { userId: 9, paid: 80 },
      { userId: 2, paid: null },
      { userId: 4, paid: 40 },
    ];
    const expected = [9, 4, 5, 7];
    fc.assert(
      fc.property(fc.shuffledSubarray(rows, { minLength: rows.length }), (shuffled) => {
        assert.deepEqual(
          orderPayers(shuffled).map((row) => row.userId),
          expected,
        );
      }),
      fcOptions(200),
    );
    assert.deepEqual(
      orderPayers([
        { userId: 1, paid: -10 },
        { userId: 2, paid: -30 },
      ]).map((row) => row.userId),
      [2, 1],
    );
  });

  void it('formatPayerNames of nobody is empty', () => {
    assert.equal(formatPayerNames([]), '');
  });

  void it('getBalanceRows skips the payer and mirrors everyone else', () => {
    assert.deepEqual(
      getBalanceRows(
        2,
        [
          { userId: 2, amount: 7 },
          { userId: 1, amount: -7 },
        ],
        1,
      ),
      [
        { userId: 1, friendId: 2, amount: -7 },
        { userId: 2, friendId: 1, amount: 7 },
      ],
    );
    assert.deepEqual(
      getBalanceRows(
        2,
        [
          { userId: 2, amount: 7 },
          { userId: 1, amount: -7 },
        ],
        -1,
      ),
      [
        { userId: 1, friendId: 2, amount: 7 },
        { userId: 2, friendId: 1, amount: -7 },
      ],
    );
  });
});

void describe('edit round trip', () => {
  void it('toAnchoredAmounts gives the single-payer view of a stored multi-payer expense', () => {
    assert.deepEqual(
      toAnchoredAmounts(
        12_000,
        [
          { userId: 1, paid: 8_000, net: 5_000 },
          { userId: 2, paid: 4_000, net: 1_000 },
          { userId: 3, paid: 0, net: -3_000 },
        ],
        1,
      ),
      [
        { userId: 1, amount: 9_000 },
        { userId: 2, amount: -3_000 },
        { userId: 3, amount: -3_000 },
      ],
    );
  });

  void it('reopening a stored multi-payer expense and saving it moves no cent', () => {
    fc.assert(
      fc.property(expenseCaseArb({ amounts: fc.integer({ min: 1, max: 1_000_000 }) }), (c) => {
        let positions;
        try {
          positions = computePositions(c.amount, c.participants, c.splitType, c.payers);
        } catch (error) {
          // Only a split the split screen would refuse is skipped; anything else is a bug.
          if (!(error instanceof InvalidExpenseError)) {
            throw error;
          }
          fc.pre(false);
          return;
        }
        const { paidBy } = toExpenseInput(positions);
        const anchor = c.participants.find((p) => p.id === paidBy)!;
        const anchored = toAnchoredAmounts(c.amount, positions, paidBy);
        // What the edit screen rebuilds the split inputs from, with today's single-payer code.
        const rebuilt = calculateSplitShareBasedOnAmount(
          toFixedNumber(c.amount),
          c.participants.map((p) => ({
            ...p,
            amount: toFixedNumber(anchored.find((a) => a.userId === p.id)!.amount),
          })),
          c.splitType,
          anchor,
        );
        const again = computePositions(c.amount, rebuilt, c.splitType, c.payers);
        assert.deepStrictEqual(
          again.map((p) => [p.userId, p.net || 0, p.paid]),
          positions.map((p) => [p.userId, p.net || 0, p.paid]),
        );
      }),
      fcOptions(1_500),
    );
  });
});
