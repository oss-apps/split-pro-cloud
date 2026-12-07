import { type PrismaClient } from '@prisma/client';

import { type PayerRow } from '~/utils/payerText';

type ExpensePayerRow = PayerRow;

/**
 * Adds `payers` to each expense: who paid what, when several people paid it, else null. Lists
 * that only load some participant rows (e.g. the two people on a friend's page) use it to name
 * everyone who paid. One query for the whole list; the expenses are returned in their order.
 */
export const withPayers = async <T extends { id: string }>(
  db: Pick<PrismaClient, 'expenseParticipant'>,
  expenses: T[],
): Promise<Array<T & { payers: ExpensePayerRow[] | null }>> => {
  const rows = expenses.length
    ? await db.expenseParticipant.findMany({
        where: { expenseId: { in: expenses.map((expense) => expense.id) }, paid: { not: null } },
        select: {
          expenseId: true,
          userId: true,
          paid: true,
          user: { select: { name: true, email: true } },
        },
      })
    : [];

  const byExpense = rows.reduce((map, { expenseId, ...row }) => {
    map.set(expenseId, [...(map.get(expenseId) ?? []), row]);
    return map;
  }, new Map<string, ExpensePayerRow[]>());

  return expenses.map((expense) => ({ ...expense, payers: byExpense.get(expense.id) ?? null }));
};
