import { Prisma, type PrismaClient } from '@prisma/client';

import {
  type FlowEdges,
  expenseEdges,
  invalidPayerCtes,
  loadExpenseEdges,
  mirrorCtes,
  mismatchCtes,
  readOnlySnapshot,
} from '~/scripts/balanceReconcile';

/**
 * Read-only drilldown into one kind of reconciliation finding (see balanceReconcile.ts): every row
 * of that kind with the facts that tell a real data problem from history the reconciler does not
 * model, a page of those rows, and counts per value of each fact.
 *
 * Same guarantees as the reconciliation: one READ ONLY, REPEATABLE READ transaction with a
 * statement and lock timeout, all the aggregation in Postgres, at most `limit` rows back, and only
 * ids, cents, currencies, enums, flags and months: never names, emails or expense names.
 *
 * The facts are evidence, not proof. `cause` is the first matching explanation, in the order the
 * CASE lists them; the flags behind it are in the row too.
 */

export const DRILLDOWN_KINDS = [
  'balance',
  'groupBalance',
  'unmirroredBalance',
  'unmirroredGroupBalance',
  'expenseNotAddingUpToZero',
  'invalidMultiPayerExpense',
  'allocationOfDeletedPayment',
  'allocationOfDeletedGroup',
] as const;

export type DrilldownKind = (typeof DRILLDOWN_KINDS)[number];

/**
 * When `fix: harden cloud balance integrity` (#2) was merged. Writes before it went through the
 * code from 2024: floats rounded per row, the "any participant at 0 clears the group" rule, no
 * guard against deleting an expense twice, and group deletion without a balance check.
 */
export const LEGACY_CUTOFF = '2026-10-11T00:00:00Z';

/** Keeps a page under ~0.7 MB of JSON and the web process's memory small. */
export const DRILLDOWN_MAX_LIMIT = 1_000;
const MAX_VALUES_PER_FACT = 200;

type Cell = string | number | boolean | null;

export type BreakdownEntry = {
  value: string | null;
  count: number;
  /** Sum of |stored - expected| (or |amount|) in cents, for the kinds about an amount. */
  cents: number | null;
};

export type Drilldown = {
  snapshotAt: string;
  kind: DrilldownKind;
  /** Every row of this kind. */
  total: number;
  offset: number;
  limit: number;
  rows: Record<string, Cell>[];
  /**
   * Per fact, the number of rows with each value: months in order, the rest most common first.
   * Null when not asked for (later pages: the breakdown covers every row, not just the page).
   */
  breakdown: Record<string, BreakdownEntry[]> | null;
  context: { groups: number; maxGroupId: number; legacyCutoff: string; payerChecks: boolean };
};

type KindQuery = {
  /** CTEs ending with a materialized `r`: one row per finding, output columns only. */
  ctes: Prisma.Sql;
  order: string;
  facts: readonly string[];
  /** Expression over `r` summed for `cents`, or null. */
  cents: string | null;
};

const month = (column: string) => `to_char(${column}, 'YYYY-MM')`;
const live = (alias: string) => `(${alias}."deletedAt" IS NULL AND ${alias}."deletedBy" IS NULL)`;
const cutoff = Prisma.sql`${LEGACY_CUTOFF}::timestamptz`;

/**
 * Every expense row but the payer's, keyed by what it moves: (currency, payer, other, groupId).
 * OFFSET 0 keeps it one unit, so it is only ever joined on that whole key (a hash join after one
 * pass over the expenses), never on currency or payer alone.
 */
const edgesOf = (edges: FlowEdges, where = '') =>
  Prisma.sql`(
    SELECT e.id, e.currency, x.payer, x.other, x.amount,
           e."groupId", e."splitType"::text AS "splitType", e."createdAt", e."updatedAt",
           e."updatedBy" IS NOT NULL AS edited, (${Prisma.raw(live('e'))} AND NOT e."scheduled") AS live
    FROM ${expenseEdges(edges)} x
    JOIN "Expense" e ON e.id = x.id
    ${Prisma.raw(where)}
    OFFSET 0
  )`;

