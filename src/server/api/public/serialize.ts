import { type Prisma, SplitType } from '@prisma/client';
import { z } from 'zod/v4';

import { expenseFlows } from '~/utils/expenseFlows';

import { type Money, moneySchema, toMoney } from './money';
import { API_SPLIT_TYPE_OF } from './split';

/** How the API shows a person: their id and name (or email when they have no name). */
export const personSchema = z.object({
  id: z
    .number()
    .int()
    .meta({ examples: [7] }),
  name: z
    .string()
    .nullable()
    .describe('Display name, or null for a deleted account')
    .meta({ examples: ['Ana'] }),
});

export const toPerson = (user: { id: number; name: string | null; email?: string | null }) => ({
  id: user.id,
  name: user.name ?? user.email ?? null,
});

const userSelect = { id: true, name: true, email: true } as const;

export const expenseInclude = {
  expenseParticipants: { include: { user: { select: userSelect } }, orderBy: { userId: 'asc' } },
  paidByUser: { select: userSelect },
  addedByUser: { select: userSelect },
  updatedByUser: { select: userSelect },
  deletedByUser: { select: userSelect },
  group: { select: { id: true, name: true, archivedAt: true } },
} satisfies Prisma.ExpenseInclude;

export type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

const positionSchema = z.object({
  paid: moneySchema.describe('What they paid'),
  owed: moneySchema.describe('Their share of the expense'),
  net: moneySchema.describe('paid minus owed: positive means others owe them'),
});

export const expenseSchema = z.object({
  id: z.string().meta({ examples: ['cm4x2k9p80001abcd1234efgh'] }),
  name: z.string().meta({ examples: ['Dinner'] }),
  category: z.string().meta({ examples: ['diningOut'] }),
  date: z
    .string()
    .describe('When it happened (ISO 8601)')
    .meta({ examples: ['2026-12-01T19:30:00.000Z'] }),
  amount: moneySchema,
  split_type: z
    .string()
    .describe('equal, exact, percent, shares, adjustment (made in the app) or settlement')
    .meta({ examples: ['equal'] }),
  is_settlement: z
    .boolean()
    .describe('A recorded settle-up payment, not a shared expense')
    .meta({ examples: [false] }),
  group: z
    .object({
      id: z
        .number()
        .int()
        .meta({ examples: [42] }),
      name: z.string().meta({ examples: ['Lisbon trip'] }),
      archived: z.boolean().meta({ examples: [false] }),
    })
    .nullable(),
  paid_by: personSchema.describe('Who paid (the one who paid the most when several did)'),
  participants: z.array(positionSchema.extend({ person: personSchema })),
  debts: z
    .array(
      z.object({
        from: personSchema.describe('Who owes'),
        to: personSchema.describe('Who is owed'),
        amount: moneySchema,
      }),
    )
    .describe(
      'Who owes whom because of this expense, exactly as balances count it. With several payers, people who owe pay the people owed directly, in proportion to what each is owed.',
    ),
  you: positionSchema
    .nullable()
    .describe(
      'Your own share, or null when you are not part of it (e.g. a group expense between others)',
    ),
  added_by: personSchema,
  added_via: z
    .enum(['app', 'api', 'oauth'])
    .describe(
      'app: in SplitPro; api: with an API key; oauth: by a connected app (named in added_via_name)',
    ),
  added_via_name: z.string().nullable(),
  created_at: z.string().meta({ examples: ['2026-12-01T19:31:12.000Z'] }),
  updated_at: z.string().meta({ examples: ['2026-12-01T19:31:12.000Z'] }),
  deleted: z.boolean().meta({ examples: [false] }),
});

export type ApiExpense = z.infer<typeof expenseSchema>;

const positionOf = (expense: ExpenseRow, row: ExpenseRow['expenseParticipants'][number]) => {
  // Several payers store what each paid; otherwise `paidBy` paid it all.
  const paid = row.paid ?? (row.userId === expense.paidBy ? expense.amount : 0);
  return { paid, owed: paid - row.amount, net: row.amount };
};

const money = (minor: number, currency: string): Money => toMoney(minor, currency);

export const serializeExpense = (expense: ExpenseRow, callerId: number): ApiExpense => {
  const participants = expense.expenseParticipants.map((row) => {
    const position = positionOf(expense, row);
    return {
      person: toPerson(row.user),
      paid: money(position.paid, expense.currency),
      owed: money(position.owed, expense.currency),
      net: money(position.net, expense.currency),
    };
  });
  const people = new Map(expense.expenseParticipants.map((row) => [row.userId, row.user]));
  const person = (userId: number) => toPerson(people.get(userId) ?? { id: userId, name: null });
  const mine = expense.expenseParticipants.find((row) => row.userId === callerId);
  const you = mine ? positionOf(expense, mine) : null;

  return {
    id: expense.id,
    name: expense.name,
    category: expense.category,
    date: expense.expenseDate.toISOString(),
    amount: money(expense.amount, expense.currency),
    split_type: API_SPLIT_TYPE_OF[expense.splitType],
    is_settlement: SplitType.SETTLEMENT === expense.splitType,
    group: expense.group
      ? {
          id: expense.group.id,
          name: expense.group.name,
          archived: null !== expense.group.archivedAt,
        }
      : null,
    paid_by: toPerson(expense.paidByUser),
    participants,
    // Balances don't count a scheduled expense until its date
    debts: (expense.scheduled ? [] : expenseFlows(expense))
      .filter((flow) => 0 < flow.amount)
      .map((flow) => ({
        from: person(flow.from),
        to: person(flow.to),
        amount: money(flow.amount, expense.currency),
      })),
    you: you
      ? {
          paid: money(you.paid, expense.currency),
          owed: money(you.owed, expense.currency),
          net: money(you.net, expense.currency),
        }
      : null,
    added_by: toPerson(expense.addedByUser),
    added_via: 'api' === expense.source ? 'api' : 'oauth' === expense.source ? 'oauth' : 'app',
    added_via_name: expense.sourceName,
    created_at: expense.createdAt.toISOString(),
    updated_at: expense.updatedAt.toISOString(),
    deleted: null !== expense.deletedAt,
  };
};

/** Loads an expense for the API through `client` (a transaction while it is being written). */
export const loadExpense = (client: Prisma.TransactionClient, expenseId: string) =>
  client.expense.findUnique({ where: { id: expenseId }, include: expenseInclude });
