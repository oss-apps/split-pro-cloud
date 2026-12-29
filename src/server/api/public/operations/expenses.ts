import { type Prisma, SplitType } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { z } from 'zod/v4';

import { getCategoryLabelKey } from '~/lib/categories';
import { suggestCategory } from '~/server/categorySuggestion';
import {
  assertCanSaveGroupExpense,
  assertCanSavePersonalExpense,
} from '~/server/api/services/accessControl';
import {
  addUserExpense,
  createGroupExpense,
  deleteExpense,
  editExpense,
  updateExpenseDetails,
} from '~/server/api/services/splitService';
import { betweenTwoWhere } from '~/server/api/services/expensePayers';
import { db } from '~/server/db';
import { getPairAmount } from '~/utils/expenseFlows';
import { getStoredPayers, isMultiPayer } from '~/utils/multiPayer';
import { toFixedNumber } from '~/utils/numbers';

import { ApiError } from '../errors';
import {
  currencySchema,
  decimalStringSchema,
  isKnownCurrency,
  moneySchema,
  parseAmount,
  toMoney,
} from '../money';
import { type OperationContext, defineOperation } from '../operation';
import { type Principal, getExpenseSource } from '../principal';
import {
  type ApiExpense,
  expenseInclude,
  expenseSchema,
  loadExpense,
  personSchema,
  serializeExpense,
  toPerson,
} from '../serialize';
import { type ComputedExpense, computeExpense, payersSchema, splitSchema } from '../split';
import {
  requireEditableExpense,
  requireGroupMembership,
  requireKnownPerson,
  requireVisibleExpense,
} from './access';
import { receiptKeySchema, receiptSchema, signReceipt, toFileKey } from './receipts';

const positiveId = z.number().int().positive();
const expenseIdSchema = z.string().min(1).max(64).describe('An expense id from list_expenses');

const MAX_FUTURE_MS = 36 * 60 * 60_000;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}(T[0-9:.]+(Z|[+-]\d{2}:\d{2}))?$/, {
  error: 'Use YYYY-MM-DD (e.g. "2026-12-10") or an ISO 8601 date-time with a time zone',
});