const balanceQuery = (edges: FlowEdges): KindQuery => ({
  ctes: Prisma.sql`
    ${mismatchCtes(edges)},
    sel AS MATERIALIZED (
      SELECT m.currency, m."userId", m."friendId", m.stored, m.expected,
             m.stored - m.expected AS diff, m.imported,
             least(m."userId", m."friendId") AS lo, greatest(m."userId", m."friendId") AS hi
      FROM "balanceMismatch" m
    ),
    -- The pairs, only to find their expenses: the evidence is per direction (see pairFacts)
    pairs AS MATERIALIZED (SELECT DISTINCT currency, lo, hi FROM sel),
    -- Both directions of each pair, keyed like an expense row. sign turns the row's amount into
    -- what it adds to Balance(lo -> hi): the payer's balance towards the other moves by -amount
    "pairDir" AS MATERIALIZED (
      SELECT currency, lo AS payer, hi AS other, lo, hi, -1 AS sign FROM pairs
      UNION ALL
      SELECT currency, hi, lo, lo, hi, 1 FROM pairs
    ),
    -- Every expense between the pair, live or deleted; c is what it adds to Balance(lo -> hi)
    "pairExpense" AS MATERIALIZED (
      SELECT x.id, d.currency, d.lo, d.hi, d.sign * x.amount AS c, x."groupId", x."splitType",
             x."createdAt", x."updatedAt", x.edited, x.live
      FROM ${edgesOf(edges)} x
      JOIN "pairDir" d ON d.currency = x.currency AND d.payer = x.payer AND d.other = x.other
    ),
    -- Per pair, once: what does not depend on the direction
    "pairCounts" AS MATERIALIZED (
      SELECT currency, lo, hi,
             count(*) FILTER (WHERE live) AS "liveExpenses",
             count(*) FILTER (WHERE NOT live) AS "deletedExpenses",
             count(*) FILTER (WHERE live AND "groupId" IS NOT NULL) AS "liveGroupExpenses",
             count(*) FILTER (
               WHERE live AND "groupId" IS NULL AND 'SETTLEMENT' = "splitType"
             ) AS "personalSettlements",
             count(*) FILTER (WHERE edited) AS "editedExpenses",
             ${Prisma.raw(month('min("createdAt")'))} AS "firstExpenseMonth",
             ${Prisma.raw(month('max("createdAt") FILTER (WHERE live)'))} AS "lastExpenseMonth",
             max("updatedAt") AS "lastExpenseWrite"
      FROM "pairExpense" GROUP BY currency, lo, hi
    ),
    -- Per direction, with its own delta. t is the row's stored - expected turned to lo -> hi,
    -- the orientation of c, so an expense explains the row when c = t (or undoes it when c = -t).
    -- Equality joins on distinct amounts: hashed, never a scan per row.
    "pairAmount" AS MATERIALIZED (SELECT DISTINCT currency, lo, hi, live, c FROM "pairExpense"),
    "rowTarget" AS MATERIALIZED (
      SELECT currency, "userId", "friendId", lo, hi,
             CASE WHEN "userId" = lo THEN diff ELSE -diff END AS t
      FROM sel
    ),
    "rowMatch" AS MATERIALIZED (
      SELECT s.currency, s."userId", s."friendId",
             bool_or(NOT a.live AND a.c = -s.t) AS "diffUndoesDeletedExpense",
             bool_or(NOT a.live AND a.c = s.t) AS "diffIsDeletedExpense",
             bool_or(a.live AND a.c = s.t) AS "diffIsLiveExpense",
             bool_or(a.live AND a.c = -s.t) AS "diffUndoesLiveExpense"
      FROM "rowTarget" s
      JOIN "pairAmount" a ON a.currency = s.currency AND a.lo = s.lo AND a.hi = s.hi AND a.c = s.t
      GROUP BY 1, 2, 3
      UNION ALL
      SELECT s.currency, s."userId", s."friendId", bool_or(NOT a.live), false, false, bool_or(a.live)
      FROM "rowTarget" s
      JOIN "pairAmount" a ON a.currency = s.currency AND a.lo = s.lo AND a.hi = s.hi AND a.c = -s.t
      GROUP BY 1, 2, 3
    ),
    "pairFacts" AS (
      SELECT s.currency, s."userId", s."friendId",
             coalesce(n."liveExpenses", 0) AS "liveExpenses",
             coalesce(n."deletedExpenses", 0) AS "deletedExpenses",
             coalesce(n."liveGroupExpenses", 0) AS "liveGroupExpenses",
             coalesce(n."personalSettlements", 0) AS "personalSettlements",
             coalesce(n."editedExpenses", 0) AS "editedExpenses",
             n."firstExpenseMonth", n."lastExpenseMonth", n."lastExpenseWrite",
             coalesce(bool_or(x."diffUndoesDeletedExpense"), false) AS "diffUndoesDeletedExpense",
             coalesce(bool_or(x."diffIsDeletedExpense"), false) AS "diffIsDeletedExpense",
             coalesce(bool_or(x."diffIsLiveExpense"), false) AS "diffIsLiveExpense",
             coalesce(bool_or(x."diffUndoesLiveExpense"), false) AS "diffUndoesLiveExpense"
      FROM "rowTarget" s
      LEFT JOIN "pairCounts" n ON n.currency = s.currency AND n.lo = s.lo AND n.hi = s.hi
      LEFT JOIN "rowMatch" x
        ON x.currency = s.currency AND x."userId" = s."userId" AND x."friendId" = s."friendId"
      GROUP BY s.currency, s."userId", s."friendId", n."liveExpenses", n."deletedExpenses",
               n."liveGroupExpenses", n."personalSettlements", n."editedExpenses",
               n."firstExpenseMonth", n."lastExpenseMonth", n."lastExpenseWrite"
    ),
    -- Materialized, so lo and hi are plain columns and the join below uses the whole key
    "deletedGroupPair" AS MATERIALIZED (
      -- Both directions, keyed like the rows: joined on (currency, userId, friendId)
      SELECT currency, "userId", "friendId" FROM allocation WHERE NOT "groupExists"
      UNION
      SELECT currency, "friendId", "userId" FROM allocation WHERE NOT "groupExists"
    ),
    r AS MATERIALIZED (
      SELECT m.currency, m."userId", m."friendId", m.stored, m.expected, m.diff, m.imported,
             CASE
               WHEN m.imported THEN 'importedFromSplitwise'
               WHEN 0 = f."liveExpenses" + f."deletedExpenses" THEN 'noExpensesBetweenPair'
               WHEN dg."userId" IS NOT NULL THEN 'deletedGroupAllocation'
               WHEN f."diffUndoesDeletedExpense" THEN 'deletedExpenseRevertedTwice'
               WHEN f."diffIsDeletedExpense" THEN 'deletedExpenseStillApplied'
               WHEN f."diffIsLiveExpense" THEN 'liveExpenseAppliedTwice'
               WHEN f."diffUndoesLiveExpense" THEN 'liveExpenseNotApplied'
               WHEN b."updatedAt" > f."lastExpenseWrite" + interval '1 minute'
                 THEN 'balanceWrittenAfterExpenses'
               WHEN 0 = m.stored THEN 'storedZero'
               ELSE 'other'
             END AS cause,
             0 = m.stored AS "storedZero", 0 = m.expected AS "expectedZero",
             b."userId" IS NULL AS "rowMissing",
             ${Prisma.raw(month('b."createdAt"'))} AS "balanceCreatedMonth",
             ${Prisma.raw(month('b."updatedAt"'))} AS "balanceUpdatedMonth",
             coalesce(b."updatedAt" > f."lastExpenseWrite" + interval '1 minute', false)
               AS "balanceWrittenAfterExpenses",
             f."liveExpenses", f."deletedExpenses", f."liveGroupExpenses",
             f."personalSettlements", f."editedExpenses",
             0 < f."liveGroupExpenses" AS "hasGroupExpenses",
             0 < f."personalSettlements" AS "hasPersonalSettlements",
             0 < f."deletedExpenses" AS "hasDeletedExpenses",
             0 < f."editedExpenses" AS "hasEditedExpenses",
             f."firstExpenseMonth", f."lastExpenseMonth",
             dg."userId" IS NOT NULL AS "deletedGroupAllocation",
             f."diffUndoesDeletedExpense", f."diffIsDeletedExpense",
             f."diffIsLiveExpense", f."diffUndoesLiveExpense"
      FROM sel m
      JOIN "pairFacts" f
        ON f.currency = m.currency AND f."userId" = m."userId" AND f."friendId" = m."friendId"
      LEFT JOIN "Balance" b
        ON b."userId" = m."userId" AND b."friendId" = m."friendId" AND b.currency = m.currency
      LEFT JOIN "deletedGroupPair" dg
        ON dg.currency = m.currency AND dg."userId" = m."userId" AND dg."friendId" = m."friendId"
    )`,
  order: `currency COLLATE "C", "userId", "friendId"`,
  facts: [
    'cause',
    'imported',
    'storedZero',
    'expectedZero',
    'rowMissing',
    'hasGroupExpenses',
    'hasPersonalSettlements',
    'hasDeletedExpenses',
    'hasEditedExpenses',
    'deletedGroupAllocation',
    'balanceWrittenAfterExpenses',
    'balanceCreatedMonth',
    'balanceUpdatedMonth',
    'firstExpenseMonth',
    'lastExpenseMonth',
    'currency',
  ],
  cents: 'abs(diff)',
});

