import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type ReconcileReport } from '~/scripts/balanceReconcile';

import { idRanges } from './helpers/balanceReconcileReference';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:1/unused';

const { isReconcileClean, runReconcile, singleConnectionUrl, toReconcileResponse } = await import(
  '~/server/api/services/adminReconcile'
);

void describe('idRanges', () => {
  void it('covers every id up to and including max, exactly once', () => {
    assert.deepEqual(idRanges(0, 10), [[0, 9]]);
    assert.deepEqual(idRanges(9, 10), [[0, 9]]);
    // The largest id on a batch boundary is in the last batch, not left out.
    assert.deepEqual(idRanges(10, 10), [
      [0, 9],
      [10, 19],
    ]);
    assert.deepEqual(idRanges(-5, 10), [[0, 9]]);
    [1, 2, 3, 7, 10, 64].forEach((size) => {
      Array.from({ length: 200 }, (_, max) => max).forEach((max) => {
        const ranges = idRanges(max, size);
        assert.equal(ranges[0]![0], 0);
        assert.ok(ranges.at(-1)![1] >= max);
        assert.ok(ranges.at(-1)![0] <= max);
        ranges.slice(1).forEach(([from], i) => assert.equal(from, ranges[i]![1] + 1));
        ranges.forEach(([from, to]) => assert.equal(to - from + 1, size));
      });
    });
  });
});

const emptyCounts: ReconcileReport['counts'] = {
  expenses: 10,
  liveExpenses: 9,
  multiPayerExpenses: 0,
  participantRows: 20,
  balanceRows: 4,
  groupBalanceRows: 2,
  settlementAllocations: 0,
  balanceMismatches: 0,
  balanceMismatchesImportedFromSplitwise: 0,
  groupBalanceMismatches: 0,
  unmirroredBalanceRows: 0,
  unmirroredGroupBalanceRows: 0,
  expensesNotAddingUpToZero: 0,
  invalidMultiPayerExpenses: 0,
  deletedAtDeletedByDisagree: 0,
  allocationsOfDeletedPayments: 0,
  allocationsOfDeletedGroups: 0,
};

const report = (overrides: Partial<ReconcileReport> = {}): ReconcileReport => ({
  snapshotAt: '2026-12-06T00:00:00.000Z',
  payerChecks: false,
  limit: 200,
  counts: emptyCounts,
  mismatches: [],
  unmirrored: [],
  expensesNotAddingUpToZero: [],
  invalidMultiPayerExpenses: [],
  allocationsOfDeletedPayments: [],
  ...overrides,
});

const generatedAt = new Date('2026-12-06T00:00:01.000Z');

