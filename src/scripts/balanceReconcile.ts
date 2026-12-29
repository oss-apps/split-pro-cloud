import { Prisma, type PrismaClient } from '@prisma/client';

import { expenseFlows } from '~/utils/expenseFlows';

/**
 * Read-only reconciliation: recomputes every friend balance (`Balance`) and group balance
 * (`GroupBalance`) from scratch from the expenses and compares them with the stored rows.
 *
 * Expected values, exactly as `updateBalances` writes them (~/utils/expenseFlows):
 * - a live single-payer expense moves, for each participant p other than `paidBy`,
 *   Balance(paidBy -> p) by -p.amount and Balance(p -> paidBy) by +p.amount;
 * - a live multi-payer expense moves, for each of its flows (from owes to), Balance(to -> from)
 *   by +amount and Balance(from -> to) by -amount. Those flows are worked out in Node, from the
 *   multi-payer expenses' rows only, and passed in as arrays (`loadExpenseEdges`);
 * - group expenses move GroupBalance the same way;
 * - a personal payment that settled a pair set its group balances aside in
 *   `SettlementAllocation`, so GroupBalance = group expenses - allocations;
 * - a group can only be deleted once all its balances are zero, and deleting it deletes its
 *   expenses but not the friend balances they made: for a deleted group, the allocations stand in
 *   for its expenses in Balance (and there is no GroupBalance left).
 *
 * All the aggregation happens in Postgres: Node only receives counts and at most `limit` rows of
 * each list, so its memory stays small whatever the size of the database. Everything runs in one
 * READ ONLY, REPEATABLE READ transaction (one consistent snapshot, cannot write) with a statement
 * and lock timeout. The report holds counts, ids and cent amounts only: never names or emails.
 *
 * `src/tests/helpers/balanceReconcileReference.ts` is the first, in-memory version, kept as a test
 * oracle: both must produce the same report.
 */

export type ReconcileOptions = {
  /** At most this many rows of each list (counts are always complete). Null: every row. */
  limit?: number | null;
  statementTimeoutMs?: number;
  /** Postgres work_mem for this transaction only, e.g. '32MB'. */
  workMem?: string;
  /** How long to wait for a connection to start the transaction. */
  maxWaitMs?: number;
  /** Upper bound for the whole transaction: Prisma rolls it back after this. */
  transactionTimeoutMs?: number;
  onProgress?: (message: string) => void;
};

export type Mismatch = {
  table: 'Balance' | 'GroupBalance';
  groupId: number | null;
  currency: string;
  userId: number;
  friendId: number;
  stored: number;
  expected: number;
  /** Balance rows imported from Splitwise carry an opening balance that no expense explains. */
  importedFromSplitwise: boolean;
};

export type Unmirrored = {
  table: 'Balance' | 'GroupBalance';
  groupId: number | null;
  currency: string;
  userId: number;
  friendId: number;
};

export type ReconcileReport = {
  snapshotAt: string;
  counts: {
    expenses: number;
    liveExpenses: number;
    multiPayerExpenses: number;
    participantRows: number;
    balanceRows: number;
    groupBalanceRows: number;
    settlementAllocations: number;
    balanceMismatches: number;
    balanceMismatchesImportedFromSplitwise: number;
    groupBalanceMismatches: number;
    unmirroredBalanceRows: number;
    unmirroredGroupBalanceRows: number;
    expensesNotAddingUpToZero: number;
    invalidMultiPayerExpenses: number;
    deletedAtDeletedByDisagree: number;
    allocationsOfDeletedPayments: number;
    /** Allocations of groups deleted since: their expenses are gone, but still in Balance. */
    allocationsOfDeletedGroups: number;
  };
  /** False before the multi-payer migration: the multi-payer checks were skipped. */
  payerChecks: boolean;
  /** The most rows each list below holds; null when they are complete. */
  limit: number | null;
  /** Balance mismatches first, then GroupBalance, each by group, currency, user, friend. */
  mismatches: Mismatch[];
  unmirrored: Unmirrored[];
  expensesNotAddingUpToZero: string[];
  invalidMultiPayerExpenses: { expenseId: string; reason: string }[];
  allocationsOfDeletedPayments: string[];
};

