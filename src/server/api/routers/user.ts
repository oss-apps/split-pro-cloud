import { type Balance, SplitType } from '@prisma/client';
import { boolean, z } from 'zod';
import { createTRPCRouter, protectedProcedure } from '~/server/api/trpc';
import { db } from '~/server/db';
import { tryNormalizeEmail } from '~/server/emailIdentifier';
import {
  addUserExpense,
  deleteExpense,
  editExpense,
  getCompleteFriendsDetails,
  getCompleteGroupDetails,
  getMultiPayerOptions,
  importGroupFromSplitwise,
  importUserBalanceFromSplitWise,
} from '../services/splitService';
import { betweenTwoWhere, movesMoneyBetween, withPayers } from '../services/expensePayers';
import { MAX_EXPENSE_PEOPLE, MAX_SPLITWISE_FRIENDS, MAX_SPLITWISE_GROUPS } from '../inputLimits';
import {
  assertCanSavePersonalExpense,
  canViewExpense,
  deleteFriendship,
} from '../services/accessControl';
import {
  addExpenseNote,
  canAddNote,
  deleteExpenseNote,
  notesInclude,
} from '../services/expenseNotes';
import { addFriendsByEmail } from '../services/groups';
import { clientKeySchema, saveExpenseOnce } from '../services/saveExpenseOnce';
import { TRPCError } from '@trpc/server';
import {
  callerMembership,
  imageUploadInput,
  issueImageUpload,
  knownPhotosFor,
  setUserPhoto,
  withKnownPhotos,
  withMemberImage,
} from '../services/images';
import { issueReceiptUpload } from '../services/receiptUploads';
import { receiptBaseUrl, withSignedReceipt } from '~/server/storage';
import { FILE_SIZE_LIMIT, NOTE_MAX_LENGTH } from '~/lib/constants';
import { sendInviteEmail } from '~/server/mailer';
import { getPushEndpoint, isValidPushSubscription, pushNotification } from '~/server/notification';
import { DEVICE_PLATFORMS, isValidExpoPushToken } from '~/utils/expoPush';
import { toFixedNumber, toUIString } from '~/utils/numbers';
import { SplitwiseGroupSchema, SplitwiseUserSchema } from '~/types';
import { env } from '~/env';
import { runBalanceTransaction } from '../services/balanceTransaction';
import { submitFeedback, submitFeedbackInput } from '../services/feedbackService';
import { getBalanceBreakdownWithFriend } from '../services/balanceBreakdown';
import {
  NotificationChannel,
  NotificationKind,
  getNotificationSettings,
  isSupportedNotification,
  setNotificationPreference,
} from '~/server/notificationPreferences';
import { getSpending, spendingInput } from '../services/spending';
import {
  getPersonalStats,
  getStatsExpenses,
  statsExpensesInput,
  statsInput,
} from '../services/stats';
import { suggestCategory } from '~/server/categorySuggestion';
import { sendRecurringStatusPushNotification } from '../services/notificationService';
import { pauseRulesWith, recurrenceInputSchema } from '../services/recurringService';
import {
  deleteAccount,
  getAccountDeletionInfo,
  requestAccountDeletionCode,
} from '../services/accountDeletion';

