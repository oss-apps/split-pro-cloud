import { type PrismaClient } from '@prisma/client';

import { type BalanceRow, getBalanceRows } from '~/utils/expenseFlows';

type Db = Pick<PrismaClient, '$transaction' | '$queryRaw'>;

/**
 * The expenses whose balances already follow the new rule: moved by this migration, or written by
 * the new code before it ran (splitService records those). Only the others are moved, so no
 * expense is ever moved twice or moved when it was never written the old way.
 */
export const DIRECT_DEBTS_DONE_KEY = 'direct_debts_converted';

type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

/** Locks the done list until the transaction ends, and reads it. */
export const lockDoneList = async (tx: Tx) => {
  await tx.$executeRaw`
    INSERT INTO "AppMetadata" (key, value, "updatedAt") VALUES (${DIRECT_DEBTS_DONE_KEY}, '[]', now())
    ON CONFLICT (key) DO NOTHING`;
  const [marker] = await tx.$queryRaw<{ value: string }[]>`
    SELECT value FROM "AppMetadata" WHERE key = ${DIRECT_DEBTS_DONE_KEY} FOR UPDATE`;
  return JSON.parse(marker?.value ?? '[]') as string[];
};

/** Adds an expense to the locked done list. */
export const addToDoneList = async (tx: Tx, done: string[], expenseId: string) => {
  if (done.includes(expenseId)) {
    return;
  }
  await tx.$executeRaw`
    UPDATE "AppMetadata" SET value = ${JSON.stringify([...done, expenseId])}, "updatedAt" = now()
    WHERE key = ${DIRECT_DEBTS_DONE_KEY}`;
};

/**
 * Expenses paid by several people used to write their balances through the largest payer
 * (`paidBy`): everyone else's net against them. Balances now follow ~/utils/expenseFlows: people
 * who owe pay the people owed directly. This moves each live multi-payer expense's balances from
 * the old rows to the new ones (Balance, and GroupBalance in a group), one expense per
 * transaction, with the expense row locked. Nothing else is touched: single-payer expenses and
 * deleted expenses (their balances are already reverted) are left as they are. Expenses in archived
 * groups move too, so every expense follows one rule (unarchiving and deleting one later must
 * revert what it wrote). Each expense is logged by id with what moved.
 *
 * Until it is done, edits and deletes of multi-payer expenses are refused
 * (`assertDirectDebtsReady` in splitService), so none is reverted by the other rule. Each expense
 * is decided in its own transaction with its row and the done list locked. An expense whose rows
 * don't add up to zero has no flows: it is logged and left as it is, so the migration still
 * finishes (and lifts that barrier).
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
    notMultiPayer: count('not multi-payer'),
    unbalanced: count('rows do not add up'),
  };
};

const moveExpense = async (tx: Tx, expenseId: string) => {
  const [expense] = await tx.$queryRaw<
    { paidBy: number; groupId: number | null; currency: string; live: boolean }[]
  >`
    SELECT "paidBy", "groupId", currency, ("deletedAt" IS NULL AND "deletedBy" IS NULL) AS live
    FROM "Expense" WHERE id = ${expenseId} FOR UPDATE`;
  if (!expense) {
    return 'deleted';
  }

  const done = await lockDoneList(tx);

  const outcome = await (async () => {
    if (done.includes(expenseId)) {
      return 'already moved';
    }
    if (!expense.live) {
      return 'deleted';
    }
    const participants = await tx.$queryRaw<
      { userId: number; amount: number; paid: number | null }[]
    >`
      SELECT "userId", amount, paid FROM "ExpenseParticipant"
      WHERE "expenseId" = ${expenseId} ORDER BY "userId"`;
    if (!participants.some((p) => null !== p.paid)) {
      return 'not multi-payer';
    }
    if (0 !== participants.reduce((sum, p) => sum + p.amount, 0)) {
      return 'rows do not add up';
    }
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
    await addToDoneList(tx, done, expenseId);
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
