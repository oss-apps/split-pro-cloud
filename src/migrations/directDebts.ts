import { type PrismaClient } from '@prisma/client';

import { type BalanceRow, getBalanceRows } from '~/utils/expenseFlows';

type Db = Pick<PrismaClient, '$transaction' | '$queryRaw'>;

/** The expenses already moved, so a run that stopped half way never moves one twice. */
export const DIRECT_DEBTS_DONE_KEY = 'direct_debts_converted';

/**
 * Expenses paid by several people used to write their balances through the largest payer
 * (`paidBy`): everyone else's net against them. Balances now follow ~/utils/expenseFlows: people
 * who owe pay the people owed directly. This moves each live multi-payer expense's balances from
 * the old rows to the new ones (Balance, and GroupBalance in a group), one expense per
 * transaction, with the expense row locked. Nothing else is touched: single-payer expenses, deleted
 * expenses (their balances are already reverted) and expenses in archived groups (read-only, and
 * settled when archived) are left as they are. Each expense is logged by id with what moved.
 */
export const moveMultiPayerBalances = async (db: Db) => {
  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT "expenseId" AS id FROM "ExpenseParticipant" WHERE paid IS NOT NULL
    ORDER BY 1`;

  const results: string[] = [];
  for (const { id } of ids) {
    results.push(await db.$transaction((tx) => moveExpense(tx, id)));
  }
  const count = (outcome: string) => results.filter((result) => outcome === result).length;
  return {
    expenses: ids.length,
    moved: count('moved'),
    unchanged: count('unchanged'),
    alreadyMoved: count('already moved'),
    deleted: count('deleted'),
    archived: count('archived group'),
  };
};

type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

const moveExpense = async (tx: Tx, expenseId: string) => {
  const [expense] = await tx.$queryRaw<
    { paidBy: number; groupId: number | null; currency: string; live: boolean }[]
  >`
    SELECT "paidBy", "groupId", currency, ("deletedAt" IS NULL AND "deletedBy" IS NULL) AS live
    FROM "Expense" WHERE id = ${expenseId} FOR UPDATE`;
  if (!expense) {
    return 'deleted';
  }

  await tx.$executeRaw`
    INSERT INTO "AppMetadata" (key, value, "updatedAt") VALUES (${DIRECT_DEBTS_DONE_KEY}, '[]', now())
    ON CONFLICT (key) DO NOTHING`;
  const [marker] = await tx.$queryRaw<{ value: string }[]>`
    SELECT value FROM "AppMetadata" WHERE key = ${DIRECT_DEBTS_DONE_KEY} FOR UPDATE`;
  const done = JSON.parse(marker?.value ?? '[]') as string[];

  const outcome = await (async () => {
    if (done.includes(expenseId)) {
      return 'already moved';
    }
    if (!expense.live) {
      return 'deleted';
    }
    if (null !== expense.groupId) {
      const [group] = await tx.$queryRaw<{ archived: boolean }[]>`
        SELECT "archivedAt" IS NOT NULL AS archived FROM "Group"
        WHERE id = ${expense.groupId} FOR SHARE`;
      if (group?.archived) {
        return 'archived group';
      }
    }

    const participants = await tx.$queryRaw<
      { userId: number; amount: number; paid: number | null }[]
    >`
      SELECT "userId", amount, paid FROM "ExpenseParticipant"
      WHERE "expenseId" = ${expenseId} ORDER BY "userId"`;
    const rows = netRows([
      ...getBalanceRows({ paidBy: expense.paidBy, expenseParticipants: participants }, 1),
      // The old rows: every participant's net against `paidBy`, as for one payer
      ...getBalanceRows(
        {
          paidBy: expense.paidBy,
          expenseParticipants: participants.map(({ userId, amount }) => ({ userId, amount })),
        },
        -1,
      ),
    ]);

    for (const row of rows) {
      await tx.balance.upsert({
        where: {
          userId_currency_friendId: {
            userId: row.userId,
            currency: expense.currency,
            friendId: row.friendId,
          },
        },
        create: { ...row, currency: expense.currency },
        update: { amount: { increment: row.amount } },
      });
      if (null !== expense.groupId) {
        await tx.groupBalance.upsert({
          where: {
            groupId_currency_firendId_userId: {
              groupId: expense.groupId,
              currency: expense.currency,
              userId: row.userId,
              firendId: row.friendId,
            },
          },
          create: {
            groupId: expense.groupId,
            currency: expense.currency,
            userId: row.userId,
            firendId: row.friendId,
            amount: row.amount,
          },
          update: { amount: { increment: row.amount } },
        });
      }
    }
    const moved = rows.length ? 'moved' : 'unchanged';
    console.log('Direct debts: multi-payer expense', moved, {
      expenseId,
      groupId: expense.groupId,
      currency: expense.currency,
      changes: rows,
    });
    return moved;
  })();

  if ('moved' === outcome || 'unchanged' === outcome) {
    await tx.$executeRaw`
      UPDATE "AppMetadata" SET value = ${JSON.stringify([...done, expenseId])}, "updatedAt" = now()
      WHERE key = ${DIRECT_DEBTS_DONE_KEY}`;
  } else {
    console.log('Direct debts: left a multi-payer expense as it is', { expenseId, outcome });
  }
  return outcome;
};

/** Adds up rows for the same pair and drops the ones that come to nothing. */
const netRows = (rows: BalanceRow[]) =>
  [
    ...rows
      .reduce((sums, row) => {
        const key = `${row.userId}:${row.friendId}`;
        const sum = sums.get(key) ?? { userId: row.userId, friendId: row.friendId, amount: 0 };
        sum.amount += row.amount;
        return sums.set(key, sum);
      }, new Map<string, BalanceRow>())
      .values(),
  ]
    .filter((row) => 0 !== row.amount)
    .sort((a, b) => a.userId - b.userId || a.friendId - b.friendId);
