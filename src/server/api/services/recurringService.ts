import {
  Prisma,
  type RecurringExpense,
  type RecurringFrequency,
  RecurringStatus,
  SplitType,
} from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';

import { detachPrivateReceipts } from '~/server/storage';
import {
  type LocalDate,
  RECURRING_FREQUENCIES,
  compareLocalDates,
  fromDbDate,
  getDueAt,
  getFirstOccurrence,
  getLocalDate,
  getNextOccurrence,
  getOccurrenceExpenseDate,
  isValidTimeZone,
  recurrenceInputSchema,
  toDbDate,
} from '~/utils/recurrence';
import { NO_OTHER_PERSON_MESSAGE, isMissingOtherPerson } from '~/utils/splits';
import { getKnownUserIds } from './accessControl';
import { assertGroupNotArchived } from './groupArchiveGuard';
import { runBalanceTransaction } from './balanceTransaction';

export { recurrenceInputSchema };

export type RecurrenceInput = z.infer<typeof recurrenceInputSchema>;

export const ACCOUNT_GONE_REASON = "Someone in this expense doesn't have an account anymore";
export const CREATOR_GONE_REASON = "The person who set it up doesn't have an account anymore";
export const SOURCE_DELETED_REASON = 'The first expense was deleted';
export const LATEST_DELETED_REASON = 'The latest expense was deleted';
/** Archived groups are read-only, so their repeating expenses pause until unarchived. */
export const GROUP_ARCHIVED_REASON = 'The group was archived';
export const NOT_IN_EXPENSE_MESSAGE = 'Only people in this expense can change how it repeats';

type RuleProblem = { status: RecurringStatus; reason: string };

type RuleToCheck = Pick<
  RecurringExpense,
  'id' | 'groupId' | 'createdById' | 'startDate' | 'templateExpenseId' | 'templateUserIds'
>;

const nameOf = (user: { name: string | null; email: string | null } | null | undefined) =>
  user?.name ?? user?.email ?? 'Someone';

const joinNames = (names: string[]) =>
  1 < names.length ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];

const getTemplateUserIds = (expense: {
  paidBy: number;
  expenseParticipants: Array<{ userId: number }>;
}) => [...new Set([expense.paidBy, ...expense.expenseParticipants.map((p) => p.userId)])];