const groupBalanceQuery = (edges: FlowEdges): KindQuery => ({
  ctes: Prisma.sql`
    ${mismatchCtes(edges)},
    sel AS MATERIALIZED (
      SELECT m."groupId", m.currency, m."userId", m."friendId", m.stored, m.expected,
             m.stored - m.expected AS diff,
             least(m."userId", m."friendId") AS lo, greatest(m."userId", m."friendId") AS hi
      FROM "groupMismatch" m
    ),
    -- The pairs, only to find their expenses: the evidence is per direction (see resetFacts)
    pairs AS MATERIALIZED (SELECT DISTINCT "groupId", currency, lo, hi FROM sel),
    -- Both directions, keyed like an expense row; sign as in the balance kind
    "pairDir" AS MATERIALIZED (
      SELECT "groupId", currency, lo AS payer, hi AS other, lo, hi, -1 AS sign FROM pairs
      UNION ALL
      SELECT "groupId", currency, hi, lo, lo, hi, 1 FROM pairs
    ),
    "pairExpense" AS MATERIALIZED (
      SELECT x.id, d."groupId", d.currency, d.lo, d.hi, d.sign * x.amount AS c,
             x."createdAt", x.edited, x.live
      FROM ${edgesOf(edges, 'WHERE e."groupId" IS NOT NULL')} x
      JOIN "pairDir" d ON d."groupId" = x."groupId" AND d.currency = x.currency
                      AND d.payer = x.payer AND d.other = x.other
    ),
    "expenseFacts" AS MATERIALIZED (
      SELECT "groupId", currency, lo, hi,
             count(*) FILTER (WHERE live) AS "liveExpenses",
             count(*) FILTER (WHERE NOT live) AS "deletedExpenses",
             count(*) FILTER (WHERE edited) AS "editedExpenses",
             ${Prisma.raw(month('min("createdAt") FILTER (WHERE live)'))} AS "firstExpenseMonth",
             ${Prisma.raw(month('max("createdAt") FILTER (WHERE live)'))} AS "lastExpenseMonth"
      FROM "pairExpense" GROUP BY "groupId", currency, lo, hi
    ),
    -- A reset at some point clears everything before it: expected - stored is then the sum of
    -- the live expenses up to that point. The latest such point, if any.
    running AS (
      SELECT "groupId", currency, lo, hi, "createdAt",
             sum(c) OVER (PARTITION BY "groupId", currency, lo, hi
                          ORDER BY "createdAt", id ROWS UNBOUNDED PRECEDING) AS cum
      FROM "pairExpense" WHERE live
    ),
    -- Per mismatched row, in its own direction: the running total (cum is for lo -> hi) that
    -- equals that row's own expected - stored
    "resetFacts" AS MATERIALIZED (
      SELECT s."groupId", s.currency, s."userId", s."friendId", max(x."createdAt") AS "resetAt"
      FROM running x
      JOIN (
        -- The row's expected - stored, turned to lo -> hi like cum: a hashed equality join
        SELECT *, CASE WHEN "userId" = lo THEN -diff ELSE diff END AS t FROM sel
      ) s ON s."groupId" = x."groupId" AND s.currency = x.currency
         AND s.lo = x.lo AND s.hi = x.hi AND x.cum = s.t
      GROUP BY s."groupId", s.currency, s."userId", s."friendId"
    ),
    -- Live personal (non-group) expenses between the pair, in the row's currency
    "personalDir" AS MATERIALIZED (SELECT DISTINCT currency, payer, other, lo, hi FROM "pairDir"),
    "personalPair" AS MATERIALIZED (
      SELECT d.currency, d.lo, d.hi,
             count(*) FILTER (WHERE 'SETTLEMENT' = x."splitType") AS settlements,
             count(*) FILTER (
               WHERE 'SETTLEMENT' = x."splitType" AND x."createdAt" < ${cutoff}
             ) AS "legacySettlements",
             max(x."createdAt") AS "lastPersonalAt"
      FROM ${edgesOf(edges, `WHERE e."groupId" IS NULL AND ${live('e')}`)} x
      JOIN "personalDir" d ON d.currency = x.currency AND d.payer = x.payer AND d.other = x.other
      GROUP BY d.currency, d.lo, d.hi
    ),
    r AS MATERIALIZED (
      SELECT m."groupId", m.currency, m."userId", m."friendId", m.stored, m.expected, m.diff,
             CASE
               WHEN rf."resetAt" IS NOT NULL AND 0 = m.stored THEN 'resetToZero'
               WHEN rf."resetAt" IS NOT NULL THEN 'resetThenMoreExpenses'
               WHEN 0 = coalesce(f."liveExpenses", 0) THEN 'noLiveExpenses'
               WHEN 0 = m.stored THEN 'storedZero'
               ELSE 'other'
             END AS cause,
             0 = m.stored AS "storedZero", 0 = m.expected AS "expectedZero",
             gb."userId" IS NULL AS "rowMissing",
             coalesce(f."liveExpenses", 0) AS "liveExpenses",
             coalesce(f."deletedExpenses", 0) AS "deletedExpenses",
             0 < coalesce(f."deletedExpenses", 0) AS "hasDeletedExpenses",
             0 < coalesce(f."editedExpenses", 0) AS "hasEditedExpenses",
             f."firstExpenseMonth", f."lastExpenseMonth",
             ${Prisma.raw(month('rf."resetAt"'))} AS "resetMonth",
             rf."resetAt" < ${cutoff} AS "resetBeforeCutoff",
             coalesce(pp."lastPersonalAt" >= rf."resetAt", false) AS "personalExpenseAfterReset",
             0 < coalesce(pp.settlements, 0) AS "pairHasPersonalSettlements",
             0 < coalesce(pp."legacySettlements", 0) AS "pairHasLegacyPersonalSettlements",
             0 = coalesce(fb.amount, 0) AS "friendBalanceZero",
             coalesce(fb."importedFromSplitwise", false) AS "friendBalanceImported",
             g."splitwiseGroupId" IS NOT NULL AS "splitwiseGroup",
             ${Prisma.raw(month('g."createdAt"'))} AS "groupCreatedMonth",
             (EXISTS (SELECT 1 FROM "GroupUser" u WHERE u."groupId" = m."groupId" AND u."userId" = m.lo)
              AND EXISTS (SELECT 1 FROM "GroupUser" u
                          WHERE u."groupId" = m."groupId" AND u."userId" = m.hi)) AS "bothMembers",
             rl."groupId" IS NOT NULL AS repaired
      FROM sel m
      LEFT JOIN "expenseFacts" f ON f."groupId" = m."groupId" AND f.currency = m.currency
                                AND f.lo = m.lo AND f.hi = m.hi
      LEFT JOIN "resetFacts" rf ON rf."groupId" = m."groupId" AND rf.currency = m.currency
                               AND rf."userId" = m."userId" AND rf."friendId" = m."friendId"
      LEFT JOIN "personalPair" pp ON pp.currency = m.currency AND pp.lo = m.lo AND pp.hi = m.hi
      LEFT JOIN "Balance" fb
        ON fb."userId" = m."userId" AND fb."friendId" = m."friendId" AND fb.currency = m.currency
      LEFT JOIN "GroupBalance" gb
        ON gb."groupId" = m."groupId" AND gb.currency = m.currency
       AND gb."userId" = m."userId" AND gb."firendId" = m."friendId"
      LEFT JOIN "Group" g ON g.id = m."groupId"
      -- Rows the #8 repair touched: distinct keys, hashed (the log can be long)
      LEFT JOIN (
        SELECT DISTINCT "groupId", currency, "userId", "friendId" FROM "BalanceRepairLog"
      ) rl ON rl."groupId" = m."groupId" AND rl.currency = m.currency
          AND rl."userId" = m."userId" AND rl."friendId" = m."friendId"
    )`,
  order: `"groupId", currency COLLATE "C", "userId", "friendId"`,
  facts: [
    'cause',
    'storedZero',
    'expectedZero',
    'rowMissing',
    'resetBeforeCutoff',
    'personalExpenseAfterReset',
    'pairHasPersonalSettlements',
    'pairHasLegacyPersonalSettlements',
    'friendBalanceZero',
    'friendBalanceImported',
    'splitwiseGroup',
    'bothMembers',
    'repaired',
    'hasDeletedExpenses',
    'hasEditedExpenses',
    'resetMonth',
    'firstExpenseMonth',
    'lastExpenseMonth',
    'groupCreatedMonth',
    'currency',
  ],
  cents: 'abs(diff)',
});

