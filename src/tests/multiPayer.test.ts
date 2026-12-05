import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType, type User } from '@prisma/client';

import {
  type Participant,
  calculateParticipantSplit,
  calculateSplitShareBasedOnAmount,
} from '~/store/addStore';
import {
  type Payer,
  computePositions,
  getPrimaryPayer,
  legacyBalanceRows,
  sumRows,
  toAnchoredAmounts,
  toBalanceRows,
  toHubTransfers,
  toTransfers,
} from '~/utils/multiPayer';
import { toFixedNumber, toInteger } from '~/utils/numbers';
import { toBalancedParticipants } from '~/utils/splits';

const createUser = (id: number): User => ({
  id,
  name: `User ${id}`,
  email: `user-${id}@example.com`,
  emailVerified: null,
  deletedAt: null,
  createdAt: null,
  image: null,
  currency: 'USD',
});

const withShares = (shares: number[]): Participant[] =>
  shares.map((splitShare, index) => ({ ...createUser(index + 1), splitShare }));

// Small deterministic PRNG so the property tests are reproducible.
const prng = (seed: number) => () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};

/** Valid split inputs for `count` people and an amount in cents, for each split type. */
const randomShares = (rand: () => number, splitType: SplitType, count: number, cents: number) => {
  switch (splitType) {
    case SplitType.EQUAL:
      return Array.from({ length: count }, (_, i) => (0 === i || 0.2 < rand() ? 1 : 0));
    case SplitType.PERCENTAGE: {
      const raw = Array.from({ length: count }, () => Math.floor(rand() * 50));
      const total = raw.reduce((a, b) => a + b, 0) || 1;
      const hundredths = raw.map((value) => Math.floor((value / total) * 10_000));
      hundredths[0] += 10_000 - hundredths.reduce((a, b) => a + b, 0);
      return hundredths.map((value) => value / 100);
    }
    case SplitType.SHARE:
      return Array.from({ length: count }, (_, i) => (0 === i ? 1 : Math.floor(rand() * 4)));
    case SplitType.EXACT: {
      const parts = Array.from({ length: count }, () => Math.floor(rand() * cents));
      const total = parts.reduce((a, b) => a + b, 0) || 1;
      const exact = parts.map((value) => Math.floor((value / total) * cents));
      exact[0] += cents - exact.reduce((a, b) => a + b, 0);
      return exact.map(toFixedNumber);
    }
    default: {
      // ADJUSTMENT: small extras that never exceed the amount.
      const budget = Math.floor(cents / 2);
      return Array.from({ length: count }, () =>
        toFixedNumber(Math.floor((rand() * budget) / count)),
      );
    }
  }
};

/** Splits `amount` cents into `count` paid amounts with the amount's sign. */
const randomPaid = (rand: () => number, amount: number, count: number) => {
  const sign = 0 > amount ? -1 : 1;
  const abs = Math.abs(amount);
  const cuts = Array.from({ length: count - 1 }, () => Math.floor(rand() * (abs + 1))).sort(
    (a, b) => a - b,
  );
  return [...cuts, abs].map((cut, i) => sign * (cut - (0 === i ? 0 : cuts[i - 1]!)));
};

const SPLIT_TYPES = [
  SplitType.EQUAL,
  SplitType.PERCENTAGE,
  SplitType.SHARE,
  SplitType.EXACT,
  SplitType.ADJUSTMENT,
];