const isSameIds = (a: number[], b: number[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/**
 * Locks the matching rules until the transaction ends, in id order. Every path that changes a rule
 * locks it first, before any expense or balance (as the runner does), so they wait for each other
 * instead of deadlocking. Who may change it is checked only after, against the rule as committed.
 */
const lockRules = async (tx: Prisma.TransactionClient, where: Prisma.Sql) =>
  (
    await tx.$queryRaw<Array<{ id: number }>>`
      SELECT id FROM "RecurringExpense" WHERE ${where} ORDER BY id FOR UPDATE`
  ).map((rule) => rule.id);

/**
 * Locks the rule the expense belongs to, the only one that can copy it next, and returns its id.
 * An expense that doesn't repeat touches no rule at all.
 */
export const lockRuleOfExpense = async (tx: Prisma.TransactionClient, expenseId: string) => {
  const expense = await tx.expense.findUnique({
    where: { id: expenseId },
    select: { recurringId: true },
  });
  if (!expense?.recurringId) {
    return undefined;
  }
  await lockRules(tx, Prisma.sql`id = ${expense.recurringId}`);
  return expense.recurringId;
};

export const lockRulesOfGroup = (tx: Prisma.TransactionClient, groupId: number) =>
  lockRules(tx, Prisma.sql`"groupId" = ${groupId}`);

const lockRulesOfUser = (tx: Prisma.TransactionClient, userId: number) =>
  lockRules(tx, Prisma.sql`"createdById" = ${userId} OR ${userId} = ANY("templateUserIds")`);

/**
 * Every rule removing the account can reach, as one set in id order: the ones they set up or are
 * in, the ones in groups they own (deleted with the group), and the ones with any expense the
 * removal deletes or changes (paid, added, deleted or last edited by them, or with them in it),
 * which includes every template among them. Locked before the account, so the delete never takes
 * a rule lock, or an expense row a rule delete also locks, out of order.
 */
const lockRulesOfAccount = (tx: Prisma.TransactionClient, userId: number) =>
  lockRules(
    tx,
    Prisma.sql`"createdById" = ${userId} OR ${userId} = ANY("templateUserIds")
      OR "groupId" IN (SELECT id FROM "Group" WHERE "userId" = ${userId})
      OR id IN (
        SELECT "recurringId" FROM "Expense"
        WHERE "recurringId" IS NOT NULL AND (
          "paidBy" = ${userId} OR "addedBy" = ${userId} OR "deletedBy" = ${userId}
          OR "updatedBy" = ${userId}
          OR id IN (SELECT "expenseId" FROM "ExpenseParticipant" WHERE "userId" = ${userId})
        )
      )
      OR "templateExpenseId" IN (
        SELECT "expenseId" FROM "ExpenseParticipant" WHERE "userId" = ${userId}
        UNION SELECT id FROM "Expense"
        WHERE "paidBy" = ${userId} OR "addedBy" = ${userId} OR "deletedBy" = ${userId}
          OR "updatedBy" = ${userId}
      )`,
  );

/**
 * Records the expense the rule's next occurrence copies, with everyone in it. Called in the
 * transaction that adds the occurrence (or the expense it was set up on).
 */
export async function setRuleTemplate(
  tx: Prisma.TransactionClient,
  recurringId: number,
  expenseId: string,
) {
  const expense = await tx.expense.findUniqueOrThrow({
    where: { id: expenseId },
    select: { paidBy: true, expenseParticipants: { select: { userId: true } } },
  });
  await tx.recurringExpense.update({
    where: { id: recurringId },
    data: { templateExpenseId: expenseId, templateUserIds: getTemplateUserIds(expense) },
  });
}

/**
 * Why the rule can't go on because someone it recorded has no account anymore, if so. Their rows
 * are gone from the expense with their account, so only the recorded ids still show they were in.
 * A deleted account that was anonymised still has its rows, but counts as gone too.
 */
const getAccountGoneProblem = async (
  tx: Prisma.TransactionClient,
  rule: Pick<RecurringExpense, 'createdById' | 'templateUserIds'>,
): Promise<RuleProblem | undefined> => {
  const ids = [
    ...new Set([...rule.templateUserIds, ...(rule.createdById ? [rule.createdById] : [])]),
  ];
  const existing = new Set(
    (
      await tx.user.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } })
    ).map((u) => u.id),
  );
  if (null === rule.createdById || !existing.has(rule.createdById)) {
    return { status: RecurringStatus.STOPPED, reason: CREATOR_GONE_REASON };
  }
  return rule.templateUserIds.every((id) => existing.has(id))
    ? undefined
    : { status: RecurringStatus.PAUSED, reason: ACCOUNT_GONE_REASON };
};

/**
 * Editing the occurrence a rule copies changes who is in its next ones, in the same transaction
 * (the rule is locked by then). If someone it recorded has no account anymore, the record is kept
 * as it is and the rule pauses (or stops, without its creator) instead: the edit must not make it
 * go on without them. Returns the rules that paused or stopped, whose creators should be told.
 */
export async function syncRuleTemplate(
  tx: Prisma.TransactionClient,
  expenseId: string,
  recurringId: number | undefined,
) {
  if (undefined === recurringId) {
    return [];
  }

  const rules = await tx.recurringExpense.findMany({
    where: { id: recurringId, templateExpenseId: expenseId },
  });
  const changedIds: number[] = [];
  for (const rule of rules) {
    const problem = await getAccountGoneProblem(tx, rule);
    if (!problem) {
      await setRuleTemplate(tx, rule.id, expenseId);
      continue;
    }

    if (RecurringStatus.STOPPED === rule.status) {
      continue;
    }
    await tx.recurringExpense.update({
      where: { id: rule.id },
      data: { status: problem.status, statusReason: problem.reason },
    });
    if (RecurringStatus.ACTIVE === rule.status || problem.status !== rule.status) {
      changedIds.push(rule.id);
    }
  }
  return changedIds;
}