const expenseNotZeroQuery = (): KindQuery => ({
  ctes: Prisma.sql`
    per AS MATERIALIZED (
      SELECT e.id, e."createdAt", e."splitType", e."groupId", e.currency, e.amount::bigint AS amount,
             e."updatedBy" IS NOT NULL AS edited, e."recurringId" IS NOT NULL AS recurring,
             NOT ${Prisma.raw(live('e'))} AS deleted,
             sum(p.amount)::bigint AS net, count(*) AS participants,
             (sum(p.amount) FILTER (WHERE p."userId" = e."paidBy"))::bigint AS "payerAmount"
      FROM "Expense" e
      JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
      GROUP BY e.id
    ),
    r AS MATERIALIZED (
      SELECT id AS "expenseId",
             CASE
               WHEN "payerAmount" IS NULL AND net = -amount THEN 'payerRowMissing'
               WHEN "payerAmount" IS NULL THEN 'payerRowMissingOther'
               WHEN abs(net) < participants THEN 'roundingResidue'
               WHEN "payerAmount" = amount THEN 'payerRowIsAmountPaid'
               WHEN net = amount THEN 'netIsAmount'
               WHEN net = -amount THEN 'netIsMinusAmount'
               ELSE 'other'
             END AS cause,
             ${Prisma.raw(month('"createdAt"'))} AS "createdMonth",
             "createdAt" < ${cutoff} AS "beforeCutoff",
             "splitType"::text AS "splitType", "groupId" IS NOT NULL AS "inGroup", currency,
             deleted, edited, recurring, amount, net, participants, "payerAmount",
             CASE
               WHEN abs(net) = 1 THEN '1'
               WHEN abs(net) < 10 THEN '2-9'
               WHEN abs(net) < 100 THEN '10-99'
               WHEN abs(net) < 10000 THEN '100-9999'
               ELSE '10000+'
             END AS "netBucket",
             CASE WHEN participants >= 10 THEN '10+' ELSE participants::text END AS "participantCount"
      FROM per WHERE 0 <> net
    )`,
  order: `"expenseId" COLLATE "C"`,
  facts: [
    'cause',
    'netBucket',
    'participantCount',
    'splitType',
    'inGroup',
    'deleted',
    'edited',
    'recurring',
    'beforeCutoff',
    'createdMonth',
    'currency',
  ],
  cents: 'abs(net)',
});

