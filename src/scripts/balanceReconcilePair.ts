import { Prisma, type PrismaClient } from '@prisma/client';

import { expenseEdges, loadExpenseEdges, readOnlySnapshot } from '~/scripts/balanceReconcile';

/**
 * Read-only detail of one Balance pair (two users, one currency) for investigating a
 * reconciliation finding: every expense, live or deleted, with a participant row for both users,
 * the settlement allocations between them, their GroupBalance rows and both Balance rows.
 *
 * Same guarantees as the reconciliation: one READ ONLY, REPEATABLE READ transaction with a
 * statement and lock timeout, and only ids, cents, enums, flags and timestamps: never names,
 * emails, expense names or notes.
 */

/** The most rows each list holds; the totals always cover every row. */
export const PAIR_LIST_LIMIT = 1_000;

export type Pair = { userId: number; friendId: number; currency: string };

/** Timestamps come back as Dates and are serialised as ISO strings. */
type Cell = string | number | boolean | Date | null;

type List = { rows: Record<string, Cell>[]; total: number; truncated: boolean };

export type PairDetail = {
  snapshotAt: string;
  pair: Pair;
  payerChecks: boolean;
  limit: number;
  /** Balance(userId -> friendId) and the mirror row, when present. */
  balances: Record<string, Cell>[];
  /**
   * What the reconciler expects in Balance(userId -> friendId), over every row (not just the
   * lists): what the live expenses move between the two (~/utils/expenseFlows), plus
   * allocations of groups deleted since (their expenses are gone, the settlement still counts).
   */
  expected: { total: number; fromLiveExpenses: number; fromDeletedGroupAllocations: number };
  /**
   * Every expense paid by one of the two with the other as a participant, and every expense both
   * are participants of; `pairEffect` is what it moves between them (often 0).
   * Oldest first.
   */
  expenses: List;
  /** Both directions, oldest first. */
  settlementAllocations: List;
  groupBalances: List;
};

const CURRENCY = /^[A-Z0-9]{2,10}$/;

export const parsePair = (raw: string): Pair | null => {
  const [u, f, c, ...rest] = raw.split(',').map((s) => s.trim());
  if (0 < rest.length || !u || !f || !c) {
    return null;
  }
  const userId = Number(u);
  const friendId = Number(f);
  const currency = c.toUpperCase();
  if (
    !Number.isSafeInteger(userId) ||
    !Number.isSafeInteger(friendId) ||
    0 >= userId ||
    0 >= friendId ||
    userId === friendId ||
    !CURRENCY.test(currency)
  ) {
    return null;
  }
  return { userId, friendId, currency };
};

const list = (rows: Record<string, Cell>[], total: bigint | number | undefined, limit: number) => ({
  rows: rows.slice(0, limit),
  total: Number(total ?? 0),
  truncated: Number(total ?? 0) > Math.min(rows.length, limit),
});