/** The latest date the rule has an occurrence for, deleted ones included. */
const getLatestOccurrenceDate = async (tx: Prisma.TransactionClient, rule: RecurringExpense) => {
  const latest = await tx.expense.findFirst({
    where: { recurringId: rule.id },
    orderBy: { occurrenceDate: 'desc' },
    select: { occurrenceDate: true },
  });
  return fromDbDate(latest?.occurrenceDate ?? rule.startDate);
};

/**
 * The expense the rule was set up on, deleted or not. Usually on its start date, but one that was
 * scheduled can be added on a later date of the schedule (paused over its date, or downtime).
 */
const getFirstExpense = (tx: Prisma.TransactionClient, recurringId: number) =>
  tx.expense.findFirst({
    where: { recurringId },
    orderBy: { occurrenceDate: 'asc' },
    select: { id: true, deletedAt: true, source: true },
  });

const getRuleTemplate = (tx: Prisma.TransactionClient, templateExpenseId: string) =>
  tx.expense.findUnique({
    where: { id: templateExpenseId },
    include: {
      expenseParticipants: { include: { user: { select: { name: true, email: true } } } },
    },
  });

type Template = NonNullable<Awaited<ReturnType<typeof getRuleTemplate>>>;

/**
 * Whether the rule can add its next occurrence, and the occurrence it copies: exactly the one it
 * recorded, never an older one. Rules that can't are paused (or stopped, once their first expense
 * is deleted or their creator's account is gone) instead of adding a wrong expense.
 */
export async function checkRule(
  tx: Prisma.TransactionClient,
  rule: RuleToCheck,
): Promise<
  { template: Template; createdById: number; problem?: undefined } | { problem: RuleProblem }