type Tx = Prisma.TransactionClient;

/** The multi-payer expenses' flows, as edges: see `expenseEdges`. */
export type FlowEdges = { ids: string[]; payers: number[]; others: number[]; amounts: number[] };

/**
 * Loads the flows of every multi-payer expense (live or deleted) in the snapshot, as edges. Only
 * those expenses' rows come to Node.
 */
export const loadExpenseEdges = async (tx: Tx): Promise<FlowEdges> => {
  const rows = await tx.$queryRaw<
    { expenseId: string; paidBy: number; userId: number; amount: number; paid: number | null }[]
  >`
    SELECT p."expenseId", e."paidBy", p."userId", p.amount, p.paid
    FROM "ExpenseParticipant" p
    JOIN "Expense" e ON e.id = p."expenseId"
    WHERE p."expenseId" IN (SELECT "expenseId" FROM "ExpenseParticipant" WHERE paid IS NOT NULL)
    ORDER BY p."expenseId", p."userId"`;
  const byExpense = rows.reduce((map, row) => {
    map.set(row.expenseId, [...(map.get(row.expenseId) ?? []), row]);
    return map;
  }, new Map<string, typeof rows>());

  const edges: FlowEdges = { ids: [], payers: [], others: [], amounts: [] };
  byExpense.forEach((expenseRows, id) => {
    // Rows that don't add up have no flows; they are counted in expensesNotAddingUpToZero
    if (0 !== expenseRows.reduce((sum, row) => sum + row.amount, 0)) {
      return;
    }
    expenseFlows({ paidBy: expenseRows[0]!.paidBy, expenseParticipants: expenseRows }).forEach(
      (flow) => {
        // Like a payer row: Balance(to -> from) moves by +amount, written as -(-amount)
        edges.ids.push(id);
        edges.payers.push(flow.to);
        edges.others.push(flow.from);
        edges.amounts.push(-flow.amount);
      },
    );
  });
  return edges;
};

/**
 * Every edge of every expense, live or deleted, as (id, payer, other, amount): it moves
 * Balance(payer -> other) by -amount and Balance(other -> payer) by +amount. Single-payer
 * expenses give one edge per participant other than `paidBy`; multi-payer ones their flows. Ones
 * still scheduled (always single-payer) move nothing yet, so they have none.
 */
export const expenseEdges = (edges: FlowEdges) => Prisma.sql`(
    SELECT p."expenseId" AS id, e."paidBy" AS payer, p."userId" AS other, p.amount::bigint AS amount
    FROM "ExpenseParticipant" p
    JOIN "Expense" e ON e.id = p."expenseId"
    WHERE p."userId" <> e."paidBy" AND p.paid IS NULL AND NOT e."scheduled"
    UNION ALL
    SELECT f.id, f.payer, f.other, f.amount
    FROM unnest(${edges.ids}::text[], ${edges.payers}::int[], ${edges.others}::int[],
                ${edges.amounts}::bigint[]) AS f(id, payer, other, amount)
  )`;

/**
 * Expected Balance and GroupBalance rows (see the top of this file) and the stored rows that
 * differ from them, as CTEs: `contrib`, `allocation`, `expectedBalance`, `expectedGroup`,
 * `balanceMismatch` and `groupMismatch`. Shared with the drilldown, so both always agree.
 */
