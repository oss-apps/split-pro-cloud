import { Prisma, type PrismaClient } from '@prisma/client';

import { readOnlySnapshot } from '~/scripts/balanceReconcile';

/**
 * Read-only detail of one Balance pair (two users, one currency) for investigating a
 * reconciliation finding: every expense, live or deleted, with a participant row for both users,
 * the settlement allocations between them, their GroupBalance rows and both Balance rows.
 *
 * Same guarantees as the reconciliation: one READ ONLY, REPEATABLE READ transaction with a
 * statement and lock timeout, and only ids, cents, enums, flags and timestamps: never names,
 * emails, expense names or notes.
 */

/** A pair has at most a few thousand expenses; more than this is not a pair worth reading here. */
export const PAIR_MAX_EXPENSES = 5_000;

export type Pair = { userId: number; friendId: number; currency: string };

/** Timestamps come back as Dates and are serialised as ISO strings. */
type Cell = string | number | boolean | Date | null;

export type PairDetail = {
  snapshotAt: string;
  pair: Pair;
  payerChecks: boolean;
  /** Balance(userId -> friendId) and the mirror row, or null when absent. */
  balances: Record<string, Cell>[];
  /** What the live expenses add to Balance(userId -> friendId), in cents. */
  expectedFromLiveExpenses: number;
  /**
   * What allocations of groups deleted since add to Balance(userId -> friendId): their group
   * expenses are gone but the settlement still moved the balance. The reconciler's expected value
   * is the sum of both.
   */
  expectedFromDeletedGroupAllocations: number;
  expenses: Record<string, Cell>[];
  truncated: boolean;
  settlementAllocations: Record<string, Cell>[];
  groupBalances: Record<string, Cell>[];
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

export const pairDetail = async (
  db: PrismaClient,
  {
    pair,
    statementTimeoutMs = 30_000,
    workMem,
    maxWaitMs = 10_000,
    transactionTimeoutMs = 60_000,
  }: {
    pair: Pair;
    statementTimeoutMs?: number;
    workMem?: string;
    maxWaitMs?: number;
    transactionTimeoutMs?: number;
  },
): Promise<PairDetail> => {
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

      // u is the user, f the friend. What an expense adds to Balance(user -> friend): when the
      // user paid, -f.amount (the friend owes them); when the friend paid, u.amount. Multi-payer
      // expenses use the participant amounts the same way: the reconciler's model.
      const expenses = await tx.$queryRaw<Record<string, Cell>[]>`
        SELECT e.id, e."createdAt", e."updatedAt", e."deletedAt", e."deletedBy", e."updatedBy",
               e."addedBy", e."expenseDate", e."splitType"::text AS "splitType", e.amount,
               e."paidBy", e."groupId", e."groupId" IS NOT NULL AND g.id IS NULL AS "groupDeleted",
               e."recurringId", e."occurrenceDate", e."settlementAllocationVersion",
               (SELECT count(*)::int FROM "ExpenseParticipant" p WHERE p."expenseId" = e.id)
                 AS participants,
               u.amount AS "userAmount", ${paid('u')} AS "userPaid",
               f.amount AS "friendAmount", ${paid('f')} AS "friendPaid",
               CASE WHEN e."paidBy" = ${userId} THEN -f.amount
                    WHEN e."paidBy" = ${friendId} THEN u.amount
                    ELSE 0 END AS "pairEffect",
               (SELECT count(*)::int FROM "SettlementAllocation" a WHERE a."settlementExpenseId" = e.id)
                 AS allocations
        FROM "Expense" e
        JOIN "ExpenseParticipant" u ON u."expenseId" = e.id AND u."userId" = ${userId}
        JOIN "ExpenseParticipant" f ON f."expenseId" = e.id AND f."userId" = ${friendId}
        LEFT JOIN "Group" g ON g.id = e."groupId"
        WHERE e.currency = ${currency}
        ORDER BY e."createdAt", e.id
        LIMIT ${PAIR_MAX_EXPENSES + 1}`;
      const truncated = expenses.length > PAIR_MAX_EXPENSES;
      const page = expenses.slice(0, PAIR_MAX_EXPENSES);

      const settlementAllocations = await tx.$queryRaw<Record<string, Cell>[]>`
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
        ORDER BY a."createdAt", a."settlementExpenseId", a."groupId"`;

      const groupBalances = await tx.$queryRaw<Record<string, Cell>[]>`
        SELECT gb."groupId", gb.currency, gb."userId", gb."firendId" AS "friendId", gb.amount,
               gb."updatedAt",
               EXISTS (SELECT 1 FROM "GroupUser" x WHERE x."groupId" = gb."groupId"
                       AND x."userId" = gb."userId") AS "userInGroup",
               EXISTS (SELECT 1 FROM "GroupUser" x WHERE x."groupId" = gb."groupId"
                       AND x."userId" = gb."firendId") AS "friendInGroup"
        FROM "GroupBalance" gb
        WHERE gb.currency = ${currency}
          AND ((gb."userId" = ${userId} AND gb."firendId" = ${friendId})
            OR (gb."userId" = ${friendId} AND gb."firendId" = ${userId}))
        ORDER BY gb."groupId", gb."userId" = ${userId} DESC`;

      const expectedFromLiveExpenses = page
        .filter((e) => null === e.deletedAt && null === e.deletedBy)
        .reduce((sum, e) => sum + Number(e.pairEffect ?? 0), 0);

      const expectedFromDeletedGroupAllocations = settlementAllocations
        // Stored in both directions, like the balances: the reconciler sums this one's rows
        .filter((a) => true === a.groupDeleted && a.userId === userId)
        .reduce((sum, a) => sum + Number(a.amount ?? 0), 0);

      return {
        snapshotAt: snapshotAt.toISOString(),
        pair,
        payerChecks,
        balances,
        expectedFromLiveExpenses,
        expectedFromDeletedGroupAllocations,
        expenses: page,
        truncated,
        settlementAllocations,
        groupBalances,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: maxWaitMs,
      timeout: transactionTimeoutMs,
    },
  );
};