> {
  const paused = (reason: string) => ({ problem: { status: RecurringStatus.PAUSED, reason } });
  const stopped = (reason: string) => ({ problem: { status: RecurringStatus.STOPPED, reason } });

  if (null === rule.createdById) {
    return stopped(CREATOR_GONE_REASON);
  }

  const source = await getFirstExpense(tx, rule.id);
  if (source?.deletedAt) {
    return stopped(SOURCE_DELETED_REASON);
  }

  // Expenses are only ever removed for good with the account of the person who paid them.
  const template = rule.templateExpenseId
    ? await getRuleTemplate(tx, rule.templateExpenseId)
    : null;
  if (!template || !rule.templateUserIds.length) {
    return paused(ACCOUNT_GONE_REASON);
  }
  if (template.deletedAt) {
    return paused(LATEST_DELETED_REASON);
  }

  // Everyone recorded must still have an account and their row in the expense, also with a zero
  // share. Each saved expense adds up to zero and has the payer's own row.
  const userIds = rule.templateUserIds;
  const existing = await tx.user.count({ where: { id: { in: userIds }, deletedAt: null } });
  const total = template.expenseParticipants.reduce((sum, p) => sum + p.amount, 0);
  if (
    existing !== userIds.length ||
    !isSameIds(getTemplateUserIds(template), userIds) ||
    0 !== total ||
    !template.expenseParticipants.some((p) => p.userId === template.paidBy)
  ) {
    return paused(ACCOUNT_GONE_REASON);
  }

  if (SplitType.SETTLEMENT === template.splitType) {
    return paused("Payments can't repeat");
  }

  // As when saving one in the app. One added through the public API may be of just one person.
  if (source && null === source.source && isMissingOtherPerson(rule.groupId, userIds)) {
    return paused(NO_OTHER_PERSON_MESSAGE);
  }

  // Saving one is refused; this only guards against copying one as a single-payer expense.
  if (template.expenseParticipants.some((p) => null !== p.paid)) {
    return paused("Expenses paid by several people can't repeat yet");
  }

  const creatorId = rule.createdById;
  const names = new Map(template.expenseParticipants.map((p) => [p.userId, nameOf(p.user)]));
  const creator = await tx.user.findUnique({
    where: { id: creatorId },
    select: { name: true, email: true },
  });
  if (!creator) {
    return stopped(CREATOR_GONE_REASON);
  }
  names.set(creatorId, nameOf(creator));

  if (null !== rule.groupId) {
    const group = await tx.group.findUnique({
      where: { id: rule.groupId },
      select: { archivedAt: true },
    });
    if (group?.archivedAt) {
      return paused(GROUP_ARCHIVED_REASON);
    }
    const members = await tx.groupUser.findMany({
      where: { groupId: rule.groupId, userId: { in: [...userIds, creatorId] } },
      select: { userId: true },
    });
    const memberIds = new Set(members.map((member) => member.userId));
    const gone = [...new Set([...userIds, creatorId])].filter((id) => !memberIds.has(id));
    if (gone.length) {
      return paused(`${joinNames(gone.map((id) => names.get(id) ?? 'Someone'))} left the group`);
    }
    return { template, createdById: creatorId };
  }

  // Without a group, it is added by its creator, who has to be part of it like for any expense.
  if (!userIds.includes(creatorId)) {
    return paused(`${names.get(creatorId)} isn't part of this expense anymore`);
  }
  const known = await getKnownUserIds(creatorId, userIds);
  const unknown = userIds.filter((id) => !known.has(id));
  if (unknown.length) {
    return paused(
      `${names.get(creatorId)} and ${joinNames(unknown.map((id) => names.get(id) ?? 'Someone'))} aren't friends anymore`,
    );
  }

  return { template, createdById: creatorId };
}

const toPointer = (next: LocalDate, timezone: string) => ({
  nextOccurrenceDate: toDbDate(next),
  nextOccurrenceAt: getDueAt(next, timezone),
});

/** When the rule's next occurrence is due, after its latest one and not before today. */
const getNextPointer = async (
  tx: Prisma.TransactionClient,
  rule: RecurringExpense,
  frequency: RecurringFrequency,
  now: Date,
) => {
  const next = getNextOccurrence(
    frequency,
    fromDbDate(rule.startDate),
    await getLatestOccurrenceDate(tx, rule),
    getLocalDate(now, rule.timezone),
  );
  return toPointer(next, rule.timezone);
};

/**
 * When a rule whose first expense is still scheduled adds it, once resumed: on its date, or if that
 * passed while paused, on the next one, which the expense moves to.
 */
const resumeScheduled = async (
  tx: Prisma.TransactionClient,
  rule: RecurringExpense,
  expenseId: string,
  now: Date,
) => {
  const planned = fromDbDate(rule.nextOccurrenceDate);
  const today = getLocalDate(now, rule.timezone);
  if (0 <= compareLocalDates(planned, today)) {
    return toPointer(planned, rule.timezone);
  }

  const next = getNextOccurrence(rule.frequency, fromDbDate(rule.startDate), planned, today);
  await tx.expense.update({
    where: { id: expenseId },
    data: {
      occurrenceDate: toDbDate(next),
      expenseDate: getOccurrenceExpenseDate(next, rule.timezone),
    },
  });
  return toPointer(next, rule.timezone);
};

/**
 * After an edit: moving a scheduled expense to another date moves the start of its rule with it.
 * Returns whether that date has come, so the expense should be added now. One whose rule stopped
 * has no runner to add it anymore, so any edit that leaves it on a date that has come does.
 */