export const mismatchCtes = (edges: FlowEdges) => Prisma.sql`
  contrib AS MATERIALIZED (
    SELECT e.currency, x.payer, x.other, e."groupId", sum(x.amount)::bigint AS total
    FROM ${expenseEdges(edges)} x
    JOIN "Expense" e ON e.id = x.id
    WHERE e."deletedAt" IS NULL AND e."deletedBy" IS NULL
    GROUP BY e.currency, x.payer, x.other, e."groupId"
  ),
  allocation AS MATERIALIZED (
    SELECT a."groupId", a.currency, a."userId", a."friendId", a.amount::bigint AS amount,
           EXISTS (SELECT 1 FROM "Group" g WHERE g.id = a."groupId") AS "groupExists"
    FROM "SettlementAllocation" a
    JOIN "Expense" e ON e.id = a."settlementExpenseId"
  ),
  "expectedBalance" AS (
    SELECT currency, "userId", "friendId", sum(amount) AS amount FROM (
      SELECT currency, payer AS "userId", other AS "friendId", -total AS amount FROM contrib
      UNION ALL
      SELECT currency, other, payer, total FROM contrib
      UNION ALL
      SELECT currency, "userId", "friendId", amount FROM allocation WHERE NOT "groupExists"
    ) x
    GROUP BY currency, "userId", "friendId"
  ),
  "expectedGroup" AS (
    SELECT "groupId", currency, "userId", "friendId", sum(amount) AS amount FROM (
      SELECT "groupId", currency, payer AS "userId", other AS "friendId", -total AS amount
      FROM contrib WHERE "groupId" IS NOT NULL
      UNION ALL
      SELECT "groupId", currency, other, payer, total
      FROM contrib WHERE "groupId" IS NOT NULL
      UNION ALL
      SELECT "groupId", currency, "userId", "friendId", -amount
      FROM allocation WHERE "groupExists"
    ) x
    GROUP BY "groupId", currency, "userId", "friendId"
  ),
  "balanceMismatch" AS MATERIALIZED (
    SELECT NULL::int AS "groupId",
           coalesce(b.currency, x.currency) AS currency,
           coalesce(b."userId", x."userId") AS "userId",
           coalesce(b."friendId", x."friendId") AS "friendId",
           coalesce(b.amount, 0)::bigint AS stored,
           coalesce(x.amount, 0)::bigint AS expected,
           coalesce(b."importedFromSplitwise", false) AS imported
    FROM "expectedBalance" x
    FULL JOIN "Balance" b
      ON b."userId" = x."userId" AND b."friendId" = x."friendId" AND b.currency = x.currency
    WHERE coalesce(b.amount, 0) <> coalesce(x.amount, 0)
  ),
  "groupMismatch" AS MATERIALIZED (
    SELECT coalesce(b."groupId", x."groupId") AS "groupId",
           coalesce(b.currency, x.currency) AS currency,
           coalesce(b."userId", x."userId") AS "userId",
           coalesce(b."firendId", x."friendId") AS "friendId",
           coalesce(b.amount, 0)::bigint AS stored,
           coalesce(x.amount, 0)::bigint AS expected,
           false AS imported
    FROM "expectedGroup" x
    FULL JOIN "GroupBalance" b
      ON b."groupId" = x."groupId" AND b.currency = x.currency
     AND b."userId" = x."userId" AND b."firendId" = x."friendId"
    WHERE coalesce(b.amount, 0) <> coalesce(x.amount, 0)
  )`;

/** Stored rows that are not the exact opposite of their mirror: `balanceOff` and `groupOff`. */
export const mirrorCtes = Prisma.sql`
  "balanceOff" AS MATERIALIZED (
    SELECT b.currency, b."userId", b."friendId"
    FROM "Balance" b
    LEFT JOIN "Balance" m
      ON m."userId" = b."friendId" AND m."friendId" = b."userId" AND m.currency = b.currency
    WHERE b.amount::bigint + coalesce(m.amount, 0) <> 0
  ),
  "groupOff" AS MATERIALIZED (
    SELECT b."groupId", b.currency, b."userId", b."firendId" AS "friendId"
    FROM "GroupBalance" b
    LEFT JOIN "GroupBalance" m
      ON m."groupId" = b."groupId" AND m.currency = b.currency
     AND m."userId" = b."firendId" AND m."firendId" = b."userId"
    WHERE b.amount::bigint + coalesce(m.amount, 0) <> 0
  )`;

/**
 * Multi-payer expenses (`per`) and the invalid ones (`invalid`). Reads `paid`, so only parses
 * after the multi-payer migration.
 */
