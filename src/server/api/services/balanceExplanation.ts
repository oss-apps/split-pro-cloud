import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { db } from '~/server/db';
import { expenseFlows } from '~/utils/expenseFlows';
import { betweenTwoWhere } from './expensePayers';

export const explanationInput = z
  .object({
    friendId: z.number().int().positive().optional(),
    groupId: z.number().int().positive().optional(),
    currency: z.string().optional(),
  })
  .refine(({ friendId, groupId }) => friendId ?? groupId);

type Kind =
  | 'covered_you'
  | 'you_covered'
  | 'you_repaid'
  | 'repaid_you'
  | 'conversion'
  | 'allocation'
  | 'imported'
  | 'adjustment';

type Entry = { id: string; name: string; expenseDate: Date; amount: bigint };
type Line = { kind: Kind; amount: bigint; entries: Entry[] };

const kindFor = (splitType: string, amount: bigint): Kind => {
  if ('CURRENCY_CONVERSION' === splitType) return 'conversion';
  if ('SETTLEMENT' === splitType) return 0n < amount ? 'you_repaid' : 'repaid_you';
  return 0n < amount ? 'you_covered' : 'covered_you';
};

// A single snapshot prevents a concurrent payment from appearing as an unexplained adjustment.
export const getBalanceExplanation = (
  userId: number,
  { friendId, groupId, currency }: z.infer<typeof explanationInput>,
) =>
  db.$transaction(
    async (tx) => {
      const membership = groupId
        ? await tx.groupUser.findUnique({
            where: { groupId_userId: { groupId, userId } },
            include: { group: true },
          })
        : null;
      if (groupId && !membership) throw new TRPCError({ code: 'FORBIDDEN' });

      const friend = { select: { name: true, email: true, image: true, deletedAt: true } };
      const balances = groupId
        ? (
            await tx.groupBalance.findMany({
              where: { groupId, userId, firendId: friendId, currency, amount: { not: 0 } },
              include: { friend },
            })
          ).map((b) => ({ ...b, friendId: b.firendId, importedFromSplitwise: false }))
        : await tx.balance.findMany({
            where: { userId, friendId, currency, amount: { not: 0 } },
            include: { friend },
          });

      const pairs = new Map(
        balances.map((balance) => [
          `${balance.friendId}:${balance.currency}`,
          { balance, lines: new Map<Kind, Line>() },
        ]),
      );
      const add = (id: number, code: string, kind: Kind, entry: Entry) => {
        const pair = pairs.get(`${id}:${code}`);
        if (!pair || !entry.amount) return;
        const line = pair.lines.get(kind) ?? { kind, amount: 0n, entries: [] as Entry[] };
        line.amount += entry.amount;
        line.entries.push(entry);
        pair.lines.set(kind, line);
      };

      const expenses = balances.length
        ? await tx.expense.findMany({
            where: {
              groupId,
              currency,
              deletedAt: null,
              deletedBy: null,
              ...(friendId
                ? betweenTwoWhere(userId, friendId)
                : {
                    OR: [{ paidBy: userId }, { expenseParticipants: { some: { userId } } }],
                  }),
            },
            select: {
              id: true,
              name: true,
              expenseDate: true,
              currency: true,
              paidBy: true,
              splitType: true,
              // Even deleted accounts and people outside this pair affect multi-payer rounding.
              expenseParticipants: { select: { userId: true, paid: true, amount: true } },
            },
            orderBy: { expenseDate: 'desc' },
          })
        : [];

      for (const expense of expenses) {
        const { id, name, expenseDate, currency: code, splitType } = expense;
        for (const flow of expenseFlows(expense)) {
          if (flow.from !== userId && flow.to !== userId) continue;
          const credit = flow.to === userId;
          const amount = BigInt(credit ? flow.amount : -flow.amount);
          add(credit ? flow.from : flow.to, code, kindFor(splitType, amount), {
            id,
            name,
            expenseDate,
            amount,
          });
        }
      }

      // A personal settlement can clear several groups. Only this group's recorded offset
      // belongs here, never the full payment or any other group's expenses.
      if (groupId && balances.length) {
        const allocations = await tx.settlementAllocation.findMany({
          where: {
            userId,
            groupId,
            currency,
            friendId,
            settlementExpense: { deletedAt: null, deletedBy: null },
          },
          select: {
            currency: true,
            friendId: true,
            amount: true,
            settlementExpense: { select: { id: true, name: true, expenseDate: true } },
          },
          orderBy: { settlementExpense: { expenseDate: 'desc' } },
        });
        for (const row of allocations) {
          add(row.friendId, row.currency, 'allocation', {
            ...row.settlementExpense,
            amount: -BigInt(row.amount),
          });
        }
      }

      type Pair = {
        friendId: number;
        name: string | null;
        image: string | null;
        amount: bigint;
        lines: Line[];
      };
      const totals = new Map<string, { currency: string; amount: bigint; pairs: Pair[] }>();
      for (const { balance, lines } of pairs.values()) {
        const { currency: code, friendId: id, friend: person } = balance;
        const amount = BigInt(balance.amount);
        const order: Kind[] = [
          'covered_you',
          'you_covered',
          'you_repaid',
          'repaid_you',
          'conversion',
          'allocation',
        ];
        const ordered = [...lines.values()].sort(
          (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind),
        );
        const difference = amount - ordered.reduce((sum, line) => sum + line.amount, 0n);
        if (difference) {
          ordered.unshift({
            kind: balance.importedFromSplitwise ? 'imported' : 'adjustment',
            amount: difference,
            entries: [],
          });
        }
        const total = totals.get(code) ?? { currency: code, amount: 0n, pairs: [] as Pair[] };
        total.amount += amount;
        total.pairs.push({
          friendId: id,
          name: person.deletedAt ? null : person.name ?? person.email,
          image: person.deletedAt ? null : person.image,
          amount,
          lines: ordered,
        });
        totals.set(code, total);
      }
      const group = membership?.group;
      return {
        group: group?.name,
        simplified: !!group && 'simplifyDebts' in group && true === group.simplifyDebts,
        totals: [...totals.values()],
      };
    },
    { isolationLevel: 'RepeatableRead' },
  );