export async function moveScheduledStart(
  tx: Prisma.TransactionClient,
  expenseId: string,
  now = new Date(),
) {
  const expense = await tx.expense.findUnique({
    where: { id: expenseId },
    include: { recurring: true },
  });
  if (!expense?.scheduled) {
    return false;
  }

  const rule = expense.recurring;
  const timezone = rule?.timezone ?? 'UTC';
  const start = getLocalDate(expense.expenseDate, timezone);
  const today = getLocalDate(now, timezone);
  const hasCome = 0 >= compareLocalDates(start, today);
  if (!rule || RecurringStatus.STOPPED === rule.status) {
    return hasCome;
  }

  const startDate = toDbDate(start);
  if (startDate.getTime() === expense.occurrenceDate?.getTime()) {
    return false;
  }

  const next = getFirstOccurrence(rule.frequency, start, today);
  await tx.recurringExpense.update({
    where: { id: rule.id },
    data: { startDate, ...toPointer(next, rule.timezone) },
  });
  await tx.expense.update({ where: { id: expenseId }, data: { occurrenceDate: startDate } });
  return hasCome;
}

/**
 * Starts repeating an expense, in the transaction that saves it. The add itself checks the payer,
 * participants and group. Returns what the expense is saved with to belong to the rule.
 *
 * A new expense (`isNew`) dated after today is `scheduled`: the runner adds it on its date, as the
 * rule's first occurrence. Otherwise the rule goes on from the next date after the expense's own.
 */
export async function createRecurringRule(
  tx: Prisma.TransactionClient,
  expense: { groupId: number | null; expenseDate: Date; splitType: SplitType },
  recurrence: RecurrenceInput,
  createdById: number,
  { isNew = false, now = new Date() }: { isNew?: boolean; now?: Date } = {},
) {
  if (!isValidTimeZone(recurrence.timezone)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unknown time zone' });
  }
  if (SplitType.SETTLEMENT === expense.splitType) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: "Payments can't repeat" });
  }

  const start = getLocalDate(expense.expenseDate, recurrence.timezone);
  const today = getLocalDate(now, recurrence.timezone);
  const scheduled = isNew && 0 < compareLocalDates(start, today);
  const next = scheduled ? start : getNextOccurrence(recurrence.frequency, start, start, today);
  const rule = await tx.recurringExpense.create({
    data: {
      frequency: recurrence.frequency,
      timezone: recurrence.timezone,
      startDate: toDbDate(start),
      ...toPointer(next, recurrence.timezone),
      groupId: expense.groupId,
      createdById,
    },
  });
  return { recurringId: rule.id, occurrenceDate: rule.startDate, scheduled };
}

/**
 * Whether an edit asks to change how the expense repeats, after checking the caller may. Call it
 * in the edit's transaction once its rule is locked (`lockRuleOfExpense`) and before the edit,
 * so it sees the rule as committed and as it was before this edit.
 *
 * A rule keeps the time zone it was set up in, so only starting, stopping or changing the frequency
 * is a change. Asking for what it already is changes nothing and never fails, so anyone who may
 * edit an old occurrence still can. A rule can be changed from any of its occurrences, but only by
 * who may manage it (see `canManageRule`), exactly as through the recurring API.
 */
export async function assertCanChangeRecurrence(
  tx: Prisma.TransactionClient,
  expenseId: string,
  recurrence: RecurrenceInput | null,
  userId: number,
) {
  const expense = await tx.expense.findUnique({
    where: { id: expenseId },
    include: { recurring: true },
  });
  // A stopped rule is history only. Repeating one of its expenses starts a new rule.
  const rule =
    expense?.recurring && RecurringStatus.STOPPED !== expense.recurring.status
      ? expense.recurring
      : null;

  const isChange = rule
    ? !recurrence || recurrence.frequency !== rule.frequency
    : null !== recurrence;
  if (!isChange) {
    return false;
  }

  if (rule && !(await canManageRule(tx, userId, rule))) {
    throw new TRPCError({ code: 'FORBIDDEN', message: NOT_IN_EXPENSE_MESSAGE });
  }
  return true;
}

