import { PrismaClient } from '@prisma/client';

import { type ReconcileReport, reconcileBalances } from '~/scripts/balanceReconcile';
import {
  type Drilldown,
  type DrilldownKind,
  drilldownReconcile,
} from '~/scripts/balanceReconcileDrilldown';
import { type Pair, type PairDetail, pairDetail } from '~/scripts/balanceReconcilePair';

/**
 * The read-only balance reconciliation (src/scripts/balanceReconcile.ts) behind
 * GET /api/admin/reconcile, for production, where the database can only be reached from the app.
 *
 * It must not affect user traffic:
 * - Postgres does all the aggregation: the web process only receives counts and at most `limit`
 *   rows of each list, so its memory stays small and bounded;
 * - it uses a client of its own with a single connection, opened for the run and closed after, so
 *   it never takes a connection from the app's (small) pool;
 * - everything runs in one READ ONLY, REPEATABLE READ transaction with a 30s statement timeout and a
 *   1s lock timeout, and the whole transaction is capped too;
 * - only one run at a time per process: a second request gets 429 while one is running.
 *
 * The response holds ids and cent amounts only, never names or emails.
 */

export const RECONCILE_MISMATCH_LIMIT = 200;

const STATEMENT_TIMEOUT_MS = 30_000;
const TRANSACTION_TIMEOUT_MS = 5 * 60_000;
const CONNECT_WAIT_MS = 5_000;
/**
 * For this transaction only. On a production-sized database (227k expenses, 905k participant rows,
 * 353k balances) the hash aggregates spill ~150 MB to disk at the default 4MB; at 16MB they spill
 * ~20 MB and peak at ~125 MB of backend memory, at 32MB nothing spills but they take ~160 MB.
 */
const WORK_MEM = '16MB';

type Ids = Record<string, string | number | null>;

export type ReconcileMismatch = {
  kind:
    | 'balance'
    | 'groupBalance'
    | 'unmirroredBalance'
    | 'unmirroredGroupBalance'
    | 'expenseNotAddingUpToZero'
    | 'invalidMultiPayerExpense'
    | 'allocationOfDeletedPayment';
  ids: Ids;
  /** Cents. Null for kinds that are not about an amount. */
  expectedCents: number | null;
  actualCents: number | null;
  /** Balance rows imported from Splitwise carry an opening balance no expense explains. */
  importedFromSplitwise?: boolean;
  reason?: string;
};

export type ReconcileResponse = {
  generatedAt: string;
  snapshotAt: string;
  durationMs: number;
  /** False before the multi-payer migration: the multi-payer checks were skipped. */
  payerChecks: boolean;
  clean: boolean;
  counts: ReconcileReport['counts'];
  mismatches: ReconcileMismatch[];
  /** Every mismatch found; `mismatches` holds at most `limit` of them, amounts first. */
  total: number;
  truncated: boolean;
  limit: number;
};

export const isReconcileClean = ({ counts }: ReconcileReport) =>
  0 ===
  counts.balanceMismatches +
    counts.groupBalanceMismatches +
    counts.unmirroredBalanceRows +
    counts.unmirroredGroupBalanceRows +
    counts.invalidMultiPayerExpenses +
    counts.allocationsOfDeletedPayments +
    counts.expensesNotAddingUpToZero +
    counts.deletedAtDeletedByDisagree;

/** Flattens a report into one list of mismatches, amount mismatches first, capped at `limit`. */
export const toReconcileResponse = (
  report: ReconcileReport,
  {
    generatedAt,
    durationMs,
    limit = RECONCILE_MISMATCH_LIMIT,
  }: {
    generatedAt: Date;
    durationMs: number;
    limit?: number;
  },
): ReconcileResponse => {
  const { counts } = report;
  const all: ReconcileMismatch[] = [
    ...report.mismatches.map(
      (m): ReconcileMismatch => ({
        kind: 'Balance' === m.table ? 'balance' : 'groupBalance',
        ids:
          'Balance' === m.table
            ? { currency: m.currency, userId: m.userId, friendId: m.friendId }
            : { groupId: m.groupId, currency: m.currency, userId: m.userId, friendId: m.friendId },
        expectedCents: m.expected,
        actualCents: m.stored,
        ...('Balance' === m.table ? { importedFromSplitwise: m.importedFromSplitwise } : {}),
      }),
    ),
    ...report.unmirrored.map(
      (u): ReconcileMismatch => ({
        kind: 'Balance' === u.table ? 'unmirroredBalance' : 'unmirroredGroupBalance',
        ids:
          'Balance' === u.table
            ? { currency: u.currency, userId: u.userId, friendId: u.friendId }
            : { groupId: u.groupId, currency: u.currency, userId: u.userId, friendId: u.friendId },
        expectedCents: null,
        actualCents: null,
      }),
    ),
    ...report.expensesNotAddingUpToZero.map(
      (expenseId): ReconcileMismatch => ({
        kind: 'expenseNotAddingUpToZero',
        ids: { expenseId },
        expectedCents: null,
        actualCents: null,
      }),
    ),
    ...report.invalidMultiPayerExpenses.map(
      ({ expenseId, reason }): ReconcileMismatch => ({
        kind: 'invalidMultiPayerExpense',
        ids: { expenseId },
        expectedCents: null,
        actualCents: null,
        reason,
      }),
    ),
    ...report.allocationsOfDeletedPayments.map(
      (expenseId): ReconcileMismatch => ({
        kind: 'allocationOfDeletedPayment',
        ids: { expenseId },
        expectedCents: null,
        actualCents: null,
      }),
    ),
  ];

  // The report's lists are capped too: the total comes from its counts.
  const total =
    counts.balanceMismatches +
    counts.balanceMismatchesImportedFromSplitwise +
    counts.groupBalanceMismatches +
    counts.unmirroredBalanceRows +
    counts.unmirroredGroupBalanceRows +
    counts.expensesNotAddingUpToZero +
    counts.invalidMultiPayerExpenses +
    counts.allocationsOfDeletedPayments;
  const mismatches = all.slice(0, limit);

  return {
    generatedAt: generatedAt.toISOString(),
    snapshotAt: report.snapshotAt,
    durationMs,
    payerChecks: report.payerChecks,
    clean: isReconcileClean(report),
    counts,
    mismatches,
    total,
    truncated: total > mismatches.length,
    limit,
  };
};

