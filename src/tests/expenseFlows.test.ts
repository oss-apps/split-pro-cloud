/**
 * Who owes whom on an expense (~/utils/expenseFlows), against the algorithm proved in Lean
 * (proofs/multiPayerFlows; reference.ts there follows the Lean definitions step by step), on random
 * expenses: up to 40 people, amounts up to the int4 limit, people who net zero, refunds, and the
 * rows in any order. For every one:
 * - the app's flows are exactly the reference's;
 * - checked directly, without either: only people who owe pay, only people owed receive, everyone
 *   ends up exactly at their net, and each flow is its exact share rounded down or up;
 * - the order of the rows changes nothing;
 * - when one person is owed (or owes) everything, it is exactly the one-payer rule SplitPro has
 *   always used: each other person settles their net with that person.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import fc from 'fast-check';

import { type Flow, expenseFlows } from '~/utils/expenseFlows';
import { MAX_AMOUNT_CENTS } from '~/utils/numbers';

import { allocate } from '../../proofs/multiPayerFlows/reference';
import { fcOptions } from './helpers/multiPayerArbitraries';

type Row = { userId: number; amount: number };

/** Nets that add up to zero, each within the int4 limit, often with ties, zeros and big values. */
const netsArb = fc
  .tuple(
    fc.uniqueArray(fc.integer({ min: 1, max: 1_000_000_000 }), {
      minLength: 2,
      maxLength: 40,
      size: 'max',
    }),
    fc.constantFrom(3, 100, 10_000, 1_000_000, MAX_AMOUNT_CENTS),
    fc.array(fc.integer({ min: -1_000_000, max: 1_000_000 }), { minLength: 40, maxLength: 40 }),
    fc.integer({ min: 0, max: 3 }),
  )
  .map(([ids, scale, seeds, zeros]) => {
    const half = Math.floor(scale / 2);
    const amounts = ids.map((_, i) => (i < zeros ? 0 : Math.trunc((seeds[i]! * half) / 1_000_000)));
    // The last row balances the rest; split it so it stays within the limit.
    let rest = -amounts.reduce((sum, amount) => sum + amount, 0);
    for (let i = amounts.length - 1; 0 !== rest && 0 <= i; i -= 1) {
      const room = 0 < rest ? MAX_AMOUNT_CENTS - amounts[i]! : -MAX_AMOUNT_CENTS - amounts[i]!;
      const step = 0 < rest ? Math.min(rest, room) : Math.max(rest, room);
      amounts[i] = amounts[i]! + step;
      rest -= step;
    }
    return ids.map((userId, i): Row => ({ userId, amount: amounts[i]! || 0 }));
  })
  .filter((rows) => 0 === rows.reduce((sum, row) => sum + row.amount, 0));

/** The reference's flows: debtors and creditors by user id, zeros left out. */
const referenceFlows = (rows: Row[]): Flow[] => {
  const byId = [...rows].sort((a, b) => a.userId - b.userId);
  const debtors = byId.filter((row) => 0 > row.amount);
  const creditors = byId.filter((row) => 0 < row.amount);
  const matrix = allocate(
    debtors.map((row) => BigInt(-row.amount)),
    creditors.map((row) => BigInt(row.amount)),
  );
  return debtors.flatMap((debtor, i) =>
    creditors
      .map((creditor, j) => ({
        from: debtor.userId,
        to: creditor.userId,
        amount: Number(matrix[i]![j]!),
      }))
      .filter((flow) => 0 < flow.amount),
  );
};

const multiPayer = (rows: Row[]) => ({
  // Several payers: every row has `paid`. Who paid what doesn't matter, only the nets.
  paidBy: rows[0]!.userId,
  expenseParticipants: rows.map((row) => ({ ...row, paid: 0 })),
});

void it('splits every debt exactly as proved, whatever the expense', () => {
  fc.assert(
    fc.property(netsArb, fc.integer(), (rows, shuffleSeed) => {
      const flows = expenseFlows(multiPayer(rows));
      assert.deepStrictEqual(flows, referenceFlows(rows));

      const net = new Map(rows.map((row) => [row.userId, row.amount]));
      const owed = rows.reduce((sum, row) => sum + Math.max(0, row.amount), 0);
      const moved = new Map<number, number>();
      flows.forEach(({ from, to, amount }) => {
        assert.ok(0 > net.get(from)! && 0 < net.get(to)! && 0 < amount);
        const exact = BigInt(-net.get(from)!) * BigInt(net.get(to)!);
        const floor = Number(exact / BigInt(owed));
        assert.ok(amount === floor || (amount === floor + 1 && 0n !== exact % BigInt(owed)));
        moved.set(to, (moved.get(to) ?? 0) + amount);
        moved.set(from, (moved.get(from) ?? 0) - amount);
      });
      rows.forEach((row) => assert.equal(moved.get(row.userId) ?? 0, row.amount));

      // Any order of the rows
      const shuffled = [...rows]
        .map((row, i) => ({ row, key: (i * 2_654_435_761 + shuffleSeed) % 1_000_003 }))
        .sort((a, b) => a.key - b.key)
        .map(({ row }) => row);
      assert.deepStrictEqual(expenseFlows(multiPayer(shuffled)), flows);

      // One person owed everything (or owing everything): the one-payer rule, flow for flow
      const creditors = rows.filter((row) => 0 < row.amount);
      const debtors = rows.filter((row) => 0 > row.amount);
      const payer =
        1 === creditors.length ? creditors[0] : 1 === debtors.length ? debtors[0] : null;
      if (payer) {
        const onePayer = expenseFlows({ paidBy: payer.userId, expenseParticipants: rows });
        const byPair = (a: Flow, b: Flow) => a.from - b.from || a.to - b.to;
        assert.deepStrictEqual(
          onePayer.filter((flow) => 0 !== flow.amount).sort(byPair),
          [...flows].sort(byPair),
        );
      }
    }),
    fcOptions(3_000),
  );
});