/**
 * Sets how a saved expense repeats, in the transaction that saves it, once
 * `assertCanChangeRecurrence` allowed it. A new rule starts from the expense's date, copies it,
 * and adds its first occurrence on the next date of the schedule from today on. Changing the
 * frequency keeps the rule (and whether it is paused); `null` removes it, keeping the expenses it
 * added.
 */
export async function setExpenseRecurrence(
  tx: Prisma.TransactionClient,
  expenseId: string,
  recurrence: RecurrenceInput | null,
  userId: number,
  now = new Date(),
) {
  const expense = await tx.expense.findUniqueOrThrow({
    where: { id: expenseId },
    include: { recurring: true },
  });
  const rule =
    expense.recurring && RecurringStatus.STOPPED !== expense.recurring.status
      ? expense.recurring
      : null;

  if (!recurrence) {
    if (rule) {
      await tx.recurringExpense.delete({ where: { id: rule.id } });
    }
    return;
  }

  if (rule) {
    if (rule.frequency === recurrence.frequency) {
      return;
    }

    await tx.recurringExpense.update({
      where: { id: rule.id },
      data: {
        frequency: recurrence.frequency,
        // A first expense still to come keeps its date
        ...(expense.scheduled ? {} : await getNextPointer(tx, rule, recurrence.frequency, now)),
      },
    });
    return;
  }

  const { recurringId, occurrenceDate } = await createRecurringRule(
    tx,
    expense,
    recurrence,
    userId,
    { now },
  );
  await tx.expense.update({ where: { id: expenseId }, data: { recurringId, occurrenceDate } });
  await setRuleTemplate(tx, recurringId, expenseId);

  // A saved expense may be older than today's checks, e.g. without the payer's own row.
  const check = await checkRule(
    tx,
    await tx.recurringExpense.findUniqueOrThrow({ where: { id: recurringId } }),
  );
  if (check.problem) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: check.problem.reason });
  }
}

/**
 * Deleting an occurrence by hand: the expense a rule was set up on stops it, the one it copies
 * next pauses it (it never goes back to an older one). Others just stay deleted. Returns the rule
 * whose creator should be told, if any.
 */
export async function onOccurrenceDeleted(
  tx: Prisma.TransactionClient,
  expense: { id: string; recurringId: number | null; occurrenceDate: Date | null },
) {
  if (null === expense.recurringId || null === expense.occurrenceDate) {
    return undefined;
  }

  const first = await getFirstExpense(tx, expense.recurringId);
  const changed =
    first?.id === expense.id
      ? await tx.recurringExpense.updateMany({
          where: { id: expense.recurringId, status: { not: RecurringStatus.STOPPED } },
          data: { status: RecurringStatus.STOPPED, statusReason: SOURCE_DELETED_REASON },
        })
      : await tx.recurringExpense.updateMany({
          where: {
            id: expense.recurringId,
            templateExpenseId: expense.id,
            status: RecurringStatus.ACTIVE,
          },
          data: { status: RecurringStatus.PAUSED, statusReason: LATEST_DELETED_REASON },
        });
  return changed.count ? expense.recurringId : undefined;
}

/**
 * Pauses the active rules whose next occurrence includes all of `userIds`, e.g. when one of them
 * leaves the group. Returns the ids of the rules paused, whose creators should be told.
 */