void describe('multi-payer: the dinner example', () => {
  // Dinner 120.00: Alice (1) paid 80, Bob (2) paid 40, split equally among 4.
  const positions = computePositions(12_000, withShares([1, 1, 1, 1]), SplitType.EQUAL, [
    { userId: 1, paid: 8_000 },
    { userId: 2, paid: 4_000 },
  ]);

  void it('nets are paid minus owed', () => {
    assert.deepEqual(positions, [
      { userId: 1, paid: 8_000, owed: 3_000, net: 5_000 },
      { userId: 2, paid: 4_000, owed: 3_000, net: 1_000 },
      { userId: 3, paid: 0, owed: 3_000, net: -3_000 },
      { userId: 4, paid: 0, owed: 3_000, net: -3_000 },
    ]);
  });

  void it('debts are spread over the payers in proportion to what they are owed', () => {
    assert.deepEqual(toTransfers(positions), [
      { from: 3, to: 1, amount: 2_500 },
      { from: 3, to: 2, amount: 500 },
      { from: 4, to: 1, amount: 2_500 },
      { from: 4, to: 2, amount: 500 },
    ]);
  });

  void it('the hub alternative routes everything through the primary payer', () => {
    assert.deepEqual(toHubTransfers(positions, 1), [
      { from: 1, to: 2, amount: 1_000 },
      { from: 3, to: 1, amount: 3_000 },
      { from: 4, to: 1, amount: 3_000 },
    ]);
  });

  void it('shows the largest payer as the primary payer', () => {
    assert.equal(
      getPrimaryPayer([
        { userId: 2, paid: 4_000 },
        { userId: 1, paid: 8_000 },
      ]),
      1,
    );
  });
});

void describe('multi-payer: single payer matches today exactly', () => {
  const rand = prng(42);

  SPLIT_TYPES.forEach((splitType) => {
    void it(`${splitType}: same nets and same balance rows as today, incl. refunds`, () => {
      Array.from({ length: 300 }).forEach(() => {
        const count = 2 + Math.floor(rand() * 6);
        const abs = 1 + Math.floor(rand() * 500_000);
        const amount = 0.15 > rand() ? -abs : abs;
        const participants = withShares(randomShares(rand, splitType, count, abs));
        const paidBy = participants[Math.floor(rand() * count)]!;

        // Today: the store's split, then the server's normalisation.
        const today = calculateParticipantSplit(
          toFixedNumber(amount),
          participants,
          splitType,
          paidBy,
        );
        if (!today.canSplitScreenClosed) {
          return;
        }
        const stored = toBalancedParticipants(
          toFixedNumber(amount),
          paidBy.id,
          today.participants.map((p) => ({ userId: p.id, amount: p.amount ?? 0 })),
          splitType,
        ).map((p) => ({ userId: p.userId, amount: toInteger(p.amount) }));

        const positions = computePositions(amount, participants, splitType, [
          { userId: paidBy.id, paid: amount },
        ]);

        assert.deepEqual(
          positions.map((p) => ({ userId: p.userId, amount: p.net })),
          stored,
        );
        assert.deepEqual(
          sumRows(toBalanceRows(toTransfers(positions))),
          sumRows(legacyBalanceRows(paidBy.id, stored)),
        );
      });
    });
  });
});

void describe('multi-payer: invariants', () => {
  const rand = prng(7);

  SPLIT_TYPES.forEach((splitType) => {
    void it(`${splitType}: conserves every cent and reverts exactly`, () => {
      Array.from({ length: 300 }).forEach(() => {
        const count = 2 + Math.floor(rand() * 7);
        const abs = 1 + Math.floor(rand() * 1_000_000);
        const amount = 0.15 > rand() ? -abs : abs;
        const participants = withShares(randomShares(rand, splitType, count, abs));
        const payerCount = 1 + Math.floor(rand() * count);
        const payers: Payer[] = randomPaid(rand, amount, payerCount).map((paid, i) => ({
          userId: participants[i]!.id,
          paid,
        }));

        let positions;
        try {
          positions = computePositions(amount, participants, splitType, payers);
        } catch {
          return; // an input the split screen would not let you save
        }

        const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
        assert.ok(positions.every((p) => Number.isInteger(p.net)));
        assert.equal(sum(positions.map((p) => p.net)), 0);
        assert.equal(sum(positions.map((p) => p.paid)), amount);
        assert.equal(sum(positions.map((p) => p.owed)), amount);

        const transfers = toTransfers(positions);
        assert.ok(transfers.every((t) => Number.isInteger(t.amount) && 0 < t.amount));
        // Every person's transfers add up to their net.
        positions.forEach((p) => {
          const received = sum(transfers.filter((t) => t.to === p.userId).map((t) => t.amount));
          const sent = sum(transfers.filter((t) => t.from === p.userId).map((t) => t.amount));
          assert.equal(received - sent, p.net);
        });
        // Rows are antisymmetric, and applying then reverting leaves nothing behind.
        assert.equal(sumRows(toBalanceRows(transfers)).size % 2, 0);
        assert.equal(
          sumRows([...toBalanceRows(transfers, 1), ...toBalanceRows(transfers, -1)]).size,
          0,
        );
        // Deterministic whatever order the participants come in.
        assert.deepEqual(toTransfers([...positions].reverse()), transfers);

        // The hub alternative: per-person totals match too, and it is exactly what today's
        // `updateBalances` writes for the stored nets with `paidBy` = the primary payer.
        const hubId = getPrimaryPayer(payers)!;
        const hub = toHubTransfers(positions, hubId);
        positions.forEach((p) => {
          const received = sum(hub.filter((t) => t.to === p.userId).map((t) => t.amount));
          const sent = sum(hub.filter((t) => t.from === p.userId).map((t) => t.amount));
          assert.equal(received - sent, p.net);
        });
        assert.deepEqual(
          sumRows(toBalanceRows(hub)),
          sumRows(
            legacyBalanceRows(
              hubId,
              positions.map((p) => ({ userId: p.userId, amount: p.net })),
            ),
          ),
        );
      });
    });
  });

  void it('rounds a 1.00 split three ways between two payers', () => {
    const positions = computePositions(100, withShares([1, 1, 1]), SplitType.EQUAL, [
      { userId: 1, paid: 33 },
      { userId: 2, paid: 67 },
    ]);
    assert.deepEqual(
      positions.map((p) => p.owed),
      [34, 33, 33],
    );
    assert.deepEqual(
      positions.map((p) => p.net),
      [-1, 34, -33],
    );
    assert.deepEqual(toTransfers(positions), [
      { from: 1, to: 2, amount: 1 },
      { from: 3, to: 2, amount: 33 },
    ]);
  });
});