export const userRouter = createTRPCRouter({
  // POST so descriptions don't appear in query URLs.
  suggestCategory: protectedProcedure
    .input(z.string().trim().min(3).max(500))
    .mutation(({ ctx, input }) => suggestCategory(ctx.session.user.id, input)),

  getSpending: protectedProcedure
    .input(spendingInput)
    .query(({ ctx, input }) => getSpending(input.timeZone, { userId: ctx.session.user.id })),

  /** Stats v2: your share across groups and friends for a week, month or year, in one currency. */
  getStats: protectedProcedure
    .input(statsInput)
    .query(({ ctx, input }) => getPersonalStats(ctx.session.user.id, input)),

  /** The expenses behind a bar or category of your stats. */
  getStatsExpenses: protectedProcedure
    .input(statsExpensesInput)
    .query(({ ctx, input }) => getStatsExpenses({ userId: ctx.session.user.id }, input)),

  me: protectedProcedure.query(async ({ ctx }) => {
    const { user } = ctx.session;
    // Raw, because `db` reads `image` as the photo
    const [row] = await db.$queryRaw<{ hasPhoto: boolean; providerImage: string | null }[]>`
      SELECT photo IS NOT NULL AS "hasPhoto", image AS "providerImage"
      FROM "User" WHERE id = ${user.id}`;
    return {
      ...user,
      hasPhoto: row?.hasPhoto ?? false,
      /** The picture shown once the photo is removed. */
      providerImage: row?.providerImage ?? null,
    };
  }),

  /** Where to upload a profile picture. Pass its key to `setImage` afterwards. */
  getImageUploadUrl: protectedProcedure
    .input(imageUploadInput)
    .mutation(({ ctx, input }) => issueImageUpload(ctx.session.user.id, 'profile-images', input)),

  /** Your own profile picture, or `null` to go back to the one you had before. */
  setImage: protectedProcedure
    .input(z.object({ key: z.string().min(1).max(200).nullable() }))
    .mutation(({ ctx, input }) => setUserPhoto(ctx.session.user.id, input.key)),

  /** Notification settings for Account: each kind and channel, with defaults filled in. */
  getNotificationPreferences: protectedProcedure.query(({ ctx }) =>
    getNotificationSettings(db, ctx.session.user.id),
  ),

  setNotificationPreference: protectedProcedure
    .input(
      z
        .object({
          kind: z.nativeEnum(NotificationKind),
          channel: z.nativeEnum(NotificationChannel),
          enabled: z.boolean(),
        })
        .refine(({ kind, channel }) => isSupportedNotification(kind, channel), {
          message: 'Unsupported notification',
        }),
    )
    .mutation(async ({ ctx, input }) => {
      await setNotificationPreference(db, ctx.session.user.id, input);
      return getNotificationSettings(db, ctx.session.user.id);
    }),

  getBalances: protectedProcedure.query(async ({ ctx }) => {
    const balancesRaw = await db.balance.findMany({
      where: {
        userId: ctx.session.user.id,
      },
      orderBy: {
        amount: 'desc',
      },
      include: {
        friend: true,
      },
    });

    // `balances` only has each friend's largest one. The app lists every open currency, by code.
    const openByFriend = new Map<number, { currency: string; amount: number }[]>();
    balancesRaw
      .filter(({ amount }) => amount)
      .sort((a, b) => a.currency.localeCompare(b.currency))
      .forEach(({ friendId, currency, amount }) => {
        const open = openByFriend.get(friendId);
        if (open) {
          open.push({ currency, amount });
        } else {
          openByFriend.set(friendId, [{ currency, amount }]);
        }
      });

    const balances = balancesRaw
      .reduce(
        (acc, current) => {
          const existing = acc.findIndex((item) => item.friendId === current.friendId);
          if (existing === -1) {
            acc.push(current);
          } else {
            const existingItem = acc[existing];
            if (existingItem) {
              if (Math.abs(existingItem.amount) > Math.abs(current.amount)) {
                acc[existing] = { ...existingItem, hasMore: true };
              } else {
                acc[existing] = { ...current, hasMore: true };
              }
            }
          }
          return acc;
        },
        [] as ((typeof balancesRaw)[number] & {
          hasMore?: boolean;
          currencies?: { currency: string; amount: number }[];
        })[],
      )
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      .map((balance) =>
        balance.hasMore && balance.amount
          ? { ...balance, currencies: openByFriend.get(balance.friendId) }
          : balance,
      );

    const cumulatedBalances = await db.balance.groupBy({
      by: ['currency'],
      _sum: {
        amount: true,
      },
      where: {
        userId: ctx.session.user.id,
      },
    });

    const youOwe: Array<{ currency: string; amount: number }> = [];
    const youGet: Array<{ currency: string; amount: number }> = [];

    for (const b of cumulatedBalances) {
      const sumAmount = b._sum.amount;
      if (sumAmount && sumAmount > 0) {
        youGet.push({ currency: b.currency, amount: sumAmount ?? 0 });
      } else if (sumAmount && sumAmount < 0) {
        youOwe.push({ currency: b.currency, amount: sumAmount ?? 0 });
      }
    }

    return { balances, cumulatedBalances, youOwe, youGet };
  }),

  getFriends: protectedProcedure.query(async ({ ctx }) => {
    const [balanceWithFriends, friendships] = await Promise.all([
      db.balance.findMany({
        where: {
          userId: ctx.session.user.id,
        },
        select: {
          friendId: true,
        },
        distinct: ['friendId'],
      }),
      db.friendship.findMany({
        where: {
          userId: ctx.session.user.id,
        },
        select: {
          friendId: true,
        },
      }),
    ]);

    const friendsIds = [...new Set([...balanceWithFriends, ...friendships].map((f) => f.friendId))];

    // Someone who deleted their account can't be added to anything new
    const friends = await db.user.findMany({
      where: {
        id: {
          in: friendsIds,
        },
        deletedAt: null,
      },
    });

    return friends;
  }),

  inviteFriend: protectedProcedure
    .input(
      z.object({
        email: z
          .string()
          .transform(tryNormalizeEmail)
          .pipe(z.string({ invalid_type_error: 'Invalid email address' })),
        sendInviteEmail: z.boolean().optional(),
      }),
    )
    .mutation(async ({ input, ctx: { session } }) => {
      const { friends, newPeople } = await db.$transaction((tx) =>
        addFriendsByEmail(tx, session.user.id, [input]),
      );
      if (newPeople && input.sendInviteEmail) {
        sendInviteEmail(input.email, session.user.name ?? session.user.email ?? '').catch(() => {
          console.error('Error sending invite email from user', session.user.id);
        });
      }

      return friends[0]!;
    }),

  addOrEditExpense: protectedProcedure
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
        participants: z
          .array(z.object({ userId: z.number(), amount: z.number() }))
          .max(MAX_EXPENSE_PEOPLE),
        /** Who paid how much, when several people paid. Omitted: `paidBy` paid it all. */
        payers: z
          .array(z.object({ userId: z.number(), amount: z.number() }))
          .max(MAX_EXPENSE_PEOPLE)
          .optional(),
        fileKey: z.string().optional(),
        expenseDate: z.date().optional(),
        expenseId: z.string().optional(),
        /** How a new expense repeats. For an edit, `null` stops it repeating. */
        recurrence: recurrenceInputSchema.nullable().optional(),
        /** New expenses only: a retry with the same key is saved once. */
        clientKey: clientKeySchema,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await assertCanSavePersonalExpense(ctx.session.user.id, input);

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
          : await saveExpenseOnce(
              ctx.session.user.id,
              'app.user.addOrEditExpense',
              input,
              (extras) =>
                addUserExpense(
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
                  extras,
                ),
            );

        return expense;
      } catch (error) {
        if (error instanceof TRPCError) {
          throw error;
        }
        console.error(
          'Failed to save expense',
          input.expenseId,
          error instanceof Error && error.name,
        );
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create expense' });
      }
    }),

  getExpensesWithFriend: protectedProcedure
    .input(z.object({ friendId: z.number() }))
    .query(async ({ input, ctx }) => {
      const expenses = await db.expense.findMany({
        where: {
          ...(await betweenTwoWhere(db, ctx.session.user.id, input.friendId)),
          AND: [
            {
              deletedBy: null,
              scheduled: false,
            },
          ],
        },
        orderBy: {
          expenseDate: 'desc',
        },
        include: {
          expenseParticipants: {
            where: {
              OR: [
                {
                  userId: ctx.session.user.id,
                },
                {
                  userId: input.friendId,
                },
              ],
            },
          },
          group: { select: { name: true, archivedAt: true } },
        },
      });

      // Only the two people's rows are loaded above; every row comes with `payers` when several
      // people paid, to name them and work out who owes whom.
      return (await withPayers(db, expenses))
        .filter(movesMoneyBetween(ctx.session.user.id, input.friendId))
        .map((expense) => ({ ...expense, fileKey: null }));
    }),

  getBalancesWithFriend: protectedProcedure
    .input(z.object({ friendId: z.number() }))
    .query(async ({ input, ctx }) => {
      const balances = db.balance.findMany({
        where: {
          userId: ctx.session.user.id,
          friendId: input.friendId,
          amount: {
            not: 0,
          },
        },
      });

      return balances;
    }),

  getBalanceBreakdownWithFriend: protectedProcedure
    .input(z.object({ friendId: z.number() }))
    .query(({ input, ctx }) => getBalanceBreakdownWithFriend(ctx.session.user.id, input.friendId)),

  getExpenseDetails: protectedProcedure
    .input(z.object({ expenseId: z.string() }))
    .query(async ({ input, ctx }) => {
      const expense = await db.expense.findUnique({
        where: {
          id: input.expenseId,
        },
        include: {
          expenseParticipants: {
            include: {
              user: true,
            },
          },
          expenseNotes: notesInclude,
          addedByUser: true,
          paidByUser: true,
          deletedByUser: true,
          updatedByUser: true,
          group: { include: callerMembership(ctx.session.user.id) },
          recurring: { select: { id: true, frequency: true, status: true } },
        },
      });

      if (!expense || !(await canViewExpense(ctx.session.user.id, expense))) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' });
      }

      return withSignedReceipt({
        ...(await withKnownPhotos(ctx.session.user.id, expense)),
        group: expense.group && withMemberImage(expense.group),
        canAddNote: await canAddNote(ctx.session.user.id, expense),
      });
    }),

  updateUserDetail: protectedProcedure
    .input(z.object({ name: z.string().optional(), currency: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const user = await db.user.update({
        where: {
          id: ctx.session.user.id,
        },
        data: {
          ...input,
        },
      });

      return user;
    }),

  // App-icon shortcuts: only return names and IDs, not the user's entire activity feed.
  getRecentExpenseTargets: protectedProcedure.query(({ ctx }) => {
    const userId = ctx.session.user.id;
    return ctx.db.$queryRaw<{ kind: 'group' | 'friend'; id: number; name: string }[]>`
      WITH mine AS MATERIALIZED (
        SELECT id, "groupId", "createdAt" FROM "Expense"
        WHERE "addedBy" = ${userId} AND "deletedAt" IS NULL AND "splitType" <> 'SETTLEMENT'
      ), targets AS (
        SELECT 'group' AS kind, g.id, g.name, e."createdAt"
        FROM "GroupUser" m
        JOIN "Group" g ON g.id = m."groupId"
        JOIN mine e ON e."groupId" = g.id
        WHERE m."userId" = ${userId} AND g."archivedAt" IS NULL
        UNION ALL
        SELECT 'friend', f.id, f.name, e."createdAt"
        FROM "ExpenseParticipant" me
        JOIN mine e ON e.id = me."expenseId"
        JOIN "ExpenseParticipant" other ON other."expenseId" = e.id AND other."userId" <> me."userId"
        JOIN "Friendship" link ON link."userId" = me."userId" AND link."friendId" = other."userId"
        JOIN "User" f ON f.id = other."userId"
        WHERE me."userId" = ${userId} AND e."groupId" IS NULL AND f."deletedAt" IS NULL
      )
      SELECT kind, id, name FROM targets WHERE trim(name) <> ''
      GROUP BY kind, id, name ORDER BY max("createdAt") DESC, kind, id LIMIT 3
    `;
  }),

  getAllExpenses: protectedProcedure.query(async ({ ctx }) => {
    const expenses = await db.expenseParticipant.findMany({
      where: {
        userId: ctx.session.user.id,
      },
      orderBy: {
        expense: {
          createdAt: 'desc',
        },
      },
      include: {
        expense: {
          include: {
            paidByUser: {
              select: {
                name: true,
                email: true,
                image: true,
                id: true,
              },
            },
            deletedByUser: {
              select: {
                name: true,
                email: true,
                image: true,
                id: true,
              },
            },
            group: { select: { name: true } },
          },
        },
      },
    });

    // `paid` is set on every row of an expense several people paid, yours included, so nothing has
    // to be looked up for the rest (nearly all of them).
    const severalPaid = await withPayers(
      db,
      expenses.filter((row) => null !== row.paid).map((row) => ({ id: row.expenseId })),
    );
    const payers = new Map(severalPaid.map((expense) => [expense.id, expense.payers]));
    const show = await knownPhotosFor(
      ctx.session.user.id,
      expenses.flatMap(({ expense }) => [expense.paidByUser, expense.deletedByUser]),
    );
    return expenses.map((row) => ({
      ...row,
      expense: {
        ...row.expense,
        paidByUser: show(row.expense.paidByUser),
        deletedByUser: show(row.expense.deletedByUser),
        fileKey: null,
        payers: payers.get(row.expenseId) ?? null,
      },
    }));
  }),

  getUploadUrl: protectedProcedure
    .input(z.object({ fileName: z.string(), fileType: z.string(), fileSize: z.number() }))
    .mutation(async ({ input, ctx }) => {
      if (input.fileSize > FILE_SIZE_LIMIT) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'File size limit exceeded' });
      }

      try {
        const { key, url } = await issueReceiptUpload(
          ctx.session.user.id,
          { name: input.fileName, type: input.fileType, size: input.fileSize },
          // Released Android apps declare the original photo's size and type and send a compressed
          // copy, e.g. declare image/heic and send image/jpeg. Once the app declares what it sends,
          // this can go. Until then the file is checked when it is attached (checkReceiptFile) and
          // by the sweep.
          { exactFile: !ctx.isAppSession },
        );
        return { fileUrl: url, key };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        console.error('Error getting upload URL', error);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Error getting upload url' });
      }
    }),

  deleteExpense: protectedProcedure
    .input(z.object({ expenseId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const expenseParticipant = await db.expenseParticipant.findUnique({
        where: {
          expenseId_userId: {
            expenseId: input.expenseId,
            userId: ctx.session.user.id,
          },
        },
      });

      if (!expenseParticipant) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You are not the participant of the expense',
        });
      }

      await deleteExpense(input.expenseId, ctx.session.user.id);
    }),

  /** For anyone who can edit the expense. */
  addExpenseNote: protectedProcedure
    .input(z.object({ expenseId: z.string(), note: z.string().trim().min(1).max(NOTE_MAX_LENGTH) }))
    .mutation(({ input, ctx }) => addExpenseNote(ctx.session.user.id, input.expenseId, input.note)),

  /** Your own note, while you can edit the expense. */
  deleteExpenseNote: protectedProcedure
    .input(z.object({ noteId: z.string() }))
    .mutation(({ input, ctx }) => deleteExpenseNote(ctx.session.user.id, input.noteId)),

  submitFeedback: protectedProcedure.input(submitFeedbackInput).mutation(async ({ input, ctx }) => {
    const { id } = await submitFeedback(
      ctx.session.user,
      input,
      ctx.mobileSessionId ? 'mobile' : 'web',
    );
    return { id };
  }),

  getFriend: protectedProcedure
    .input(z.object({ friendId: z.number(), shortcut: z.boolean().optional() }))
    .query(async ({ input, ctx }) => {
      // A historical balance still allows viewing and settling, not a launcher shortcut.
      if (input.shortcut) {
        return ctx.db.user.findFirst({
          where: {
            id: input.friendId,
            deletedAt: null,
            friendOf: { some: { userId: ctx.session.user.id } },
          },
        });
      }
      const friend = await db.user.findUnique({
        where: {
          id: input.friendId,
          OR: [
            {
              userBalances: {
                // Named again so the lookup uses the key instead of reading every balance
                some: {
                  userId: input.friendId,
                  friendId: ctx.session.user.id,
                },
              },
            },
            {
              friendships: {
                some: {
                  userId: input.friendId,
                  friendId: ctx.session.user.id,
                },
              },
            },
          ],
        },
      });

      return friend;
    }),

  /**
   * The endpoint of the one browser that gets this user's notifications (the last to turn them on),
   * so the others can tell they don't.
   */
  getPushEndpoint: protectedProcedure.query(async ({ ctx }) => {
    const saved = await db.pushNotification.findUnique({ where: { userId: ctx.session.user.id } });
    return saved && getPushEndpoint(saved.subscription);
  }),

  updatePushNotification: protectedProcedure
    .input(
      z.object({
        subscription: z
          .string()
          .max(4000)
          .refine(isValidPushSubscription, 'Invalid push subscription'),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await db.pushNotification.upsert({
        where: {
          userId: ctx.session.user.id,
        },
        create: {
          userId: ctx.session.user.id,
          subscription: input.subscription,
        },
        update: {
          subscription: input.subscription,
        },
      });
    }),

  /**
   * Saves the native app's Expo push token, taking it over if another account had it. It's tied to
   * the app session that sent it, so it goes away when that session ends.
   */
  registerPushToken: protectedProcedure
    .input(
      z.object({
        token: z.string().max(255).refine(isValidExpoPushToken, 'Invalid Expo push token'),
        platform: z.enum(DEVICE_PLATFORMS),
        deviceName: z.string().trim().max(100).nullish(),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      const device = {
        userId: ctx.session.user.id,
        sessionId: ctx.mobileSessionId ?? null,
        platform: input.platform,
        deviceName: input.deviceName ?? null,
      };
      await db.devicePushToken.upsert({
        where: { token: input.token },
        create: { token: input.token, ...device },
        update: device,
      });
    }),

  /** Stops notifications to this device, e.g. before signing out of the app. */
  unregisterPushToken: protectedProcedure
    .input(z.object({ token: z.string().max(255) }))
    .mutation(async ({ input, ctx }) => {
      await db.devicePushToken.deleteMany({
        where: { token: input.token, userId: ctx.session.user.id },
      });
    }),

  deleteFriend: protectedProcedure
    .input(z.object({ friendId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const pausedIds = await runBalanceTransaction(async (tx) => {
        // Rules are locked first, like everywhere else; a failing check below undoes this.
        const friend = await tx.user.findUnique({
          where: { id: input.friendId },
          select: { name: true, email: true },
        });
        const pausedIds = await pauseRulesWith(tx, {
          groupId: null,
          userIds: [ctx.session.user.id, input.friendId],
          reason: `${ctx.session.user.name ?? ctx.session.user.email ?? 'Someone'} and ${friend?.name ?? friend?.email ?? 'someone'} aren't friends anymore`,
        });

        const friendBalances = await tx.balance.findMany({
          where: {
            OR: [
              { userId: ctx.session.user.id, friendId: input.friendId },
              { userId: input.friendId, friendId: ctx.session.user.id },
            ],
            amount: {
              not: 0,
            },
          },
        });

        if (friendBalances.length > 0) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'You have outstanding balances with this friend',
          });
        }

        await tx.balance.deleteMany({
          where: {
            OR: [
              { userId: ctx.session.user.id, friendId: input.friendId },
              { userId: input.friendId, friendId: ctx.session.user.id },
            ],
          },
        });

        return pausedIds;
      });

      await deleteFriendship(ctx.session.user.id, input.friendId);
      pausedIds.forEach((id) => {
        sendRecurringStatusPushNotification(id).catch(console.error);
      });
    }),

  downloadData: protectedProcedure.mutation(async ({ ctx }) => {
    const user = ctx.session.user;

    const friends = await getCompleteFriendsDetails(user.id);
    const groups = await getCompleteGroupDetails(user.id);

    return { friends, groups };
  }),

  importUsersFromSplitWise: protectedProcedure
    .input(
      z.object({
        usersWithBalance: z.array(SplitwiseUserSchema).max(MAX_SPLITWISE_FRIENDS),
        groups: z.array(SplitwiseGroupSchema).max(MAX_SPLITWISE_GROUPS),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await importUserBalanceFromSplitWise(ctx.session.user.id, input.usersWithBalance);
      await importGroupFromSplitwise(ctx.session.user.id, input.groups);
    }),

  /** What deleting the account changes: balances that stay with friends, groups handed over. */
  getDeleteAccountInfo: protectedProcedure.query(({ ctx }) =>
    getAccountDeletionInfo(ctx.session.user.id),
  ),

  /** Emails the one-time code `deleteAccount` needs. */
  requestDeleteAccountCode: protectedProcedure.mutation(({ ctx }) =>
    requestAccountDeletionCode(ctx.session.user.id),
  ),

  /**
   * Deletes the account: name, email and sign-ins go, shared expenses stay for the others. Accounts
   * linked to Apple send a fresh authorization code, so their Apple sign-in can be revoked.
   */
  deleteAccount: protectedProcedure
    .input(
      z.object({
        code: z.string().trim().min(1).max(32),
        appleAuthorizationCode: z.string().min(1).max(1024).optional(),
      }),
    )
    .mutation(({ ctx, input }) => deleteAccount(ctx.session.user.id, input)),

  getWebPushPublicKey: protectedProcedure.query(async ({ ctx }) => {
    return env.WEB_PUSH_PUBLIC_KEY;
  }),

  /** What the web and native apps need from the server config. */
  getAppConfig: protectedProcedure.query(() => ({
    categorySuggestions: !!env.TYPESAFE_API_KEY,
    invitesEnabled: env.ENABLE_SENDING_INVITES,
    storagePublicUrl: receiptBaseUrl(),
    /** "Paid by: multiple people". Always on, but installed apps read it and default to off. */
    multiPayerEnabled: true,
  })),

  getAdConfig: protectedProcedure.query(() => {
    if (env.ADSENSE_DEMO && 'production' !== env.NODE_ENV) {
      return { demo: true } as const;
    }
    if (!env.ADSENSE_CLIENT || !env.ADSENSE_FEED_SLOT || !env.ADSENSE_FEED_LAYOUT_KEY) {
      return null;
    }
    return {
      client: env.ADSENSE_CLIENT,
      slot: env.ADSENSE_FEED_SLOT,
      layoutKey: env.ADSENSE_FEED_LAYOUT_KEY,
    };
  }),
});