export async function pauseRulesWith(
  tx: Prisma.TransactionClient,
  { groupId, userIds, reason }: { groupId: number | null; userIds: number[]; reason: string },
) {
  // Paused ones too, so one being resumed meanwhile either waits for this or is seen resumed.
  const lockedIds = await lockRules(
    tx,
    Prisma.sql`${null === groupId ? Prisma.sql`"groupId" IS NULL` : Prisma.sql`"groupId" = ${groupId}`}
      AND "templateUserIds" @> ${userIds}::integer[]`,
  );
  const rules = await tx.recurringExpense.findMany({
    where: { id: { in: lockedIds }, status: RecurringStatus.ACTIVE },
    select: { id: true },
  });
  await tx.recurringExpense.updateMany({
    where: { id: { in: rules.map((rule) => rule.id) } },
    data: { status: RecurringStatus.PAUSED, statusReason: reason },
  });
  return rules.map((rule) => rule.id);
}

/**
 * Before an account is removed, in the same transaction: rules it set up stop, and rules it is
 * part of pause. Removing it would otherwise delete expenses it paid and its rows in others, and
 * the rule must not quietly go on without them. A scheduled expense of a rule that stops would
 * never be added, so it is deleted, as when someone stops the rule. Returns the paused rules,
 * whose creators should be told.
 */
export async function prepareAccountDeletion(tx: Prisma.TransactionClient, userId: number) {
  const lockedIds = await lockRulesOfUser(tx, userId);
  await tx.recurringExpense.updateMany({
    where: {
      id: { in: lockedIds },
      createdById: userId,
      status: { not: RecurringStatus.STOPPED },
    },
    data: { status: RecurringStatus.STOPPED, statusReason: CREATOR_GONE_REASON },
  });
  // It never moved a balance, so there is nothing to take back
  await tx.expense.updateMany({
    where: { recurring: { createdById: userId }, scheduled: true, deletedAt: null },
    data: { deletedAt: new Date(), deletedBy: userId },
  });
  const rules = await tx.recurringExpense.findMany({
    where: {
      id: { in: lockedIds },
      status: RecurringStatus.ACTIVE,
      templateUserIds: { has: userId },
    },
    select: { id: true },
  });
  await tx.recurringExpense.updateMany({
    where: { id: { in: rules.map((rule) => rule.id) } },
    data: { status: RecurringStatus.PAUSED, statusReason: ACCOUNT_GONE_REASON },
  });
  return rules.map((rule) => rule.id);
}

/**
 * Locks what removing or anonymising the account touches and stops or pauses its rules, in the
 * transaction that does it. `otherUserIds` are accounts the removal needs to stay as they are
 * until it commits (e.g. who its groups pass to); they are locked against their own removal.
 * Returns the paused rules, whose creators should be told.
 */
export async function lockAndPrepareAccountRemoval(
  tx: Prisma.TransactionClient,
  userId: number,
  otherUserIds: number[] = [],
) {
  // Every rule it can reach, then the account, then their rules again. An edit adding them to a
  // rule either committed before the account was locked, and the second look finds it, or can't
  // add them.
  await lockRulesOfAccount(tx, userId);
  // The accounts in id order, so two removals that each need the other's account wait for each
  // other instead of deadlocking
  const userIds = [...new Set([userId, ...otherUserIds])].sort((a, b) => a - b);
  for (const id of userIds) {
    await (id === userId
      ? tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`
      : tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR SHARE`);
  }
  return prepareAccountDeletion(tx, userId);
}

/**
 * Removes an account, pausing or stopping its recurring expenses first. Returns the paused rules
 * and the ones deleted with the groups they owned, whose creators should be told once committed.
 */
export async function deleteUserAccount(userId: number) {
  // Retried on a conflict like any balance change, as it deletes expenses and balances too.
  return runBalanceTransaction(async (tx) => {
    const pausedIds = await lockAndPrepareAccountRemoval(tx, userId);
    const groups = await tx.group.findMany({
      where: { userId },
      select: {
        name: true,
        recurringExpenses: {
          where: { status: { not: RecurringStatus.STOPPED }, createdById: { not: userId } },
          select: {
            createdById: true,
            occurrences: { orderBy: { occurrenceDate: 'desc' }, take: 1, select: { name: true } },
          },
        },
      },
    });
    // No foreign key to cascade from, see UserPlatformDay
    await tx.userPlatformDay.deleteMany({ where: { userId } });
    await detachPrivateReceipts(tx, userId);
    const user = await tx.user.delete({ where: { id: userId } });
    return { user, pausedIds, deletedGroups: groups };
  });
}