const unmirroredQuery = (group: boolean): KindQuery =>
  group
    ? {
        ctes: Prisma.sql`
          ${mirrorCtes},
          r AS MATERIALIZED (
            SELECT o."groupId", o.currency, o."userId", o."friendId",
                   b.amount AS stored, m.amount AS mirror, m."userId" IS NULL AS "mirrorMissing",
                   ${Prisma.raw(month('b."updatedAt"'))} AS "updatedMonth"
            FROM "groupOff" o
            JOIN "GroupBalance" b ON b."groupId" = o."groupId" AND b.currency = o.currency
                                 AND b."userId" = o."userId" AND b."firendId" = o."friendId"
            LEFT JOIN "GroupBalance" m ON m."groupId" = o."groupId" AND m.currency = o.currency
                                      AND m."userId" = o."friendId" AND m."firendId" = o."userId"
          )`,
        order: `"groupId", currency COLLATE "C", "userId", "friendId"`,
        facts: ['mirrorMissing', 'updatedMonth', 'currency'],
        cents: 'abs(stored + coalesce(mirror, 0))',
      }
    : {
        ctes: Prisma.sql`
          ${mirrorCtes},
          r AS MATERIALIZED (
            SELECT o.currency, o."userId", o."friendId",
                   b.amount AS stored, m.amount AS mirror, m."userId" IS NULL AS "mirrorMissing",
                   b."importedFromSplitwise" AS imported,
                   ${Prisma.raw(month('b."updatedAt"'))} AS "updatedMonth"
            FROM "balanceOff" o
            JOIN "Balance" b ON b.currency = o.currency
                            AND b."userId" = o."userId" AND b."friendId" = o."friendId"
            LEFT JOIN "Balance" m ON m.currency = o.currency
                                 AND m."userId" = o."friendId" AND m."friendId" = o."userId"
          )`,
        order: `currency COLLATE "C", "userId", "friendId"`,
        facts: ['mirrorMissing', 'imported', 'updatedMonth', 'currency'],
        cents: 'abs(stored + coalesce(mirror, 0))',
      };