export const invalidPayerCtes = Prisma.sql`
  ids AS (
    SELECT DISTINCT "expenseId" AS id FROM "ExpenseParticipant" WHERE paid IS NOT NULL
  ),
  per AS (
    SELECT e.id, e.amount, e."paidBy",
           count(*) AS rows,
           count(p.paid) AS "paidRows",
           sum(p.paid) AS "paidSum",
           count(*) FILTER (WHERE p.paid IS NOT NULL AND 0 <> p.paid) AS payers,
           (array_agg(p."userId" ORDER BY abs(p.paid) DESC, p."userId")
             FILTER (WHERE p.paid IS NOT NULL AND 0 <> p.paid))[1] AS "primary"
    FROM ids
    JOIN "Expense" e ON e.id = ids.id
    JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
    GROUP BY e.id
  ),
  invalid AS MATERIALIZED (
    SELECT id, 0 AS rank, 'some rows have no paid amount' AS reason
    FROM per WHERE "paidRows" <> rows
    UNION ALL
    SELECT id, 1 AS rank, reason FROM (
      SELECT id, concat_ws('; ',
               CASE WHEN "paidSum" <> amount
                    THEN 'paid amounts do not add up to the amount' END,
               CASE WHEN "primary" IS DISTINCT FROM "paidBy"
                    THEN 'paidBy is not the largest payer' END,
               CASE WHEN payers < 2 THEN 'fewer than two payers' END) AS reason
      FROM per
    ) r
    WHERE '' <> reason
  )`;

/** Counts come back as BigInt; every value here fits a JS number exactly. */
const num = (value: bigint | number | null | undefined) => Number(value ?? 0);

const WORK_MEM = /^\d{1,6}(kB|MB)$/;

export const readOnlySnapshot = async (tx: Tx, statementTimeoutMs: number, workMem?: string) => {
  // Must come first in the transaction. Any write would now fail with "read-only transaction".
  await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
  await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${Math.floor(statementTimeoutMs)}`);
  await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = 1000`);
  await tx.$executeRawUnsafe(`SET LOCAL idle_in_transaction_session_timeout = 120000`);
  // Parallel workers share memory through /dev/shm, which is small on the production database
  // ("could not resize shared memory segment … No space left on device"). One process is enough.
  await tx.$executeRawUnsafe(`SET LOCAL max_parallel_workers_per_gather = 0`);
  if (workMem) {
    if (!WORK_MEM.test(workMem)) {
      throw new Error(`Invalid work_mem ${workMem}`);
    }
    await tx.$executeRawUnsafe(`SET LOCAL work_mem = '${workMem}'`);
  }
  const [state] = await tx.$queryRaw<{ readOnly: string; isolation: string; now: Date }[]>`
    SELECT current_setting('transaction_read_only') AS "readOnly",
           current_setting('transaction_isolation') AS isolation, now() AS now`;
  if ('on' !== state?.readOnly || 'repeatable read' !== state.isolation) {
    throw new Error(`Refusing to run outside a read-only snapshot (${JSON.stringify(state)})`);
  }
  return state.now;
};

/** `LIMIT n`, or `LIMIT ALL`. */
const limitSql = (limit: number | null) => {
  if (null === limit) {
    return Prisma.raw('ALL');
  }
  if (!Number.isInteger(limit) || 0 > limit) {
    throw new Error(`Invalid limit ${limit}`);
  }
  return Prisma.raw(String(limit));
};

type MismatchRow = {
  groupId: number | null;
  currency: string;
  userId: number;
  friendId: number;
  stored: number;
  expected: number;
  imported: boolean;
};

