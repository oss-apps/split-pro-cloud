import { type Prisma, type PrismaClient } from '@prisma/client';

import { getNetWithFriend } from '~/utils/expenseLabels';
import { isMultiPayer } from '~/utils/multiPayer';

import { type PayerRow } from '~/utils/payerText';

type ExpensePayerRow = PayerRow;

/**
 * Adds `payers` to each expense: every participant row (what each paid and nets), when several
 * people paid it, else null. Lists that only load some participant rows (e.g. the two people on a
 * friend's page) use it to name everyone who paid and to work out who owes whom
 * (~/utils/expenseFlows). One query for the whole list; the expenses are returned in their order.
 * Expenses that come with participant rows are only looked up when those say several people paid.
 */
export const withPayers = async <
  T extends { id: string; expenseParticipants?: { paid: number | null }[] },
>(
  db: Pick<PrismaClient, 'expenseParticipant'>,
  expenses: T[],
): Promise<Array<T & { payers: ExpensePayerRow[] | null }>> => {
  const ids = expenses
    .filter(({ expenseParticipants }) => !expenseParticipants || isMultiPayer(expenseParticipants))
    .map((expense) => expense.id);
  const rows = ids.length
    ? await db.expenseParticipant.findMany({
        where: { expenseId: { in: ids }, paid: { not: null } },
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
 *
 * The second kind is looked up first, by id, so that every branch of the OR has an index (paidBy
 * or id). One branch without an index makes Postgres read every expense in the app. `paid` is set
 * on every row of an expense several people paid (~/utils/multiPayer), so the user's row is enough.
 */
export const betweenTwoWhere = async (
  db: Pick<PrismaClient, 'expense'>,
  userId: number,
  friendId: number,
): Promise<Prisma.ExpenseWhereInput> => {
  const severalPaid = await db.expense.findMany({
    where: {
      AND: [
        { expenseParticipants: { some: { userId, paid: { not: null } } } },
        { expenseParticipants: { some: { userId: friendId } } },
      ],
    },
    select: { id: true },
  });

  return {
    OR: [
      { paidBy: userId, expenseParticipants: { some: { userId: friendId } } },
      { paidBy: friendId, expenseParticipants: { some: { userId } } },
      { id: { in: severalPaid.map((expense) => expense.id) } },
    ],
  };
};

/**
 * Keeps one-payer expenses (as the friend page always has) and the several-payer ones that move
 * money between the two (~/utils/expenseFlows).
 */
export const movesMoneyBetween =
  (userId: number, friendId: number) =>
  <T extends Parameters<typeof getNetWithFriend>[0]>(expense: T) =>
    !expense.payers?.length || 0 !== getNetWithFriend(expense, userId, friendId);