export const pairDetail = async (
  db: PrismaClient,
  {
    pair,
    limit = PAIR_LIST_LIMIT,
    statementTimeoutMs = 30_000,
    workMem,
    maxWaitMs = 10_000,
    transactionTimeoutMs = 60_000,
  }: {
    pair: Pair;
    limit?: number;
    statementTimeoutMs?: number;
    workMem?: string;
    maxWaitMs?: number;
    transactionTimeoutMs?: number;
  },
): Promise<PairDetail> => {
  if (!Number.isInteger(limit) || 0 > limit || PAIR_LIST_LIMIT < limit) {
    throw new Error(`Invalid limit ${limit}`);
  }
  const { userId, friendId, currency } = pair;
  return db.$transaction(
    async (tx) => {
      const snapshotAt = await readOnlySnapshot(tx, statementTimeoutMs, workMem);

      const [column] = await tx.$queryRaw<{ present: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'ExpenseParticipant'
            AND column_name = 'paid'
        ) AS present`;
      const payerChecks = true === column?.present;
      const paid = (alias: string) =>
        payerChecks ? Prisma.raw(`${alias}.paid`) : Prisma.raw('NULL::int');

      const balances = await tx.$queryRaw<Record<string, Cell>[]>`
        SELECT "userId", "friendId", currency, amount, "importedFromSplitwise",
               "createdAt", "updatedAt"
        FROM "Balance"
        WHERE currency = ${currency}
          AND (("userId" = ${userId} AND "friendId" = ${friendId})
            OR ("userId" = ${friendId} AND "friendId" = ${userId}))
        ORDER BY "userId" = ${userId} DESC`;

      // The reconciler's model (balanceReconcile.ts, contrib): each edge of an expense moves
      // Balance(payer -> other) by -amount. One payer: -f.amount when the user paid, u.amount
      // when the friend paid, nothing when someone else paid. Several payers: their flows.
      const edges = await loadExpenseEdges(tx);
      const [expenses] = await tx.$queryRaw<
        {
          rows: Record<string, Cell>[] | null;
          total: bigint;
          fromLiveExpenses: bigint | null;
        }[]
      >`
        WITH pe AS MATERIALIZED (
          SELECT e.id, e."createdAt", e."updatedAt", e."deletedAt", e."deletedBy", e."updatedBy",
                 e."addedBy", e."expenseDate", e."splitType"::text AS "splitType", e.amount,
                 e."paidBy", e."groupId",
                 e."groupId" IS NOT NULL AND g.id IS NULL AS "groupDeleted",
                 e."recurringId", e."occurrenceDate", e."settlementAllocationVersion",
                 e."deletedAt" IS NULL AND e."deletedBy" IS NULL AND NOT e."scheduled" AS live,
                 u.amount AS "userAmount", ${paid('u')} AS "userPaid",
                 f.amount AS "friendAmount", ${paid('f')} AS "friendPaid",
                 (SELECT coalesce(sum(CASE
                           WHEN x.payer = ${userId} AND x.other = ${friendId} THEN -x.amount
                           WHEN x.payer = ${friendId} AND x.other = ${userId} THEN x.amount
                           ELSE 0 END), 0)
                  FROM ${expenseEdges(edges)} x WHERE x.id = e.id)::bigint AS "pairEffect"
          FROM "Expense" e
          LEFT JOIN "ExpenseParticipant" u ON u."expenseId" = e.id AND u."userId" = ${userId}
          LEFT JOIN "ExpenseParticipant" f ON f."expenseId" = e.id AND f."userId" = ${friendId}
          LEFT JOIN "Group" g ON g.id = e."groupId"
          WHERE e.currency = ${currency}
            AND e.id IN (
              SELECT "expenseId" FROM "ExpenseParticipant"
              WHERE "userId" IN (${userId}, ${friendId})
              UNION
              SELECT id FROM "Expense" WHERE "paidBy" IN (${userId}, ${friendId})
            )
            AND ((e."paidBy" = ${userId} AND f."userId" IS NOT NULL)
              OR (e."paidBy" = ${friendId} AND u."userId" IS NOT NULL)
              OR (u."userId" IS NOT NULL AND f."userId" IS NOT NULL))
        ),
        page AS (
          SELECT pe.*,
                 (SELECT count(*)::int FROM "ExpenseParticipant" p WHERE p."expenseId" = pe.id)
                   AS participants,
                 (SELECT count(*)::int FROM "SettlementAllocation" a
                  WHERE a."settlementExpenseId" = pe.id) AS allocations
          FROM pe ORDER BY "createdAt", id LIMIT ${limit}
        )
        SELECT (SELECT json_agg(page ORDER BY "createdAt", id) FROM page) AS rows,
               (SELECT count(*) FROM pe) AS total,
               (SELECT sum("pairEffect") FILTER (WHERE live) FROM pe) AS "fromLiveExpenses"`;

      // Same join as the reconciler's `allocation`: rows of deleted payments still count.
      const [allocations] = await tx.$queryRaw<
        { rows: Record<string, Cell>[] | null; total: bigint; fromDeletedGroups: bigint | null }[]
      >`
        WITH pa AS MATERIALIZED (
          SELECT a."settlementExpenseId", a."groupId", g.id IS NULL AS "groupDeleted", a.currency,
                 a."userId", a."friendId", a.amount, a."createdAt",
                 e."deletedAt" AS "settlementDeletedAt", e."paidBy" AS "settlementPaidBy",
                 e."groupId" AS "settlementGroupId"
          FROM "SettlementAllocation" a
          JOIN "Expense" e ON e.id = a."settlementExpenseId"
          LEFT JOIN "Group" g ON g.id = a."groupId"
          WHERE a.currency = ${currency}
            AND ((a."userId" = ${userId} AND a."friendId" = ${friendId})
              OR (a."userId" = ${friendId} AND a."friendId" = ${userId}))
        ),
        page AS (
          SELECT * FROM pa ORDER BY "createdAt", "settlementExpenseId", "groupId", "userId"
          LIMIT ${limit}
        )
        SELECT (SELECT json_agg(page ORDER BY "createdAt", "settlementExpenseId", "groupId",
                                "userId") FROM page) AS rows,
               (SELECT count(*) FROM pa) AS total,
               -- Stored in both directions, like the balances: this direction's rows only
               (SELECT sum(amount)::bigint FROM pa WHERE "groupDeleted" AND "userId" = ${userId})
                 AS "fromDeletedGroups"`;

      const [groupBalances] = await tx.$queryRaw<
        { rows: Record<string, Cell>[] | null; total: bigint }[]
      >`
        WITH pg AS MATERIALIZED (
          SELECT gb."groupId", gb.currency, gb."userId", gb."firendId" AS "friendId", gb.amount,
                 gb."updatedAt"
          FROM "GroupBalance" gb
          WHERE gb.currency = ${currency}
            AND ((gb."userId" = ${userId} AND gb."firendId" = ${friendId})
              OR (gb."userId" = ${friendId} AND gb."firendId" = ${userId}))
        ),
        page AS (
          SELECT pg.*,
                 EXISTS (SELECT 1 FROM "GroupUser" x WHERE x."groupId" = pg."groupId"
                         AND x."userId" = pg."userId") AS "userInGroup",
                 EXISTS (SELECT 1 FROM "GroupUser" x WHERE x."groupId" = pg."groupId"
                         AND x."userId" = pg."friendId") AS "friendInGroup"
          FROM pg ORDER BY "groupId", "userId" = ${userId} DESC LIMIT ${limit}
        )
        SELECT (SELECT json_agg(page ORDER BY "groupId", "userId" = ${userId} DESC) FROM page)
                 AS rows,
               (SELECT count(*) FROM pg) AS total`;

      const fromLiveExpenses = Number(expenses?.fromLiveExpenses ?? 0);
      const fromDeletedGroupAllocations = Number(allocations?.fromDeletedGroups ?? 0);

      return {
        snapshotAt: snapshotAt.toISOString(),
        pair,
        payerChecks,
        limit,
        balances,
        expected: {
          total: fromLiveExpenses + fromDeletedGroupAllocations,
          fromLiveExpenses,
          fromDeletedGroupAllocations,
        },
        expenses: list(expenses?.rows ?? [], expenses?.total, limit),
        settlementAllocations: list(allocations?.rows ?? [], allocations?.total, limit),
        groupBalances: list(groupBalances?.rows ?? [], groupBalances?.total, limit),
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: maxWaitMs,
      timeout: transactionTimeoutMs,
    },
  );
};
