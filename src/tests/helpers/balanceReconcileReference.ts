import { Prisma, type PrismaClient } from '@prisma/client';

import { type Mismatch, type ReconcileReport, readOnlySnapshot } from '~/scripts/balanceReconcile';

/**
 * The first, in-memory version of the reconciliation (from the multi-payer work), kept only as a
 * test oracle: `src/scripts/balanceReconcile.ts` computes the same report inside Postgres, and the
 * tests check that both agree exactly. Do not use it in production: it holds every expected
 * balance and allocation in Node memory (about 500 MiB on a production-sized database).
 *
 * Expected values, exactly as `updateBalances` writes them (single- and multi-payer alike):
 * - every live expense moves, for each participant p other than `paidBy`,
 *   Balance(paidBy -> p) by -p.amount and Balance(p -> paidBy) by +p.amount;
 * - group expenses move GroupBalance the same way;
 * - a personal payment that settled a pair set its group balances aside in
 *   `SettlementAllocation`, so GroupBalance = group expenses - allocations.
 */

export type ReferenceOptions = {
  /** Users (by id range) per batch. */
  batchSize?: number;
  /** Pause between batches, to stay gentle on a busy database. */
  pauseMs?: number;
  statementTimeoutMs?: number;
  onProgress?: (message: string) => void;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Postgres sums come back as BigInt; every value here fits a JS number exactly. */
const num = (value: bigint | number | null) => Number(value ?? 0);

const balanceKey = (currency: string, userId: number, friendId: number) =>
  `${currency}\u0000${userId}\u0000${friendId}`;
const groupKey = (groupId: number, currency: string, userId: number, friendId: number) =>
  `${groupId}\u0000${currency}\u0000${userId}\u0000${friendId}`;

const add = (map: Map<string, number>, key: string, amount: number) =>
  map.set(key, (map.get(key) ?? 0) + amount);

/** Inclusive id ranges of `size` ids covering every id from 0 to `max`, `max` included. */
export const idRanges = (max: number, size: number) =>
  Array.from(
    { length: Math.floor(Math.max(max, 0) / size) + 1 },
    (_, i) => [i * size, (i + 1) * size - 1] as const,
  );

export const reconcileBalancesReference = async (
  db: PrismaClient,
  {
    batchSize = 2_000,
    pauseMs = 25,
    statementTimeoutMs = 30_000,
    onProgress,
  }: ReferenceOptions = {},
): Promise<ReconcileReport> =>
  db.$transaction(
    async (tx) => {
      const snapshotAt = await readOnlySnapshot(tx, statementTimeoutMs);
      const progress = (message: string) => onProgress?.(message);

      const [limits] = await tx.$queryRaw<
        {
          maxUser: number | null;
          maxGroup: number | null;
          expenses: bigint;
          participants: bigint;
        }[]
      >`
        SELECT (SELECT max(id) FROM "User") AS "maxUser",
               (SELECT max(id) FROM "Group") AS "maxGroup",
               (SELECT count(*) FROM "Expense") AS expenses,
               (SELECT count(*) FROM "ExpenseParticipant") AS participants`;
      const userRanges = idRanges(limits?.maxUser ?? 0, batchSize);

      // Works before and after the multi-payer migration, so a baseline can be taken before deploy.
      const [column] = await tx.$queryRaw<{ present: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'ExpenseParticipant'
            AND column_name = 'paid'
        ) AS present`;
      const payerChecks = true === column?.present;
      const paidRowsSql = payerChecks ? Prisma.sql`count(p.paid)` : Prisma.sql`0::bigint`;

      // ---- Expected balances, from the expenses, batched by payer (indexed) ----
      const expectedBalance = new Map<string, number>();
      const expectedGroup = new Map<string, number>();
      let liveExpenses = 0;
      let multiPayerExpenses = 0;
      let deletedAtDeletedByDisagree = 0;
      const expensesNotAddingUpToZero: string[] = [];
      const invalidMultiPayerExpenses: { expenseId: string; reason: string }[] = [];

      for (const [from, to] of userRanges) {
        const contributions = await tx.$queryRaw<
          {
            currency: string;
            payer: number;
            other: number;
            groupId: number | null;
            total: bigint;
          }[]
        >`
          SELECT e.currency, e."paidBy" AS payer, p."userId" AS other, e."groupId",
                 sum(p.amount) AS total
          FROM "Expense" e
          JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
          WHERE e."paidBy" BETWEEN ${from} AND ${to}
            AND e."deletedAt" IS NULL AND e."deletedBy" IS NULL
            AND p."userId" <> e."paidBy"
          GROUP BY e.currency, e."paidBy", p."userId", e."groupId"`;

        contributions.forEach((row) => {
          const total = num(row.total);
          add(expectedBalance, balanceKey(row.currency, row.payer, row.other), -total);
          add(expectedBalance, balanceKey(row.currency, row.other, row.payer), total);
          if (null !== row.groupId) {
            add(expectedGroup, groupKey(row.groupId, row.currency, row.payer, row.other), -total);
            add(expectedGroup, groupKey(row.groupId, row.currency, row.other, row.payer), total);
          }
        });

        // Per-expense checks: rows add up to zero; multi-payer rows are complete and consistent.
        const perExpense = await tx.$queryRaw<
          {
            id: string;
            amount: number;
            deleted: boolean;
            disagree: boolean;
            net: bigint;
            paidRows: bigint;
            rows: bigint;
          }[]
        >`
          SELECT e.id, e.amount,
                 (e."deletedAt" IS NOT NULL OR e."deletedBy" IS NOT NULL) AS deleted,
                 ((e."deletedAt" IS NULL) <> (e."deletedBy" IS NULL)) AS disagree,
                 sum(p.amount) AS net, ${paidRowsSql} AS "paidRows", count(*) AS rows
          FROM "Expense" e
          JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
          WHERE e."paidBy" BETWEEN ${from} AND ${to}
          GROUP BY e.id`;
        const multiPayerIds = new Set<string>();
        perExpense.forEach((row) => {
          if (row.disagree) {
            deletedAtDeletedByDisagree += 1;
          }
          if (!row.deleted) {
            liveExpenses += 1;
          }
          if (0 !== num(row.net)) {
            expensesNotAddingUpToZero.push(row.id);
          }
          if (0 < num(row.paidRows)) {
            multiPayerExpenses += 1;
            multiPayerIds.add(row.id);
            if (num(row.paidRows) !== num(row.rows)) {
              invalidMultiPayerExpenses.push({
                expenseId: row.id,
                reason: 'some rows have no paid amount',
              });
            }
          }
        });

        if (multiPayerIds.size) {
          const paidRows = await tx.$queryRaw<
            { id: string; amount: number; paidBy: number; userId: number; paid: number }[]
          >`
            SELECT e.id, e.amount, e."paidBy", p."userId", p.paid
            FROM "Expense" e
            JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
            WHERE e."paidBy" BETWEEN ${from} AND ${to} AND p.paid IS NOT NULL`;
          const byExpense = new Map<string, typeof paidRows>();
          paidRows.forEach((row) => byExpense.set(row.id, [...(byExpense.get(row.id) ?? []), row]));
          byExpense.forEach((rows, expenseId) => {
            const [first] = rows;
            const paidSum = rows.reduce((sum, row) => sum + row.paid, 0);
            // The largest payer, the lowest user id on a tie.
            const primary = [...rows]
              .filter((row) => 0 !== row.paid)
              .sort((a, b) => Math.abs(b.paid) - Math.abs(a.paid) || a.userId - b.userId)[0];
            const reasons = [
              paidSum !== first!.amount && 'paid amounts do not add up to the amount',
              primary?.userId !== first!.paidBy && 'paidBy is not the largest payer',
              rows.filter((row) => 0 !== row.paid).length < 2 && 'fewer than two payers',
            ].filter(Boolean);
            if (reasons.length) {
              invalidMultiPayerExpenses.push({ expenseId, reason: reasons.join('; ') });
            }
          });
        }

        progress(`expenses paid by users ${from}-${to}`);
        await sleep(pauseMs);
      }

      // ---- What personal payments set aside from group balances ----
      // A group can only be deleted once all its balances are zero, and deleting it deletes its
      // expenses, but not the friend balances they made. At that point each pair's group
      // expenses add up to exactly what payments set aside for it, so for a deleted group those
      // allocations stand in for its expenses in Balance (and there is no GroupBalance left).
      const allocations = await tx.$queryRaw<
        {
          settlementExpenseId: string;
          groupId: number;
          currency: string;
          userId: number;
          friendId: number;
          amount: number;
          live: boolean;
          groupExists: boolean;
        }[]
      >`
        SELECT a."settlementExpenseId", a."groupId", a.currency, a."userId", a."friendId", a.amount,
               (e."deletedAt" IS NULL AND e."deletedBy" IS NULL) AS live,
               (g.id IS NOT NULL) AS "groupExists"
        FROM "SettlementAllocation" a
        JOIN "Expense" e ON e.id = a."settlementExpenseId"
        LEFT JOIN "Group" g ON g.id = a."groupId"`;
      const allocationsOfDeletedPayments = new Set<string>();
      let allocationsOfDeletedGroups = 0;
      allocations.forEach((a) => {
        if (a.groupExists) {
          add(expectedGroup, groupKey(a.groupId, a.currency, a.userId, a.friendId), -a.amount);
        } else {
          add(expectedBalance, balanceKey(a.currency, a.userId, a.friendId), a.amount);
          allocationsOfDeletedGroups += 1;
        }
        if (!a.live) {
          allocationsOfDeletedPayments.add(a.settlementExpenseId);
        }
      });

      // ---- Stored rows, batched by primary key prefix ----
      const storedBalance = new Map<string, number>();
      const importedFromSplitwise = new Set<string>();
      for (const [from, to] of userRanges) {
        const rows = await tx.$queryRaw<
          {
            userId: number;
            friendId: number;
            currency: string;
            amount: number;
            imported: boolean;
          }[]
        >`
          SELECT "userId", "friendId", currency, amount, "importedFromSplitwise" AS imported
          FROM "Balance" WHERE "userId" BETWEEN ${from} AND ${to}`;
        rows.forEach((row) => {
          const key = balanceKey(row.currency, row.userId, row.friendId);
          storedBalance.set(key, row.amount);
          if (row.imported) {
            importedFromSplitwise.add(key);
          }
        });
        progress(`Balance rows of users ${from}-${to}`);
        await sleep(pauseMs);
      }

      const storedGroup = new Map<string, number>();
      for (const [from, to] of idRanges(limits?.maxGroup ?? 0, batchSize)) {
        const rows = await tx.$queryRaw<
          { groupId: number; currency: string; userId: number; friendId: number; amount: number }[]
        >`
          SELECT "groupId", currency, "userId", "firendId" AS "friendId", amount
          FROM "GroupBalance" WHERE "groupId" BETWEEN ${from} AND ${to}`;
        rows.forEach((row) =>
          storedGroup.set(
            groupKey(row.groupId, row.currency, row.userId, row.friendId),
            row.amount,
          ),
        );
        progress(`GroupBalance rows of groups ${from}-${to}`);
        await sleep(pauseMs);
      }

      // ---- Compare ----
      const mismatches: Mismatch[] = [];
      new Set([...storedBalance.keys(), ...expectedBalance.keys()]).forEach((key) => {
        const stored = storedBalance.get(key) ?? 0;
        const expected = expectedBalance.get(key) ?? 0;
        if (stored !== expected) {
          const [currency, userId, friendId] = key.split('\u0000');
          mismatches.push({
            table: 'Balance',
            groupId: null,
            currency: currency!,
            userId: Number(userId),
            friendId: Number(friendId),
            stored,
            expected,
            importedFromSplitwise: importedFromSplitwise.has(key),
          });
        }
      });
      new Set([...storedGroup.keys(), ...expectedGroup.keys()]).forEach((key) => {
        const stored = storedGroup.get(key) ?? 0;
        const expected = expectedGroup.get(key) ?? 0;
        if (stored !== expected) {
          const [groupId, currency, userId, friendId] = key.split('\u0000');
          mismatches.push({
            table: 'GroupBalance',
            groupId: Number(groupId),
            currency: currency!,
            userId: Number(userId),
            friendId: Number(friendId),
            stored,
            expected,
            importedFromSplitwise: false,
          });
        }
      });

      const unmirrored: ReconcileReport['unmirrored'] = [];
      storedBalance.forEach((amount, key) => {
        const [currency, userId, friendId] = key.split('\u0000');
        if (
          amount +
            (storedBalance.get(balanceKey(currency!, Number(friendId), Number(userId))) ?? 0) !==
          0
        ) {
          unmirrored.push({
            table: 'Balance',
            groupId: null,
            currency: currency!,
            userId: Number(userId),
            friendId: Number(friendId),
          });
        }
      });
      storedGroup.forEach((amount, key) => {
        const [groupId, currency, userId, friendId] = key.split('\u0000');
        const mirror =
          storedGroup.get(groupKey(Number(groupId), currency!, Number(friendId), Number(userId))) ??
          0;
        if (amount + mirror !== 0) {
          unmirrored.push({
            table: 'GroupBalance',
            groupId: Number(groupId),
            currency: currency!,
            userId: Number(userId),
            friendId: Number(friendId),
          });
        }
      });

      const sortMismatches = (a: Mismatch, b: Mismatch) =>
        a.table.localeCompare(b.table) ||
        (a.groupId ?? 0) - (b.groupId ?? 0) ||
        a.currency.localeCompare(b.currency) ||
        a.userId - b.userId ||
        a.friendId - b.friendId;
      mismatches.sort(sortMismatches);

      const balanceMismatches = mismatches.filter((m) => 'Balance' === m.table);
      return {
        snapshotAt: snapshotAt.toISOString(),
        payerChecks,
        limit: null,
        counts: {
          expenses: num(limits?.expenses ?? 0n),
          liveExpenses,
          multiPayerExpenses,
          participantRows: num(limits?.participants ?? 0n),
          balanceRows: storedBalance.size,
          groupBalanceRows: storedGroup.size,
          settlementAllocations: allocations.length,
          balanceMismatches: balanceMismatches.filter((m) => !m.importedFromSplitwise).length,
          balanceMismatchesImportedFromSplitwise: balanceMismatches.filter(
            (m) => m.importedFromSplitwise,
          ).length,
          groupBalanceMismatches: mismatches.length - balanceMismatches.length,
          unmirroredBalanceRows: unmirrored.filter((u) => 'Balance' === u.table).length,
          unmirroredGroupBalanceRows: unmirrored.filter((u) => 'GroupBalance' === u.table).length,
          expensesNotAddingUpToZero: expensesNotAddingUpToZero.length,
          invalidMultiPayerExpenses: invalidMultiPayerExpenses.length,
          deletedAtDeletedByDisagree,
          allocationsOfDeletedPayments: allocationsOfDeletedPayments.size,
          allocationsOfDeletedGroups,
        },
        mismatches,
        unmirrored,
        expensesNotAddingUpToZero: expensesNotAddingUpToZero.sort(),
        invalidMultiPayerExpenses: invalidMultiPayerExpenses.sort((a, b) =>
          a.expenseId.localeCompare(b.expenseId),
        ),
        allocationsOfDeletedPayments: [...allocationsOfDeletedPayments].sort(),
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 10_000,
      timeout: 15 * 60_000,
    },
  );