const allocationOfDeletedGroupQuery = (edges: FlowEdges): KindQuery => ({
  ctes: Prisma.sql`
    ${mismatchCtes(edges)},
    r AS MATERIALIZED (
      SELECT a."settlementExpenseId" AS "expenseId", a."groupId", a.currency, a."userId",
             a."friendId", a.amount,
             ${Prisma.raw(month('a."createdAt"'))} AS "allocatedMonth",
             ${Prisma.raw(live('e'))} AS "paymentLive",
             EXISTS (
               SELECT 1 FROM "balanceMismatch" m
               WHERE m.currency = a.currency AND m."userId" = a."userId"
                 AND m."friendId" = a."friendId"
             ) AS "balanceMismatched"
      FROM "SettlementAllocation" a
      JOIN "Expense" e ON e.id = a."settlementExpenseId"
      WHERE NOT EXISTS (SELECT 1 FROM "Group" g WHERE g.id = a."groupId")
    )`,
  order: `"expenseId" COLLATE "C", "groupId", currency COLLATE "C", "userId", "friendId"`,
  facts: ['balanceMismatched', 'paymentLive', 'allocatedMonth', 'currency'],
  cents: 'abs(amount)',
});

const allocationOfDeletedPaymentQuery = (): KindQuery => ({
  ctes: Prisma.sql`
    r AS MATERIALIZED (
      SELECT e.id AS "expenseId",
             ${Prisma.raw(month('e."createdAt"'))} AS "createdMonth",
             ${Prisma.raw(month('e."deletedAt"'))} AS "deletedMonth",
             e."groupId" IS NOT NULL AS "inGroup",
             count(*) AS allocations,
             count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM "Group" g WHERE g.id = a."groupId"))
               AS "allocationsOfDeletedGroups"
      FROM "SettlementAllocation" a
      JOIN "Expense" e ON e.id = a."settlementExpenseId"
      WHERE NOT ${Prisma.raw(live('e'))}
      GROUP BY e.id
    )`,
  order: `"expenseId" COLLATE "C"`,
  facts: ['inGroup', 'createdMonth', 'deletedMonth'],
  cents: null,
});