export const reconcileBalances = async (
  db: PrismaClient,
  {
    limit = 1_000,
    statementTimeoutMs = 30_000,
    workMem,
    maxWaitMs = 10_000,
    transactionTimeoutMs = 5 * 60_000,
    onProgress,
  }: ReconcileOptions = {},
): Promise<ReconcileReport> =>
  db.$transaction(
    async (tx) => {
      const snapshotAt = await readOnlySnapshot(tx, statementTimeoutMs, workMem);
      const progress = (message: string) => onProgress?.(message);
      const top = limitSql(limit);

      const [totals] = await tx.$queryRaw<
        { expenses: bigint; participants: bigint; balances: bigint; groupBalances: bigint }[]
      >`
        SELECT (SELECT count(*) FROM "Expense") AS expenses,
               (SELECT count(*) FROM "ExpenseParticipant") AS participants,
               (SELECT count(*) FROM "Balance") AS balances,
               (SELECT count(*) FROM "GroupBalance") AS "groupBalances"`;

      // Works before and after the multi-payer migration, so a baseline can be taken before deploy.
      const [column] = await tx.$queryRaw<{ present: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'ExpenseParticipant'
            AND column_name = 'paid'
        ) AS present`;
      const payerChecks = true === column?.present;

      // ---- Per expense: rows add up to zero, deletedAt and deletedBy agree ----
      // Only expenses with participant rows count, as in the reference.
      const [perExpense] = await tx.$queryRaw<
        { live: bigint; disagree: bigint; notZero: bigint; notZeroIds: string[] | null }[]
      >`
        WITH per AS MATERIALIZED (
          SELECT e.id,
                 (e."deletedAt" IS NULL AND e."deletedBy" IS NULL) AS live,
                 ((e."deletedAt" IS NULL) <> (e."deletedBy" IS NULL)) AS disagree,
                 sum(p.amount) AS net
          FROM "Expense" e
          JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
          GROUP BY e.id
        )
        SELECT count(*) FILTER (WHERE live) AS live,
               count(*) FILTER (WHERE disagree) AS disagree,
               count(*) FILTER (WHERE 0 <> net) AS "notZero",
               (SELECT array_agg(id) FROM (
                  SELECT id FROM per WHERE 0 <> net ORDER BY id COLLATE "C" LIMIT ${top}
               ) z) AS "notZeroIds"
        FROM per`;
      progress('expenses');

      // ---- Multi-payer expenses: paid rows complete, adding up, paidBy the largest payer ----
      let multiPayerExpenses = 0;
      let invalidCount = 0;
      let invalidMultiPayerExpenses: ReconcileReport['invalidMultiPayerExpenses'] = [];
      if (payerChecks) {
        // Only reads `paid` when the column exists: the query would not parse before.
        const [payers] = await tx.$queryRaw<
          {
            multiPayer: bigint;
            invalid: bigint;
            rows: { expenseId: string; reason: string }[] | null;
          }[]
        >(Prisma.sql`
          WITH ${invalidPayerCtes}
          SELECT (SELECT count(*) FROM per) AS "multiPayer",
                 (SELECT count(*) FROM invalid) AS invalid,
                 (SELECT json_agg(json_build_object('expenseId', id, 'reason', reason)) FROM (
                    SELECT id, reason FROM invalid ORDER BY id COLLATE "C", rank LIMIT ${top}
                 ) z) AS rows`);
        multiPayerExpenses = num(payers?.multiPayer);
        invalidCount = num(payers?.invalid);
        invalidMultiPayerExpenses = payers?.rows ?? [];
        progress('multi-payer expenses');
      }

      // ---- Expected balances vs stored rows, both tables, from one pass over the expenses ----
      const edges = await loadExpenseEdges(tx);
      const [balances] = await tx.$queryRaw<
        {
          balanceCount: bigint;
          balanceImported: bigint;
          groupCount: bigint;
          balanceRows: MismatchRow[] | null;
          groupRows: MismatchRow[] | null;
        }[]
      >`
        WITH ${mismatchCtes(edges)}
        SELECT (SELECT count(*) FROM "balanceMismatch" WHERE NOT imported) AS "balanceCount",
               (SELECT count(*) FROM "balanceMismatch" WHERE imported) AS "balanceImported",
               (SELECT count(*) FROM "groupMismatch") AS "groupCount",
               (SELECT json_agg(z) FROM (
                  SELECT * FROM "balanceMismatch"
                  ORDER BY currency COLLATE "C", "userId", "friendId" LIMIT ${top}
               ) z) AS "balanceRows",
               (SELECT json_agg(z) FROM (
                  SELECT * FROM "groupMismatch"
                  ORDER BY "groupId", currency COLLATE "C", "userId", "friendId" LIMIT ${top}
               ) z) AS "groupRows"`;
      progress('balances');

      // ---- Stored rows that are not the exact opposite of their mirror ----
      const [mirrors] = await tx.$queryRaw<
        {
          balanceCount: bigint;
          groupCount: bigint;
          balanceRows: Unmirrored[] | null;
          groupRows: Unmirrored[] | null;
        }[]
      >`
        WITH ${mirrorCtes}
        SELECT (SELECT count(*) FROM "balanceOff") AS "balanceCount",
               (SELECT count(*) FROM "groupOff") AS "groupCount",
               (SELECT json_agg(json_build_object(
                  'table', 'Balance', 'groupId', NULL, 'currency', currency,
                  'userId', "userId", 'friendId', "friendId")) FROM (
                  SELECT * FROM "balanceOff"
                  ORDER BY currency COLLATE "C", "userId", "friendId" LIMIT ${top}
               ) z) AS "balanceRows",
               (SELECT json_agg(json_build_object(
                  'table', 'GroupBalance', 'groupId', "groupId", 'currency', currency,
                  'userId', "userId", 'friendId', "friendId")) FROM (
                  SELECT * FROM "groupOff"
                  ORDER BY "groupId", currency COLLATE "C", "userId", "friendId" LIMIT ${top}
               ) z) AS "groupRows"`;
      progress('mirrors');

      // ---- Settlement allocations ----
      const [allocations] = await tx.$queryRaw<
        { total: bigint; deletedGroups: bigint; deletedPayments: bigint; ids: string[] | null }[]
      >`
        WITH a AS MATERIALIZED (
          SELECT a."settlementExpenseId" AS id,
                 (e."deletedAt" IS NULL AND e."deletedBy" IS NULL) AS live,
                 NOT EXISTS (SELECT 1 FROM "Group" g WHERE g.id = a."groupId") AS "groupDeleted"
          FROM "SettlementAllocation" a
          JOIN "Expense" e ON e.id = a."settlementExpenseId"
        )
        SELECT count(*) AS total,
               count(*) FILTER (WHERE "groupDeleted") AS "deletedGroups",
               count(DISTINCT id) FILTER (WHERE NOT live) AS "deletedPayments",
               (SELECT array_agg(id) FROM (
                  SELECT DISTINCT id COLLATE "C" AS id FROM a WHERE NOT live ORDER BY 1 LIMIT ${top}
               ) z) AS ids
        FROM a`;
      progress('allocations');

      const toMismatch =
        (table: Mismatch['table']) =>
        (row: MismatchRow): Mismatch => ({
          table,
          groupId: row.groupId,
          currency: row.currency,
          userId: row.userId,
          friendId: row.friendId,
          stored: num(row.stored),
          expected: num(row.expected),
          importedFromSplitwise: row.imported,
        });

      return {
        snapshotAt: snapshotAt.toISOString(),
        payerChecks,
        limit,
        counts: {
          expenses: num(totals?.expenses),
          liveExpenses: num(perExpense?.live),
          multiPayerExpenses,
          participantRows: num(totals?.participants),
          balanceRows: num(totals?.balances),
          groupBalanceRows: num(totals?.groupBalances),
          settlementAllocations: num(allocations?.total),
          balanceMismatches: num(balances?.balanceCount),
          balanceMismatchesImportedFromSplitwise: num(balances?.balanceImported),
          groupBalanceMismatches: num(balances?.groupCount),
          unmirroredBalanceRows: num(mirrors?.balanceCount),
          unmirroredGroupBalanceRows: num(mirrors?.groupCount),
          expensesNotAddingUpToZero: num(perExpense?.notZero),
          invalidMultiPayerExpenses: invalidCount,
          deletedAtDeletedByDisagree: num(perExpense?.disagree),
          allocationsOfDeletedPayments: num(allocations?.deletedPayments),
          allocationsOfDeletedGroups: num(allocations?.deletedGroups),
        },
        mismatches: [
          ...(balances?.balanceRows ?? []).map(toMismatch('Balance')),
          ...(balances?.groupRows ?? []).map(toMismatch('GroupBalance')),
        ],
        unmirrored: [...(mirrors?.balanceRows ?? []), ...(mirrors?.groupRows ?? [])],
        expensesNotAddingUpToZero: perExpense?.notZeroIds ?? [],
        invalidMultiPayerExpenses,
        allocationsOfDeletedPayments: allocations?.ids ?? [],
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: maxWaitMs,
      timeout: transactionTimeoutMs,
    },
  );
