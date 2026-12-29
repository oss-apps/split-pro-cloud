import { Prisma } from '@prisma/client';
import { z } from 'zod';

import { db } from '~/server/db';
import { pgTimeZone } from '~/server/pgTimeZone';
import { isValidTimeZone } from '~/utils/recurrence';

export const spendingInput = z.object({ timeZone: z.string().max(100).refine(isValidTimeZone) });

type Row = { month: string; currency: string; category: string; amount: bigint };
type CurrencyTotal = {
  currency: string;
  total: bigint;
  categories: { category: string; amount: bigint }[];
};

/** Group callers must have passed groupProcedure. Personal spending includes non-group expenses. */
export const getSpending = async (
  timeZone: string,
  scope: { groupId: number } | { userId: number },
) => {
  // Participant.amount is the net credit (paid minus share), even for the payer.
  // Single-payer expenses leave paid null. Never join participants for group totals.
  const amount =
    'groupId' in scope
      ? Prisma.sql`e.amount`
      : Prisma.sql`
    COALESCE(p.paid, CASE WHEN e."paidBy" = p."userId" THEN e.amount ELSE 0 END)::bigint - p.amount`;
  const source =
    'groupId' in scope
      ? Prisma.sql`FROM "Expense" e WHERE e."groupId" = ${scope.groupId}`
      : Prisma.sql`FROM "Expense" e JOIN "ExpenseParticipant" p ON p."expenseId" = e.id
                 WHERE p."userId" = ${scope.userId}`;
  const zone = await pgTimeZone(timeZone);
  const rows = await db.$queryRaw<Row[]>`
    SELECT to_char(e."expenseDate" AT TIME ZONE 'UTC' AT TIME ZONE ${zone}, 'YYYY-MM') AS month,
           e.currency, e.category, SUM(${amount})::bigint AS amount
    ${source}
      AND e."deletedAt" IS NULL AND NOT e."scheduled"
      AND e."splitType"::text NOT IN ('SETTLEMENT', 'CURRENCY_CONVERSION')
    GROUP BY 1, 2, 3
    HAVING SUM(${amount}) <> 0
    ORDER BY 1 DESC, 2, 4 DESC, 3`;

  const months = new Map<string, Map<string, CurrencyTotal>>();
  const totals = new Map<string, bigint>();
  for (const { month, currency, category, amount } of rows) {
    const currencies = months.get(month) ?? new Map<string, CurrencyTotal>();
    const entry = currencies.get(currency) ?? { currency, total: 0n, categories: [] };
    entry.categories.push({ category, amount });
    entry.total += amount;
    currencies.set(currency, entry);
    months.set(month, currencies);
    totals.set(currency, (totals.get(currency) ?? 0n) + amount);
  }
  return {
    totals: Array.from(totals, ([currency, amount]) => ({ currency, amount })),
    months: Array.from(months, ([month, currencies]) => ({
      month,
      currencies: [...currencies.values()],
    })),
  };
};
