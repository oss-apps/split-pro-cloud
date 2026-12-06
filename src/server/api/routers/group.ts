import { Prisma, SplitType } from '@prisma/client';
import { z } from 'zod';
import { getGroupTotalsWhere } from '~/utils/balances';
import { createTRPCRouter, groupProcedure, protectedProcedure } from '~/server/api/trpc';
import { db } from '~/server/db';
import { runBalanceTransaction } from '../services/balanceTransaction';
import {
  createGroupExpense,
  deleteExpense,
  editExpense,
  getMultiPayerOptions,
} from '../services/splitService';
import { assertCanSaveGroupExpense, assertKnownUsers } from '../services/accessControl';
import { archiveGroup, assertGroupNotArchived, unarchiveGroup } from '../services/groupArchive';
import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';
import { CURRENCIES } from '~/lib/currency';
import {
  defaultSplitSchema,
  getDefaultSplitError,
  getGroupDefaultSplit,
  isSameDefaultSplit,
} from '~/utils/defaultSplit';
import {
  sendDefaultSplitPushNotification,
  sendRecurringStatusPushNotification,
} from '../services/notificationService';
import { pauseRulesWith, recurrenceInputSchema } from '../services/recurringService';

export const groupRouter = createTRPCRouter({
  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1),
        currency: z
          .string()
          .refine((code) => CURRENCIES.some((currency) => currency.code === code), {
            message: 'Unknown currency',
          })
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const group = await ctx.db.group.create({
        data: {
          name: input.name,
          publicId: nanoid(),
          userId: ctx.session.user.id,
          defaultCurrency: input.currency ?? 'USD',
          groupUsers: {
            create: {
              userId: ctx.session.user.id,
            },
          },
        },
      });

      return group;
    }),

  /** The groups an expense can be added to: archived ones are left out. */
  getAllGroups: protectedProcedure.query(async ({ ctx }) => {
    const groups = await ctx.db.groupUser.findMany({
      where: {
        userId: ctx.session.user.id,
        group: { archivedAt: null },
      },
      include: {
        group: {
          include: {
            groupUsers: {
              include: {
                user: true,
              },
            },
          },
        },
      },
    });

    return groups;
  }),

  /** The groups list. Without input (and in older apps) archived groups are left out. */
  getAllGroupsWithBalances: protectedProcedure
    .input(z.object({ archived: z.boolean().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const time = Date.now();
      const groups = await ctx.db.groupUser.findMany({
        where: {
          userId: ctx.session.user.id,
          group: { archivedAt: input?.archived ? { not: null } : null },
        },
        include: {
          group: {
            include: {
              groupBalances: {
                where: { userId: ctx.session.user.id },
              },
              expenses: {
                orderBy: {
                  createdAt: 'desc',
                },
                take: 1,
              },
            },
          },
        },
      });

      const sortedGroupsByLatestExpense = groups.sort((a, b) => {
        const aDate = a.group.expenses[0]?.createdAt ?? new Date(0);
        const bDate = b.group.expenses[0]?.createdAt ?? new Date(0);
        return bDate.getTime() - aDate.getTime();
      });

      const groupsWithBalances = sortedGroupsByLatestExpense.map((g) => {
        const balances: Record<string, number> = {};

        for (const balance of g.group.groupBalances) {
          balances[balance.currency] = (balances[balance.currency] ?? 0) + balance.amount;
        }

        return {
          ...g.group,
          balances,
        };
      });

      return groupsWithBalances;
    }),

  joinGroup: protectedProcedure
    .input(z.object({ groupId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const group = await ctx.db.group.findFirst({
        where: {
          publicId: input.groupId,
        },
      });

      if (!group) {
        throw new Error('Group not found');
      }

      await ctx.db.$transaction(async (tx) => {
        await assertGroupNotArchived(tx, group.id);
        await tx.groupUser.create({ data: { groupId: group.id, userId: ctx.session.user.id } });
      });

      return group;
    }),

  addOrEditExpense: groupProcedure
    .input(
      z.object({
        paidBy: z.number(),
        name: z.string(),
        category: z.string(),
        amount: z.number(),
        splitType: z.enum([
          SplitType.ADJUSTMENT,
          SplitType.EQUAL,
          SplitType.PERCENTAGE,
          SplitType.SHARE,
          SplitType.EXACT,
          SplitType.SETTLEMENT,
        ]),
        currency: z.string(),
        participants: z.array(z.object({ userId: z.number(), amount: z.number() })),
        /** Who paid how much, when several people paid. Omitted: `paidBy` paid it all. */
        payers: z.array(z.object({ userId: z.number(), amount: z.number() })).optional(),
        fileKey: z.string().optional(),
        expenseDate: z.date().optional(),
        expenseId: z.string().optional(),
        /** How a new expense repeats. For an edit, `null` stops it repeating. */
        recurrence: recurrenceInputSchema.nullable().optional(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await assertCanSaveGroupExpense(ctx.session.user.id, input.groupId, input);

      try {
        const expense = input.expenseId
          ? await editExpense(
              input.expenseId,
              input.paidBy,
              input.name,
              input.category,
              input.amount,
              input.splitType,
              input.currency,
              input.participants,
              ctx.session.user.id,
              input.expenseDate ?? new Date(),
              input.fileKey,
              input.recurrence,
              getMultiPayerOptions(input, ctx),
            )
          : await createGroupExpense(
              input.groupId,
              input.paidBy,
              input.name,
              input.category,
              input.amount,
              input.splitType,
              input.currency,
              input.participants,
              ctx.session.user.id,
              input.expenseDate ?? new Date(),
              input.fileKey,
              input.recurrence ?? undefined,
              getMultiPayerOptions(input, ctx),
            );

        return expense;
      } catch (error) {
        if (error instanceof TRPCError) {
          throw error;
        }
        console.error(error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create expense' });
      }
    }),

  getExpenses: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .query(async ({ input, ctx }) => {
      const expenses = await ctx.db.expense.findMany({
        where: {
          groupId: input.groupId,
          deletedBy: null,
        },
        orderBy: {
          expenseDate: 'desc',
        },
        include: {
          expenseParticipants: {
            include: { user: { select: { id: true, name: true, email: true } } },
          },
          paidByUser: true,
          deletedByUser: true,
        },
      });

      return expenses;
    }),

  getExpenseDetails: groupProcedure
    .input(z.object({ expenseId: z.string() }))
    .query(async ({ input }) => {
      const expense = await db.expense.findUnique({
        where: {
          id: input.expenseId,
          groupId: input.groupId,
        },
        include: {
          expenseParticipants: {
            include: {
              user: true,
            },
          },
          expenseNotes: true,
          addedByUser: true,
          paidByUser: true,
          deletedByUser: true,
          updatedByUser: true,
          group: { select: { archivedAt: true } },
          recurring: { select: { id: true, frequency: true, status: true } },
        },
      });

      if (!expense) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' });
      }

      return expense;
    }),

  getGroupDetails: groupProcedure.query(async ({ input, ctx }) => {
    const group = await ctx.db.group.findUnique({
      where: {
        id: input.groupId,
      },
      include: {
        groupUsers: {
          include: {
            user: true,
          },
        },
        groupBalances: true,
        defaultSplitBy: { select: { id: true, name: true, email: true } },
        archivedBy: { select: { id: true, name: true, email: true } },
      },
    });

    return group;
  }),

  /** Sets the split new expenses in the group start with, or removes it with `null`. */
  setDefaultSplit: groupProcedure
    .input(z.object({ split: defaultSplitSchema.nullable() }))
    .mutation(async ({ input, ctx }) => {
      const { split, groupId } = input;
      const { group, changed } = await ctx.db.$transaction(async (tx) => {
        await assertGroupNotArchived(tx, groupId);
        if (split) {
          const members = await tx.groupUser.findMany({
            where: { groupId },
            select: { userId: true },
          });
          const error = getDefaultSplitError(
            { splitType: split.splitType, shares: split.shares },
            members.map((member) => member.userId),
          );
          if (error) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: error });
          }
        }

        // Saving the same split again changes nothing, so it keeps who set it and notifies no one.
        const currentGroup = await tx.group.findUniqueOrThrow({ where: { id: groupId } });
        const isUnchanged = split
          ? isSameDefaultSplit(getGroupDefaultSplit(currentGroup), split)
          : !currentGroup.defaultSplitType;
        if (isUnchanged) {
          return { group: currentGroup, changed: false };
        }

        const group = await tx.group.update({
          where: { id: groupId },
          data: split
            ? {
                defaultSplitType: split.splitType,
                defaultSplitShares: split.shares,
                defaultSplitById: ctx.session.user.id,
                defaultSplitAt: new Date(),
              }
            : {
                defaultSplitType: null,
                defaultSplitShares: Prisma.DbNull,
                defaultSplitById: null,
                defaultSplitAt: null,
              },
        });
        return { group, changed: true };
      });

      // Only once committed, so an archive that won the race never gets one
      if (!changed) {
        return group;
      }
      sendDefaultSplitPushNotification(groupId, ctx.session.user.id, !!split).catch(console.error);
      return group;
    }),

  getGroupTotals: groupProcedure.query(async ({ input, ctx }) => {
    const totals = await ctx.db.expense.groupBy({
      by: 'currency',
      _sum: {
        amount: true,
      },
      where: getGroupTotalsWhere(input.groupId),
    });

    return totals;
  }),

  addMembers: groupProcedure
    .input(z.object({ userIds: z.array(z.number()) }))
    .mutation(async ({ input, ctx }) => {
      const userIds = [...new Set(input.userIds)];
      await assertKnownUsers(ctx.session.user.id, userIds);

      if (
        0 < (await ctx.db.user.count({ where: { id: { in: userIds }, deletedAt: { not: null } } }))
      ) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: "That account doesn't exist anymore" });
      }

      return ctx.db.$transaction(async (tx) => {
        await assertGroupNotArchived(tx, input.groupId);
        return tx.groupUser.createMany({
          data: userIds.map((userId) => ({
            groupId: input.groupId,
            userId,
          })),
          skipDuplicates: true,
        });
      });
    }),

  leaveGroup: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const { left, pausedIds } = await runBalanceTransaction(async (tx) => {
        // Repeating an expense they are in would add it without them, so it waits for a decision.
        // Rules are locked first, like everywhere else; a failing check below undoes this.
        const pausedIds = await pauseRulesWith(tx, {
          groupId: input.groupId,
          userIds: [ctx.session.user.id],
          reason: `${ctx.session.user.name ?? ctx.session.user.email ?? 'Someone'} left the group`,
        });

        const nonZeroBalance = await tx.groupBalance.findFirst({
          where: {
            groupId: input.groupId,
            userId: ctx.session.user.id,
            amount: {
              not: 0,
            },
          },
        });

        if (nonZeroBalance) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'You have a non-zero balance in this group',
          });
        }

        const left = await tx.groupUser.delete({
          where: {
            groupId_userId: {
              groupId: input.groupId,
              userId: ctx.session.user.id,
            },
          },
        });

        return { left, pausedIds };
      });

      pausedIds.forEach((id) => {
        sendRecurringStatusPushNotification(id).catch(console.error);
      });
      return left;
    }),

  /** Hides the group from everyone's lists and makes it read-only, once it's settled. */
  archive: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) => archiveGroup(input.groupId, ctx.session.user.id)),

  unarchive: groupProcedure.input(z.object({ groupId: z.number() })).mutation(async ({ input }) => {
    await unarchiveGroup(input.groupId);
    return { archived: false };
  }),

  /**
   * Groups are never deleted any more: this archives, so app versions that only know "delete"
   * (1.0.0 to 1.0.4) can't erase one either. They only offered it to the group's creator.
   */
  delete: groupProcedure
    .input(z.object({ groupId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await archiveGroup(input.groupId, ctx.session.user.id);
      return ctx.db.group.findUniqueOrThrow({ where: { id: input.groupId } });
    }),
});