void describe('toReconcileResponse', () => {
  void it('reports a clean database', () => {
    assert.deepEqual(toReconcileResponse(report(), { generatedAt, durationMs: 12 }), {
      generatedAt: '2026-12-06T00:00:01.000Z',
      snapshotAt: '2026-12-06T00:00:00.000Z',
      durationMs: 12,
      payerChecks: false,
      clean: true,
      counts: emptyCounts,
      mismatches: [],
      total: 0,
      truncated: false,
      limit: 200,
    });
  });

  void it('flattens every kind, amounts first, with ids and cents only', () => {
    const response = toReconcileResponse(
      report({
        counts: {
          ...emptyCounts,
          balanceMismatchesImportedFromSplitwise: 1,
          groupBalanceMismatches: 1,
          unmirroredBalanceRows: 1,
          unmirroredGroupBalanceRows: 1,
          expensesNotAddingUpToZero: 1,
          invalidMultiPayerExpenses: 1,
          allocationsOfDeletedPayments: 1,
        },
        mismatches: [
          {
            table: 'Balance',
            groupId: null,
            currency: 'USD',
            userId: 1,
            friendId: 2,
            stored: 101,
            expected: 100,
            importedFromSplitwise: true,
          },
          {
            table: 'GroupBalance',
            groupId: 7,
            currency: 'EUR',
            userId: 2,
            friendId: 1,
            stored: -5,
            expected: 0,
            importedFromSplitwise: false,
          },
        ],
        unmirrored: [
          { table: 'Balance', groupId: null, currency: 'USD', userId: 1, friendId: 2 },
          { table: 'GroupBalance', groupId: 7, currency: 'EUR', userId: 2, friendId: 1 },
        ],
        expensesNotAddingUpToZero: ['e1'],
        invalidMultiPayerExpenses: [{ expenseId: 'e2', reason: 'fewer than two payers' }],
        allocationsOfDeletedPayments: ['e3'],
      }),
      { generatedAt, durationMs: 1 },
    );
    assert.equal(response.clean, false);
    assert.equal(response.total, 7);
    assert.deepEqual(response.mismatches, [
      {
        kind: 'balance',
        ids: { currency: 'USD', userId: 1, friendId: 2 },
        expectedCents: 100,
        actualCents: 101,
        importedFromSplitwise: true,
      },
      {
        kind: 'groupBalance',
        ids: { groupId: 7, currency: 'EUR', userId: 2, friendId: 1 },
        expectedCents: 0,
        actualCents: -5,
      },
      {
        kind: 'unmirroredBalance',
        ids: { currency: 'USD', userId: 1, friendId: 2 },
        expectedCents: null,
        actualCents: null,
      },
      {
        kind: 'unmirroredGroupBalance',
        ids: { groupId: 7, currency: 'EUR', userId: 2, friendId: 1 },
        expectedCents: null,
        actualCents: null,
      },
      {
        kind: 'expenseNotAddingUpToZero',
        ids: { expenseId: 'e1' },
        expectedCents: null,
        actualCents: null,
      },
      {
        kind: 'invalidMultiPayerExpense',
        ids: { expenseId: 'e2' },
        expectedCents: null,
        actualCents: null,
        reason: 'fewer than two payers',
      },
      {
        kind: 'allocationOfDeletedPayment',
        ids: { expenseId: 'e3' },
        expectedCents: null,
        actualCents: null,
      },
    ]);
  });

  void it('caps the list, with the total from the counts', () => {
    // The report's own lists are capped at 200 too; its counts are complete.
    const response = toReconcileResponse(
      report({
        counts: { ...emptyCounts, expensesNotAddingUpToZero: 5_000, unmirroredBalanceRows: 10 },
        unmirrored: Array.from({ length: 10 }, (_, i) => ({
          table: 'Balance' as const,
          groupId: null,
          currency: 'USD',
          userId: i,
          friendId: i + 1,
        })),
        expensesNotAddingUpToZero: Array.from({ length: 200 }, (_, i) => `e${i}`),
      }),
      { generatedAt, durationMs: 1 },
    );
    assert.equal(response.mismatches.length, 200);
    assert.deepEqual(
      response.mismatches.slice(9, 11).map((m) => m.kind),
      ['unmirroredBalance', 'expenseNotAddingUpToZero'],
    );
    assert.equal(response.total, 5_010);
    assert.equal(response.truncated, true);
    const small = toReconcileResponse(
      report({
        counts: { ...emptyCounts, expensesNotAddingUpToZero: 3 },
        expensesNotAddingUpToZero: ['a', 'b', 'c'],
      }),
      { generatedAt, durationMs: 1, limit: 2 },
    );
    assert.deepEqual(
      [small.mismatches.length, small.total, small.truncated, small.limit],
      [2, 3, true, 2],
    );
  });

  void it('is not clean when only a count says so', () => {
    assert.equal(
      isReconcileClean(report({ counts: { ...emptyCounts, deletedAtDeletedByDisagree: 1 } })),
      false,
    );
    // Splitwise-imported opening balances are reported, but on their own are not a failure.
    assert.equal(
      isReconcileClean(
        report({ counts: { ...emptyCounts, balanceMismatchesImportedFromSplitwise: 3 } }),
      ),
      true,
    );
  });
});

void describe('singleConnectionUrl', () => {
  void it('limits the client to one connection and keeps other params', () => {
    const url = new URL(
      singleConnectionUrl('postgresql://u:p@db:5432/app?schema=public&connection_limit=9'),
    );
    assert.equal(url.searchParams.get('connection_limit'), '1');
    assert.equal(url.searchParams.get('pool_timeout'), '5');
    assert.equal(url.searchParams.get('schema'), 'public');
    assert.equal(url.pathname, '/app');
  });
});

void describe('runReconcile', () => {
  const databaseUrl = 'postgresql://unused:unused@localhost:1/unused';
  /** A client whose connection fails, as Prisma's does when the database can't be reached. */
  const unreachable = () =>
    ({
      $transaction: () => Promise.reject(new Error('connect failed')),
      $disconnect: () => Promise.resolve(),
    }) as never;

  void it('releases the one-run guard when the client cannot even be made', async () => {
    await assert.rejects(
      runReconcile({
        databaseUrl,
        createClient: () => {
          throw new Error('bad url');
        },
      }),
      /bad url/,
    );
    // Not 429 (null): the next run starts, and fails on its own connection.
    await assert.rejects(
      runReconcile({ databaseUrl, createClient: unreachable }),
      /connect failed/,
    );
    await assert.rejects(
      runReconcile({ databaseUrl, createClient: unreachable }),
      /connect failed/,
    );
  });

  void it('turns a second run away while one is in progress, then lets the next one in', async () => {
    let fail: (error: Error) => void = () => undefined;
    const slow = () =>
      ({
        $transaction: () => new Promise((_, reject) => (fail = reject)),
        $disconnect: () => Promise.resolve(),
      }) as never;
    const first = runReconcile({ databaseUrl, createClient: slow });
    assert.equal(await runReconcile({ databaseUrl, createClient: unreachable }), null);
    fail(new Error('done'));
    await assert.rejects(first, /done/);
    await assert.rejects(
      runReconcile({ databaseUrl, createClient: unreachable }),
      /connect failed/,
    );
  });
});