/** A day (`2026-12-10`, kept at noon UTC like the app keeps it at local noon) or a moment. */
const parseDate = (value: string, field: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00.000Z`)
    : new Date(value);
  const fail = (message: string) =>
    new ApiError('invalid_input', `${field}: ${message}`, {
      details: { issues: [{ field, message }] },
    });
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 1970) {
    throw fail(`"${value}" is not a valid date`);
  }
  if (date.getTime() > Date.now() + MAX_FUTURE_MS) {
    throw fail('Expenses cannot be dated in the future');
  }
  return date;
};

const categorySchema = z
  .string()
  .refine((value) => null !== getCategoryLabelKey(value), {
    error:
      'Unknown category. Use one of: general, entertainment, games, movies, music, sports, food, diningOut, groceries, liquor, home, electronics, furniture, supplies, maintenance, mortgage, pets, rent, services, life, childcare, clothing, education, gifts, medical, taxes, travel, bus, train, car, fuel, parking, plane, taxi, utilities, cleaning, electricity, gas, internet, trash, phone, water',
  })
  .describe(
    'A SplitPro category key, e.g. "diningOut", "groceries", "rent". If omitted on create, inferred from the description when enabled, otherwise "general".',
  );

const expenseFields = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe('What it was for, e.g. "Dinner at Luigi\'s"')
    .meta({ examples: ['Dinner'] }),
  amount: decimalStringSchema.describe(
    'The total as a decimal string, e.g. "60.00". At most 2 decimals, in every currency. Must be more than 0.',
  ),
  currency: currencySchema
    .optional()
    .describe("ISO 4217 code. Default: the group's currency, else your default currency"),
  date: dateSchema.optional().describe('When it happened: YYYY-MM-DD or ISO 8601. Default: now'),
  category: categorySchema.optional(),
  paid_by: positiveId
    .optional()
    .describe('Who paid it all (a user id). Default: you. Leave out when sending payers.'),
  payers: payersSchema.optional(),
  split: splitSchema,
  receipt_key: receiptKeySchema
    .optional()
    .describe(
      'Attaches a receipt photo: the receipt_key from create_receipt_upload, once the file is uploaded',
    ),
};

const newExpenseInput = z
  .object({
    ...expenseFields,
    group_id: positiveId
      .optional()
      .describe(
        'Add it to this group (from list_groups). Leave out for an expense between friends outside any group.',
      ),
  })
  .strict();

type NewExpenseInput = z.infer<typeof newExpenseInput>;

const breakdownSchema = z
  .array(
    z.object({
      person: personSchema,
      paid: moneySchema,
      owed: moneySchema.describe('Their share'),
      net: moneySchema.describe('paid minus owed: positive = others owe them'),
    }),
  )
  .describe('Every person in the expense, with exact amounts that add up');

const forbiddenHint = (error: unknown) => {
  if (error instanceof TRPCError && 'FORBIDDEN' === error.code) {
    throw new ApiError(
      'forbidden',
      /group members/i.test(error.message)
        ? `${error.message}. Everyone in a group expense must be a member of the group (list_groups shows the members).`
        : `${error.message} find_people gives the ids of people you know.`,
    );
  }
  throw error;
};

/** The same checks the app's routers make before saving, with errors an agent can act on. */
const checkWhoIsIn = async (
  userId: number,
  groupId: number | null,
  computed: Pick<ComputedExpense, 'paidBy' | 'participants'>,
  expenseId?: string,
) => {
  const input = { paidBy: computed.paidBy, participants: computed.participants, expenseId };
  try {
    if (null === groupId) {
      await assertCanSavePersonalExpense(userId, input);
    } else {
      await assertCanSaveGroupExpense(userId, groupId, input);
    }
  } catch (error) {
    forbiddenHint(error);
  }

  // Someone who deleted their account can't be added to anything new.
  const ids = computed.participants.map((p) => p.userId);
  const deleted = await db.user.findMany({
    where: { id: { in: ids }, deletedAt: { not: null } },
    select: { id: true },
  });
  if (deleted.length && !expenseId) {
    throw new ApiError(
      'forbidden',
      `User ${deleted.map((user) => user.id).join(', ')} deleted their account and can't be added to new expenses.`,
    );
  }
};

const loadPeople = async (ids: number[]) => {
  const users = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true },
  });
  return new Map(users.map((user) => [user.id, toPerson(user)]));
};

const toBreakdown = async (computed: ComputedExpense, currency: string) => {
  const people = await loadPeople(computed.rows.map((row) => row.userId));
  // Ordered by person, like a saved expense's participants
  return [...computed.rows]
    .sort((a, b) => a.userId - b.userId)
    .map((row) => ({
      person: people.get(row.userId) ?? { id: row.userId, name: null },
      paid: toMoney(row.paid, currency),
      owed: toMoney(row.owed, currency),
      net: toMoney(row.net, currency),
    }));
};

/** Everything a new expense needs, checked exactly as saving it would. */
const prepareNewExpense = async (principal: Principal, input: NewExpenseInput) => {
  const userId = principal.user.id;
  const group = input.group_id ? await requireGroupMembership(userId, input.group_id) : null;
  if (group?.archivedAt) {
    throw new ApiError(
      'group_archived',
      `The group "${group.name}" is archived and read-only. Unarchive it in SplitPro to add expenses.`,
    );
  }
  const currency = input.currency ?? group?.defaultCurrency ?? principal.user.currency;
  if (!isKnownCurrency(currency)) {
    throw new ApiError(
      'invalid_input',
      'currency: Send a supported ISO 4217 currency code, e.g. "USD"',
      {
        details: {
          issues: [
            { field: 'currency', message: 'Required: your default currency is not supported' },
          ],
        },
      },
    );
  }
  const computed = computeExpense({
    amount: input.amount,
    currency,
    paidBy: input.paid_by,
    payers: input.payers,
    split: input.split,
    callerId: userId,
    defaultParticipants: group?.groupUsers
      .filter((member) => !member.user.deletedAt)
      .map((member) => member.userId),
  });
  await checkWhoIsIn(userId, group?.id ?? null, computed);
  return {
    group,
    currency,
    computed,
    name: input.name,
    fileKey: toFileKey(userId, input.receipt_key),
    date: input.date ? parseDate(input.date, 'date') : new Date(),
  };
};