/**
 * Locks the rule and returns it as committed, if the caller may pause, resume or delete it: they
 * are in the occurrence it copies next (and still in its group). Checked after the lock, so a
 * change that was waiting for it (e.g. an edit taking them out) is always seen.
 */
const lockManageableRule = async (
  tx: Prisma.TransactionClient,
  callerId: number,
  ruleId: number,
) => {
  await lockRules(tx, Prisma.sql`id = ${ruleId}`);
  const rule = await tx.recurringExpense.findUnique({ where: { id: ruleId } });
  if (!rule) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Recurring expense not found' });
  }
  if (!(await canManageRule(tx, callerId, rule))) {
    throw new TRPCError({ code: 'FORBIDDEN', message: NOT_IN_EXPENSE_MESSAGE });
  }
  // Archived groups are read-only: their rules aren't paused, resumed or deleted (deleting one
  // unlinks its expenses), so a rule keeps the reason it was paused for. Rule, then group, like
  // archiving.
  await assertGroupNotArchived(tx, rule.groupId);
  return rule;
};

export async function canManageRule(
  client: Prisma.TransactionClient,
  callerId: number,
  rule: Pick<RecurringExpense, 'groupId' | 'createdById' | 'templateUserIds'>,
) {
  const isInExpense = rule.templateUserIds.length
    ? rule.templateUserIds.includes(callerId)
    : rule.createdById === callerId;
  if (!isInExpense) {
    return false;
  }

  if (null === rule.groupId) {
    return true;
  }

  return !!(await client.groupUser.findUnique({
    where: { groupId_userId: { groupId: rule.groupId, userId: callerId } },
  }));
}
/** Pauses or resumes a rule. Resuming adds nothing for the dates missed while paused. */
export async function setRulePaused(
  ruleId: number,
  paused: boolean,
  callerId: number,
  now = new Date(),
) {
  return runBalanceTransaction(async (tx) => {
    // Also waits for a runner or an edit working on this rule, so they never interleave.
    const rule = await lockManageableRule(tx, callerId, ruleId);

    if (RecurringStatus.STOPPED === rule.status) {
      throw new TRPCError({
        code: 'BAD_REQUEST',
        message: rule.statusReason ?? 'This has stopped',
      });
    }

    if (paused) {
      const caller = await tx.user.findUnique({
        where: { id: callerId },
        select: { name: true, email: true },
      });
      return tx.recurringExpense.update({
        where: { id: ruleId },
        data: { status: RecurringStatus.PAUSED, statusReason: `Paused by ${nameOf(caller)}` },
      });
    }

    const check = await checkRule(tx, rule);
    if (check.problem) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: check.problem.reason });
    }

    return tx.recurringExpense.update({
      where: { id: ruleId },
      data: {
        status: RecurringStatus.ACTIVE,
        statusReason: null,
        ...(check.template.scheduled
          ? await resumeScheduled(tx, rule, check.template.id, now)
          : await getNextPointer(tx, rule, rule.frequency, now)),
      },
    });
  });
}

/** Stops repeating for good. The expenses it added stay; one still scheduled is never added. */
export async function deleteRule(ruleId: number, callerId: number) {
  // Retried on a conflict: removing the rule also unlinks each of its expenses.
  await runBalanceTransaction(async (tx) => {
    await lockManageableRule(tx, callerId, ruleId);
    await tx.expense.updateMany({
      where: { recurringId: ruleId, scheduled: true, deletedAt: null },
      data: { deletedAt: new Date(), deletedBy: callerId },
    });
    await tx.recurringExpense.delete({ where: { id: ruleId } });
  });
}