const invalidMultiPayerQuery = (): KindQuery => ({
  ctes: Prisma.sql`
    ${invalidPayerCtes},
    r AS MATERIALIZED (
      SELECT i.id AS "expenseId", i.reason,
             ${Prisma.raw(month('e."createdAt"'))} AS "createdMonth",
             e."splitType"::text AS "splitType", e."groupId" IS NOT NULL AS "inGroup",
             NOT ${Prisma.raw(live('e'))} AS deleted, e.currency
      FROM invalid i
      JOIN "Expense" e ON e.id = i.id
    )`,
  order: `"expenseId" COLLATE "C", reason`,
  facts: ['reason', 'splitType', 'inGroup', 'deleted', 'createdMonth', 'currency'],
  cents: null,
});

const QUERIES: Record<DrilldownKind, (edges: FlowEdges) => KindQuery> = {
  balance: balanceQuery,
  groupBalance: groupBalanceQuery,
  unmirroredBalance: () => unmirroredQuery(false),
  unmirroredGroupBalance: () => unmirroredQuery(true),
  expenseNotAddingUpToZero: expenseNotZeroQuery,
  invalidMultiPayerExpense: invalidMultiPayerQuery,
  allocationOfDeletedPayment: allocationOfDeletedPaymentQuery,
  allocationOfDeletedGroup: allocationOfDeletedGroupQuery,
};

const IDENTIFIER = /^[a-zA-Z]+$/;

const quote = (name: string) => {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`Invalid fact ${name}`);
  }
  return `"${name}"`;
};

/** One GROUPING SETS pass over `r`: (fact, value, count, cents) for every fact. */
const breakdownSql = ({ facts, cents }: KindQuery) => {
  const ids = facts.map(quote);
  const factCase = ids.map((id, i) => `WHEN GROUPING(${id}) = 0 THEN '${facts[i]}'`).join(' ');
  const valueCase = ids.map((id) => `WHEN GROUPING(${id}) = 0 THEN ${id}::text`).join(' ');
  return Prisma.raw(`
    SELECT CASE ${factCase} END AS fact, CASE ${valueCase} END AS value, count(*) AS count,
           ${null === cents ? 'NULL' : `sum(${cents})`} AS cents
    FROM r
    GROUP BY GROUPING SETS (${ids.map((id) => `(${id})`).join(', ')})`);
};