/** Saves through the app's services; the result is recorded in the same transaction. */
const runWrite = async (
  ctx: OperationContext,
  write: (
    inTransaction: (tx: Prisma.TransactionClient, expenseId: string) => Promise<void>,
  ) => Promise<unknown>,
  toOutput: (expense: ApiExpense) => unknown,
) => {
  let output: unknown;
  await write(async (tx, expenseId) => {
    const row = await loadExpense(tx, expenseId);
    output = toOutput(serializeExpense(row!, ctx.principal.user.id));
    await ctx.recordResult(tx, output);
  });
  return output;
};

const multiPayerOptions = (computed: ComputedExpense) => ({
  payers: computed.payers,
  // API clients understand several payers; whether they may create them is checked above.
  supportsMultiPayer: true,
});

const settlementNote = 'It only records the payment in SplitPro: no money is moved or sent.';

export const listExpenses = defineOperation({
  name: 'list_expenses',
  title: 'List expenses',
  description:
    'Lists expenses and settle-ups you can see, newest first: in one group (group_id), with one person (friend_id), or all of yours. Filter by name (search) and date range. Returns at most `limit` items and a next_cursor to get the next page.',
  scope: 'read',
  destructive: false,
  input: z
    .object({
      group_id: positiveId.optional(),
      friend_id: positiveId.optional().describe('Only expenses between you and this person'),
      search: z.string().trim().min(1).max(100).optional().describe('Part of the expense name'),
      from_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use YYYY-MM-DD' })
        .optional()
        .describe('Only on or after this day (UTC), YYYY-MM-DD'),
      to_date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use YYYY-MM-DD' })
        .optional()
        .describe('Only on or before this day (UTC), YYYY-MM-DD'),
      limit: z.number().int().min(1).max(50).optional().describe('Page size, 1 to 50, default 20'),
      cursor: z.string().max(200).optional().describe('next_cursor from the previous page'),
    })
    .strict()
    .refine((input) => !(input.group_id && input.friend_id), {
      error: 'Send group_id or friend_id, not both',
    }),
  output: z.object({
    expenses: z.array(expenseSchema),
    next_cursor: z
      .string()
      .nullable()
      .describe('Pass as cursor for the next page; null on the last page'),
  }),
  rest: { method: 'GET', path: '/expenses' },
  summarize: (output) =>
    `${output.expenses.length} expense${1 === output.expenses.length ? '' : 's'}${output.next_cursor ? ' (more available with next_cursor)' : ''}.`,
  handler: async ({ principal }, input) => {
    const userId = principal.user.id;
    const limit = input.limit ?? 20;
    const where: Prisma.ExpenseWhereInput[] = [
      { deletedAt: null, deletedBy: null, scheduled: false },
    ];

    if (input.group_id) {
      await requireGroupMembership(userId, input.group_id);
      where.push({ groupId: input.group_id });
    } else if (input.friend_id) {
      await requireKnownPerson(userId, input.friend_id);
      // As the friend page shows them
      where.push(await betweenTwoWhere(db, userId, input.friend_id));
    } else {
      where.push({ expenseParticipants: { some: { userId } } });
    }
    if (input.search) {
      where.push({ name: { contains: input.search, mode: 'insensitive' } });
    }
    if (input.from_date) {
      where.push({ expenseDate: { gte: new Date(`${input.from_date}T00:00:00.000Z`) } });
    }
    if (input.to_date) {
      where.push({ expenseDate: { lte: new Date(`${input.to_date}T23:59:59.999Z`) } });
    }

    let cursorId: string | undefined;
    if (input.cursor) {
      try {
        cursorId = z
          .object({ id: z.string() })
          .parse(JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8'))).id;
      } catch {
        throw new ApiError(
          'invalid_input',
          'cursor: Not a cursor from this API. Pass next_cursor exactly as returned.',
          {
            details: { issues: [{ field: 'cursor', message: 'Invalid cursor' }] },
          },
        );
      }
    }

    const rows = await db.expense.findMany({
      where: { AND: where },
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: expenseInclude,
      take: limit + 1,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const friendId = input.friend_id;
    return {
      // Several payers: only those that move money between the two (a page can come out shorter).
      expenses: page
        .filter(
          (row) =>
            undefined === friendId ||
            !isMultiPayer(row.expenseParticipants) ||
            0 !== getPairAmount(row, userId, friendId),
        )
        .map((row) => serializeExpense(row, userId)),
      next_cursor:
        rows.length > limit && last
          ? Buffer.from(JSON.stringify({ id: last.id })).toString('base64url')
          : null,
    };
  },
});

export const getExpense = defineOperation({
  name: 'get_expense',
  title: 'Get an expense',
  description:
    'Gets one expense or settle-up you can see, with everyone in it, exactly what each paid, owes and nets, and a short-lived link to its receipt photo if it has one.',
  scope: 'read',
  destructive: false,
  input: z.object({ expense_id: expenseIdSchema }).strict(),
  output: z.object({ expense: expenseSchema.extend({ receipt: receiptSchema }) }),
  rest: { method: 'GET', path: '/expenses/{expense_id}' },
  summarize: (output) =>
    `${output.expense.name}: ${output.expense.amount.amount} ${output.expense.amount.currency}${output.expense.deleted ? ' (deleted)' : ''}.`,
  handler: async ({ principal }, { expense_id }) => {
    const expense = await requireVisibleExpense(principal.user.id, expense_id);
    return {
      expense: {
        ...serializeExpense(expense, principal.user.id),
        receipt: await signReceipt(expense),
      },
    };
  },
});

const previewOutput = z.object({
  name: z.string(),
  amount: moneySchema,
  split_type: z.string(),
  group: z.object({ id: z.number().int(), name: z.string() }).nullable(),
  paid_by: personSchema,
  participants: breakdownSchema,
});

const describeShares = (participants: z.infer<typeof breakdownSchema>) =>
  participants
    .map((p) => `${p.person.name ?? `user ${p.person.id}`} owes ${p.owed.amount}`)
    .join(', ');

export const previewExpense = defineOperation({
  name: 'preview_expense',
  title: 'Preview an expense',
  description:
    'Computes who would pay and owe what for an expense, exactly as create_expense would save it, without saving anything. Takes the same input as create_expense. Use it to show the user the split before creating it.',
  scope: 'read',
  destructive: false,
  input: newExpenseInput,
  output: previewOutput,
  rest: { method: 'POST', path: '/expenses/preview' },
  summarize: (output) =>
    `Preview (not saved): ${output.name}, ${output.amount.amount} ${output.amount.currency}. ${describeShares(output.participants)}.`,
  handler: async ({ principal }, input) => {
    const prepared = await prepareNewExpense(principal, input);
    const participants = await toBreakdown(prepared.computed, prepared.currency);
    return {
      name: prepared.name,
      amount: toMoney(prepared.computed.amountMinor, prepared.currency),
      split_type: input.split.type,
      group: prepared.group ? { id: prepared.group.id, name: prepared.group.name } : null,
      paid_by: participants.find((p) => p.person.id === prepared.computed.paidBy)!.person,
      participants,
    };
  },
});

export const createExpense = defineOperation({
  name: 'create_expense',
  title: 'Create an expense',
  description:
    "Adds a shared expense to SplitPro (in a group, or between friends) and updates everyone's balances. SplitPro computes each person's share exactly from the split; send per-person amounts only for an exact split, and they must add up to the amount. Returns the saved expense with every person's paid, owed and net amounts. To attach a receipt photo, upload it with create_receipt_upload first and send its receipt_key. Retrying with the same idempotency key never adds it twice.",
  scope: 'write',
  destructive: false,
  input: newExpenseInput,
  output: z.object({ expense: expenseSchema }),
  rest: { method: 'POST', path: '/expenses' },
  summarize: (output) =>
    `Saved "${output.expense.name}" (${output.expense.amount.amount} ${output.expense.amount.currency}), expense id ${output.expense.id}.`,
  handler: async (ctx, input) => {
    const prepared = await prepareNewExpense(ctx.principal, input);
    const { computed } = prepared;
    const category =
      input.category ?? (await suggestCategory(ctx.principal.user.id, prepared.name));
    const extras = (
      inTransaction: (tx: Prisma.TransactionClient, id: string) => Promise<void>,
    ) => ({
      source: getExpenseSource(ctx.principal),
      allowOnePerson: true,
      inTransaction,
    });
    return runWrite(
      ctx,
      (inTransaction) =>
        prepared.group
          ? createGroupExpense(
              prepared.group.id,
              computed.paidBy,
              prepared.name,
              category,
              toFixedNumber(computed.amountMinor),
              computed.splitType,
              prepared.currency,
              computed.participants,
              ctx.principal.user.id,
              prepared.date,
              prepared.fileKey,
              undefined,
              multiPayerOptions(computed),
              extras(inTransaction),
            )
          : addUserExpense(
              computed.paidBy,
              prepared.name,
              category,
              toFixedNumber(computed.amountMinor),
              computed.splitType,
              prepared.currency,
              computed.participants,
              ctx.principal.user.id,
              prepared.date,
              prepared.fileKey,
              undefined,
              multiPayerOptions(computed),
              extras(inTransaction),
            ),
      (expense) => ({ expense }),
    ) as Promise<{ expense: ApiExpense }>;
  },
});

const editInput = z
  .object({
    expense_id: expenseIdSchema,
    name: expenseFields.name.optional(),
    amount: expenseFields.amount.optional(),
    currency: expenseFields.currency,
    date: expenseFields.date,
    category: expenseFields.category,
    paid_by: expenseFields.paid_by,
    payers: expenseFields.payers,
    split: splitSchema
      .optional()
      .describe(
        'The new split, given in full (type and participants). Required when changing the amount, currency, payer(s) or split; leave out to keep the money as it is.',
      ),
    receipt_key: receiptKeySchema
      .nullable()
      .optional()
      .describe(
        'Adds or replaces the receipt photo: the receipt_key from create_receipt_upload, once the file is uploaded. null removes the receipt; leave out to keep it.',
      ),
  })
  .strict();

export const editExpenseOp = defineOperation({
  name: 'edit_expense',
  title: 'Edit an expense',
  description:
    'Changes an expense or settle-up you are part of. Send only what changes. Changing the name, date, category or receipt leaves the money as it is. To change the amount, currency, who paid or the split, send the full new split (type and participants); balances move from the old version to the new one. A settle-up can only change its amount, date, name, category and receipt. To add or replace a receipt photo, upload it with create_receipt_upload first and send its receipt_key. Overwrites the previous version.',
  scope: 'write',
  destructive: true,
  input: editInput,
  output: z.object({ expense: expenseSchema }),
  rest: { method: 'PATCH', path: '/expenses/{expense_id}' },
  summarize: (output) =>
    `Updated "${output.expense.name}" (${output.expense.amount.amount} ${output.expense.amount.currency}).`,
  handler: async (ctx, input) => {
    const userId = ctx.principal.user.id;
    const { expense_id: expenseId, ...changes } = input;
    if (!Object.values(changes).some((value) => undefined !== value)) {
      throw new ApiError('invalid_input', 'Nothing to change: send at least one field to change.');
    }
    const expense = await requireEditableExpense(userId, expenseId);
    if (expense.deletedAt) {
      throw new ApiError('expense_deleted', 'This expense was deleted, so it cannot be edited.');
    }
    if (expense.group?.archivedAt) {
      throw new ApiError(
        'group_archived',
        `The group "${expense.group.name}" is archived and read-only. Unarchive it in SplitPro to change its expenses.`,
      );
    }

    const isSettlement = SplitType.SETTLEMENT === expense.splitType;
    const changesMoney = [
      changes.amount,
      changes.currency,
      changes.paid_by,
      changes.payers,
      changes.split,
    ].some((value) => undefined !== value);
    const date = changes.date ? parseDate(changes.date, 'date') : expense.expenseDate;
    const fileKey = toFileKey(userId, changes.receipt_key, expense.fileKey);

    // Name, category, date or receipt only: nothing else is sent back, so a concurrent change to
    // anything else can never be overwritten by this one.
    if (!changesMoney) {
      return runWrite(
        ctx,
        (inTransaction) =>
          updateExpenseDetails(
            expenseId,
            {
              name: changes.name,
              category: changes.category,
              expenseDate: changes.date ? date : undefined,
              fileKey,
            },
            userId,
            { inTransaction },
          ),
        (saved) => ({ expense: saved }),
      ) as Promise<{ expense: ApiExpense }>;
    }
    const currency = changes.currency ?? expense.currency;
    let money: Pick<
      ComputedExpense,
      'amountMinor' | 'splitType' | 'paidBy' | 'participants' | 'payers'
    >;

    if (isSettlement) {
      if (
        [changes.paid_by, changes.payers, changes.split, changes.currency].some(
          (value) => undefined !== value,
        )
      ) {
        throw new ApiError(
          'invalid_input',
          'A settle-up can only change its amount, date, name, category and receipt. To change who paid whom, delete it and record a new one.',
        );
      }
      const amountMinor = changes.amount
        ? parseAmount(changes.amount, currency, 'amount')
        : expense.amount;
      const receiver = expense.expenseParticipants.find((row) => row.userId !== expense.paidBy);
      money = {
        amountMinor,
        splitType: SplitType.SETTLEMENT,
        paidBy: expense.paidBy,
        participants: [
          { userId: expense.paidBy, amount: toFixedNumber(amountMinor) },
          { userId: receiver!.userId, amount: -toFixedNumber(amountMinor) },
        ],
      };
    } else {
      if (!changes.split) {
        throw new ApiError(
          'invalid_input',
          'split: Required when changing the amount, currency or payer. Send the full split (type and participants) again; get_expense shows the current participants.',
          {
            details: {
              issues: [
                { field: 'split', message: 'Required with amount, currency, paid_by or payers' },
              ],
            },
          },
        );
      }
      const group = expense.groupId ? await requireGroupMembership(userId, expense.groupId) : null;
      // Who paid stays as stored unless paid_by or payers is sent.
      const storedPayers = getStoredPayers(expense.expenseParticipants);
      const keepPayers = undefined === changes.paid_by && undefined === changes.payers;
      money = computeExpense({
        amount: changes.amount ?? expense.amount,
        currency,
        paidBy: keepPayers && !storedPayers ? expense.paidBy : changes.paid_by,
        payers:
          keepPayers && storedPayers
            ? storedPayers.map((payer) => ({ user_id: payer.userId, amount: payer.paid }))
            : changes.payers,
        split: changes.split,
        callerId: userId,
        defaultParticipants: group?.groupUsers
          .filter((member) => !member.user.deletedAt)
          .map((member) => member.userId),
      });
    }

    await checkWhoIsIn(userId, expense.groupId, money, expenseId);

    return runWrite(
      ctx,
      (inTransaction) =>
        editExpense(
          expenseId,
          money.paidBy,
          changes.name ?? expense.name,
          changes.category ?? expense.category,
          toFixedNumber(money.amountMinor),
          money.splitType,
          currency,
          money.participants,
          userId,
          date,
          fileKey,
          undefined,
          { payers: money.payers, supportsMultiPayer: true },
          // Computed from the version read above: refused if it changed since
          { inTransaction, allowOnePerson: true, expectedUpdatedAt: expense.updatedAt },
        ),
      (saved) => ({ expense: saved }),
    ) as Promise<{ expense: ApiExpense }>;
  },
});

export const deleteExpenseOp = defineOperation({
  name: 'delete_expense',
  title: 'Delete an expense',
  description:
    "Deletes an expense or settle-up you are part of and reverses its effect on everyone's balances. Deleting one that is already deleted changes nothing.",
  scope: 'write',
  destructive: true,
  input: z.object({ expense_id: expenseIdSchema }).strict(),
  output: z.object({
    expense_id: z.string(),
    deleted: z.literal(true),
    already_deleted: z.boolean().describe('It was deleted before this call, so nothing changed'),
  }),
  rest: { method: 'DELETE', path: '/expenses/{expense_id}' },
  summarize: (output) =>
    output.already_deleted
      ? 'It was already deleted; nothing changed.'
      : 'Deleted; balances updated.',
  handler: async (ctx, { expense_id }) => {
    const expense = await requireEditableExpense(ctx.principal.user.id, expense_id);
    if (expense.deletedAt) {
      return { expense_id, deleted: true as const, already_deleted: true };
    }
    if (expense.group?.archivedAt) {
      throw new ApiError(
        'group_archived',
        `The group "${expense.group.name}" is archived and read-only. Unarchive it in SplitPro to delete its expenses.`,
      );
    }
    const output = { expense_id, deleted: true as const, already_deleted: false };
    await deleteExpense(expense_id, ctx.principal.user.id, {
      inTransaction: (tx) => ctx.recordResult(tx, output),
    });
    return output;
  },
});

export const recordSettlement = defineOperation({
  name: 'record_settlement',
  title: 'Record a settle-up',
  description: `Records in SplitPro that one person paid another back (a settle-up), which lowers what they owe each other. ${settlementNote} In a group (group_id) it settles balances in that group; without one, between the two people overall. You must be one of the two people unless it is in a group.`,
  scope: 'write',
  destructive: true,
  input: z
    .object({
      to_user_id: positiveId.describe('Who received the payment'),
      from_user_id: positiveId.optional().describe('Who paid. Default: you'),
      amount: decimalStringSchema.describe('How much was paid back, e.g. "25.00"'),
      currency: currencySchema.describe('ISO 4217 code of the payment, e.g. "USD" (required)'),
      group_id: positiveId.optional().describe('Settle inside this group (from list_groups)'),
      date: dateSchema
        .optional()
        .describe('When it was paid: YYYY-MM-DD or ISO 8601. Default: now'),
      note: z.string().trim().min(1).max(200).optional().describe('Default "Settle up"'),
    })
    .strict(),
  output: z.object({ settlement: expenseSchema }),
  rest: { method: 'POST', path: '/settlements' },
  summarize: (output) =>
    `Recorded a settle-up of ${output.settlement.amount.amount} ${output.settlement.amount.currency} (no money was moved), id ${output.settlement.id}.`,
  handler: async (ctx, input) => {
    const userId = ctx.principal.user.id;
    const from = input.from_user_id ?? userId;
    const to = input.to_user_id;
    if (from === to) {
      throw new ApiError(
        'invalid_input',
        'to_user_id: The payer and the receiver must be two different people.',
        {
          details: { issues: [{ field: 'to_user_id', message: 'Same as from_user_id' }] },
        },
      );
    }
    const group = input.group_id ? await requireGroupMembership(userId, input.group_id) : null;
    if (group?.archivedAt) {
      throw new ApiError(
        'group_archived',
        `The group "${group.name}" is archived and read-only. Unarchive it in SplitPro first.`,
      );
    }
    if (!group && from !== userId && to !== userId) {
      throw new ApiError(
        'forbidden',
        'Outside a group you can only record settle-ups you paid or received: set from_user_id or to_user_id to your own id.',
      );
    }
    const amountMinor = parseAmount(input.amount, input.currency, 'amount');
    const money = {
      paidBy: from,
      participants: [
        { userId: from, amount: toFixedNumber(amountMinor) },
        { userId: to, amount: -toFixedNumber(amountMinor) },
      ],
    };
    await checkWhoIsIn(userId, group?.id ?? null, money);
    const date = input.date ? parseDate(input.date, 'date') : new Date();
    const name = input.note ?? 'Settle up';
    const extras = (
      inTransaction: (tx: Prisma.TransactionClient, id: string) => Promise<void>,
    ) => ({
      source: getExpenseSource(ctx.principal),
      inTransaction,
    });

    return runWrite(
      ctx,
      (inTransaction) =>
        group
          ? createGroupExpense(
              group.id,
              from,
              name,
              'general',
              toFixedNumber(amountMinor),
              SplitType.SETTLEMENT,
              input.currency,
              money.participants,
              userId,
              date,
              undefined,
              undefined,
              { supportsMultiPayer: true },
              extras(inTransaction),
            )
          : addUserExpense(
              from,
              name,
              'general',
              toFixedNumber(amountMinor),
              SplitType.SETTLEMENT,
              input.currency,
              money.participants,
              userId,
              date,
              undefined,
              undefined,
              { supportsMultiPayer: true },
              extras(inTransaction),
            ),
      (settlement) => ({ settlement }),
    ) as Promise<{ settlement: ApiExpense }>;
  },
});