/** The database URL with a single connection that gives up quickly if none is free. */
export const singleConnectionUrl = (raw: string) => {
  const url = new URL(raw);
  url.searchParams.set('connection_limit', '1');
  url.searchParams.set('pool_timeout', String(CONNECT_WAIT_MS / 1000));
  url.searchParams.set('connect_timeout', String(CONNECT_WAIT_MS / 1000));
  return url.toString();
};

let running = false;

/** Whether a run is in progress in this process. */
export const isReconcileRunning = () => running;

/** A client of its own: one connection, opened for the run and closed after. */
const createReconcileClient = (databaseUrl: string) =>
  new PrismaClient({
    datasources: { db: { url: singleConnectionUrl(databaseUrl) } },
    log: ['error'],
  });

/**
 * Runs `run` on a dedicated single-connection client, or returns null when a run (reconciliation
 * or drilldown) is already in progress in this process.
 */
const withReconcileClient = async <T>(
  databaseUrl: string,
  createClient: (databaseUrl: string) => PrismaClient,
  run: (client: PrismaClient) => Promise<T>,
): Promise<T | null> => {
  if (running) {
    return null;
  }
  running = true;
  let client: PrismaClient | null = null;
  // Everything that can throw, the client's construction included, is inside the try: the guard
  // must always be released, or every later call would get 429.
  try {
    client = createClient(databaseUrl);
    return await run(client);
  } finally {
    // Released only once the connection is closed, so two runs never hold two connections.
    await client?.$disconnect().catch(() => undefined);
    running = false;
  }
};

export const runReconcile = async ({
  databaseUrl,
  limit = RECONCILE_MISMATCH_LIMIT,
  createClient = createReconcileClient,
}: {
  databaseUrl: string;
  limit?: number;
  /** For tests. */
  createClient?: (databaseUrl: string) => PrismaClient;
}): Promise<ReconcileResponse | null> =>
  withReconcileClient(databaseUrl, createClient, async (client) => {
    const generatedAt = new Date();
    const started = Date.now();
    const report = await reconcileBalances(client, {
      limit,
      workMem: WORK_MEM,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      maxWaitMs: CONNECT_WAIT_MS,
      transactionTimeoutMs: TRANSACTION_TIMEOUT_MS,
    });
    return toReconcileResponse(report, { generatedAt, durationMs: Date.now() - started, limit });
  });

export type DrilldownResponse = Drilldown & { generatedAt: string; durationMs: number };

/**
 * One kind of finding in detail: a page of its rows with their facts, and counts per fact value.
 * Same isolation as `runReconcile`, and shares its one-run-at-a-time guard.
 */
export const runDrilldown = async ({
  databaseUrl,
  kind,
  limit = RECONCILE_MISMATCH_LIMIT,
  offset = 0,
  breakdown = true,
  createClient = createReconcileClient,
}: {
  databaseUrl: string;
  kind: DrilldownKind;
  limit?: number;
  offset?: number;
  breakdown?: boolean;
  createClient?: (databaseUrl: string) => PrismaClient;
}): Promise<DrilldownResponse | null> =>
  withReconcileClient(databaseUrl, createClient, async (client) => {
    const generatedAt = new Date();
    const started = Date.now();
    const result = await drilldownReconcile(client, {
      kind,
      limit,
      offset,
      breakdown,
      workMem: WORK_MEM,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      maxWaitMs: CONNECT_WAIT_MS,
      transactionTimeoutMs: TRANSACTION_TIMEOUT_MS,
    });
    return {
      generatedAt: generatedAt.toISOString(),
      durationMs: Date.now() - started,
      ...result,
    };
  });

export type PairDetailResponse = PairDetail & { generatedAt: string; durationMs: number };

/**
 * One Balance pair in detail: its expenses, allocations and group balances. Same isolation as
 * `runReconcile`, and shares its one-run-at-a-time guard.
 */
export const runPairDetail = async ({
  databaseUrl,
  pair,
  createClient = createReconcileClient,
}: {
  databaseUrl: string;
  pair: Pair;
  createClient?: (databaseUrl: string) => PrismaClient;
}): Promise<PairDetailResponse | null> =>
  withReconcileClient(databaseUrl, createClient, async (client) => {
    const generatedAt = new Date();
    const started = Date.now();
    const result = await pairDetail(client, {
      pair,
      workMem: WORK_MEM,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      maxWaitMs: CONNECT_WAIT_MS,
      transactionTimeoutMs: 60_000,
    });
    return {
      generatedAt: generatedAt.toISOString(),
      durationMs: Date.now() - started,
      ...result,
    };
  });