const num = (value: bigint | number | string | null | undefined) => Number(value ?? 0);

const toBreakdown = (
  facts: readonly string[],
  rows: { fact: string; value: string | null; count: number; cents: number | string | null }[],
) => {
  const result: Record<string, BreakdownEntry[]> = Object.fromEntries(facts.map((f) => [f, []]));
  rows.forEach((row) => {
    result[row.fact]?.push({
      value: row.value,
      count: num(row.count),
      cents: null === row.cents ? null : num(row.cents),
    });
  });
  Object.entries(result).forEach(([fact, entries]) => {
    entries.sort((a, b) =>
      fact.endsWith('Month')
        ? (a.value ?? '').localeCompare(b.value ?? '')
        : b.count - a.count || (a.value ?? '').localeCompare(b.value ?? ''),
    );
    result[fact] = entries.slice(0, MAX_VALUES_PER_FACT);
  });
  return result;
};

const checkPage = (limit: number, offset: number) => {
  if (!Number.isInteger(limit) || 0 > limit || DRILLDOWN_MAX_LIMIT < limit) {
    throw new Error(`Invalid limit ${limit}`);
  }
  if (!Number.isInteger(offset) || 0 > offset) {
    throw new Error(`Invalid offset ${offset}`);
  }
};

export type DrilldownOptions = {
  kind: DrilldownKind;
  limit?: number;
  offset?: number;
  /** False skips the counts per fact value, for later pages. */
  breakdown?: boolean;
  statementTimeoutMs?: number;
  workMem?: string;
  maxWaitMs?: number;
  transactionTimeoutMs?: number;
};

export const drilldownReconcile = async (
  db: PrismaClient,
  {
    kind,
    limit = 200,
    offset = 0,
    breakdown = true,
    statementTimeoutMs = 30_000,
    workMem,
    maxWaitMs = 10_000,
    transactionTimeoutMs = 5 * 60_000,
  }: DrilldownOptions,
): Promise<Drilldown> => {
  checkPage(limit, offset);
  const make = QUERIES[kind];
  if (!make) {
    throw new Error(`Unknown kind ${kind}`);
  }
  return db.$transaction(
    async (tx) => {
      const snapshotAt = await readOnlySnapshot(tx, statementTimeoutMs, workMem);
      const query = make(await loadExpenseEdges(tx));

      const [column] = await tx.$queryRaw<{ present: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'ExpenseParticipant'
            AND column_name = 'paid'
        ) AS present`;
      const payerChecks = true === column?.present;

      const [groups] = await tx.$queryRaw<{ groups: bigint; maxGroupId: number | null }[]>`
        SELECT count(*) AS groups, max(id) AS "maxGroupId" FROM "Group"`;
      const context = {
        groups: num(groups?.groups),
        maxGroupId: num(groups?.maxGroupId),
        legacyCutoff: LEGACY_CUTOFF,
        payerChecks,
      };

      // Multi-payer checks read a column that does not exist before the migration
      if ('invalidMultiPayerExpense' === kind && !payerChecks) {
        return {
          snapshotAt: snapshotAt.toISOString(),
          kind,
          total: 0,
          offset,
          limit,
          rows: [],
          breakdown: breakdown ? toBreakdown(query.facts, []) : null,
          context,
        };
      }

      const [result] = await tx.$queryRaw<
        {
          total: bigint;
          rows: Record<string, Cell>[] | null;
          breakdown:
            | { fact: string; value: string | null; count: number; cents: number | null }[]
            | null;
        }[]
      >(Prisma.sql`
        WITH ${query.ctes},
        page AS (
          SELECT * FROM r ORDER BY ${Prisma.raw(query.order)}
          LIMIT ${Prisma.raw(String(limit))} OFFSET ${Prisma.raw(String(offset))}
        ),
        facts AS (${breakdown ? breakdownSql(query) : Prisma.sql`SELECT 1 WHERE false`})
        SELECT (SELECT count(*) FROM r) AS total,
               (SELECT json_agg(page) FROM page) AS rows,
               (SELECT json_agg(facts) FROM facts) AS breakdown`);

      return {
        snapshotAt: snapshotAt.toISOString(),
        kind,
        total: num(result?.total),
        offset,
        limit,
        rows: result?.rows ?? [],
        breakdown: breakdown ? toBreakdown(query.facts, result?.breakdown ?? []) : null,
        context,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: maxWaitMs,
      timeout: transactionTimeoutMs,
    },
  );
};