void describe('multi-payer: edit round trip', () => {
  const rand = prng(99);

  SPLIT_TYPES.forEach((splitType) => {
    void it(`${splitType}: reopening and saving moves no cent`, () => {
      Array.from({ length: 150 }).forEach(() => {
        const count = 2 + Math.floor(rand() * 5);
        const amount = 1 + Math.floor(rand() * 200_000);
        const participants = withShares(randomShares(rand, splitType, count, amount));
        const payers = randomPaid(rand, amount, Math.min(count, 2)).map((paid, i) => ({
          userId: participants[count - 1 - i]!.id,
          paid,
        }));

        let positions;
        try {
          positions = computePositions(amount, participants, splitType, payers);
        } catch {
          return;
        }

        // What the edit form would do: anchor on a payer, rebuild split inputs with today's code.
        const anchor = participants.find((p) => p.id === payers[0]!.userId)!;
        const anchored = toAnchoredAmounts(amount, positions, anchor.id);
        const formParticipants = calculateSplitShareBasedOnAmount(
          toFixedNumber(amount),
          participants.map((p) => ({
            ...p,
            amount: toFixedNumber(anchored.find((a) => a.userId === p.id)!.amount),
          })),
          splitType,
          anchor,
        );

        const again = computePositions(amount, formParticipants, splitType, payers);
        assert.deepEqual(
          again.map((p) => p.net),
          positions.map((p) => p.net),
        );
      });
    });
  });
});

void describe('multi-payer: validation', () => {
  const participants = withShares([1, 1, 1]);

  void it('rejects paid amounts that do not add up', () => {
    assert.throws(() =>
      computePositions(1_000, participants, SplitType.EQUAL, [
        { userId: 1, paid: 600 },
        { userId: 2, paid: 300 },
      ]),
    );
  });

  void it('rejects a payer who is not a participant', () => {
    assert.throws(() =>
      computePositions(1_000, participants, SplitType.EQUAL, [{ userId: 9, paid: 1_000 }]),
    );
  });

  void it('rejects mixed signs', () => {
    assert.throws(() =>
      computePositions(1_000, participants, SplitType.EQUAL, [
        { userId: 1, paid: 1_200 },
        { userId: 2, paid: -200 },
      ]),
    );
  });

  void it('rejects a settlement with two payers', () => {
    assert.throws(() =>
      computePositions(1_000, withShares([0, 0, 0]), SplitType.SETTLEMENT, [
        { userId: 1, paid: 500 },
        { userId: 2, paid: 500 },
      ]),
    );
  });
});
