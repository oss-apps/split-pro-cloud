import { type Prisma, type PrismaClient } from '@prisma/client';

import { getNetWithFriend } from '~/utils/expenseLabels';

import { type PayerRow } from '~/utils/payerText';

type ExpensePayerRow = PayerRow;

/**
 * Adds `payers` to each expense: every participant row (what each paid and nets), when several
 * people paid it, else null. Lists that only load some participant rows (e.g. the two people on a
 * friend's page) use it to name everyone who paid and to work out who owes whom
 * (~/utils/expenseFlows). One query for the whole list; the expenses are returned in their order.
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
          amount: true,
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

/**
 * Expenses that can move money between two people: one of them paid it all and the other is in
 * it, or several people paid and both are in it. Filter the second kind with `movesMoneyBetween`
 * once `payers` are loaded.
 */
export const betweenTwoWhere = (userId: number, friendId: number): Prisma.ExpenseWhereInput => ({
  OR: [
    { paidBy: userId, expenseParticipants: { some: { userId: friendId } } },
    { paidBy: friendId, expenseParticipants: { some: { userId } } },
    {
      AND: [
        // Multi-payer expenses set paid on every participant (including zero).
        // Check the caller's indexed rows instead of scanning all payers for each match.
        { expenseParticipants: { some: { userId, paid: { not: null } } } },
        { expenseParticipants: { some: { userId: friendId } } },
      ],
    },
  ],
});

/**
 * Keeps one-payer expenses (as the friend page always has) and the several-payer ones that move
 * money between the two (~/utils/expenseFlows).
 */
export const movesMoneyBetween =
  (userId: number, friendId: number) =>
  <T extends Parameters<typeof getNetWithFriend>[0]>(expense: T) =>
    !expense.payers?.length || 0 !== getNetWithFriend(expense, userId, friendId);
