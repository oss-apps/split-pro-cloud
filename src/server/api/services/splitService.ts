import { RecurringStatus, SplitType, type Prisma, type User } from '@prisma/client';
import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';
import { db } from '~/server/db';
import { createGroupWithArt, liveLookup, matchArt } from '~/server/groupArt';
import { checkReceiptFile, receiptForSave, receiptKey } from '~/server/storage';
import { type SplitwiseGroup, type SplitwiseUser } from '~/types';
import {
  type PayerInput,
  type StoredParticipant,
  MULTI_PAYER_FEATURE,
  MULTI_PAYER_UPDATE_MESSAGE,
  getStoredPayers,
  isMultiPayer,
  normalizePayers,
  toStoredParticipants,
} from '~/utils/multiPayer';
import { getBalanceRows } from '~/utils/expenseFlows';
import { toFixedNumber, toInteger } from '~/utils/numbers';
import {
  InvalidExpenseError,
  NO_OTHER_PERSON_MESSAGE,
  assertGroupSettlement,
  isMissingOtherPerson,
} from '~/utils/splits';
import { captureSettlementAllocations, restoreSettlementAllocations } from './balanceProjection';
import { runBalanceTransaction } from './balanceTransaction';
import { assertGroupNotArchived } from './groupArchiveGuard';
import {
  sendExpensePushNotification,
  sendRecurringStatusPushNotification,
} from './notificationService';
import {
  type RecurrenceInput,
  assertCanChangeRecurrence,
  createRecurringRule,
  lockRuleOfExpense,
  moveScheduledStart,
  onOccurrenceDeleted,
  setExpenseRecurrence,
  setRuleTemplate,
  syncRuleTemplate,
} from './recurringService';

export type ExpenseInput = {
  paidBy: number;
  name: string;
  category: string;
  amount: number;
  splitType: SplitType;
  currency: string;
  participants: { userId: number; amount: number }[];
  currentUserId: number;
  expenseDate: Date;
  fileKey?: string;
  /** Who paid how much, for an expense paid by several people. Omitted: `paidBy` paid it all. */
  payers?: PayerInput[];
  /** Whether the client can show and edit expenses paid by several people. */
  supportsMultiPayer?: boolean;
  /** Where a new expense came from, when not the app. */
  source?: ExpenseWriteExtras['source'];
  allowOnePerson?: ExpenseWriteExtras['allowOnePerson'];
};

/**
 * For writes from the public API: where the expense came from (new expenses only), and work to do
 * in the same transaction once the change is made, e.g. recording an idempotent result, so it
 * commits (or rolls back) with the expense.
 */
export type ExpenseWriteExtras = {
  source?: { source: string; sourceName: string | null };
  /**
   * Accepts an expense outside a group with only one person. Refused by default: in the app it means
   * the last friend was removed by accident. API clients list who is in it, and some use it to log
   * expenses of their own.
   */
  allowOnePerson?: boolean;
  inTransaction?: (tx: Prisma.TransactionClient, expenseId: string) => Promise<void>;
  /**
   * Edits only: the expense's `updatedAt` when the caller read it. If it changed since, the edit
   * is refused (CONFLICT), so a change computed from an old version never overwrites a newer one.
   */
  expectedUpdatedAt?: Date;
};

export const EXPENSE_CHANGED_MESSAGE =
  'This expense was changed by someone else since it was read. Read it again and resend the change.';

/** Multi-payer options of the API, passed through to the service. */
export type MultiPayerOptions = Pick<ExpenseInput, 'payers' | 'supportsMultiPayer'>;

/** The multi-payer options of an API request: its payers and what the client supports. */
export const getMultiPayerOptions = (
  input: { payers?: PayerInput[] },
  ctx: { clientFeatures?: string[] },
): MultiPayerOptions => ({
  payers: input.payers,
  supportsMultiPayer: ctx.clientFeatures?.includes(MULTI_PAYER_FEATURE) ?? false,
});

const SETTLEMENT_ALLOCATION_VERSION = 1;

const toBadRequest = <T>(validate: () => T) => {
  try {
    return validate();
  } catch (error) {
    if (error instanceof InvalidExpenseError) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: error.message });
    }
    throw error;
  }
};

/** The payers sent with an expense, in cents, or null when one person paid it all. */
const getInputPayers = (input: ExpenseInput) =>
  toBadRequest(() =>
    normalizePayers(
      input.amount,
      input.paidBy,
      input.participants.map((participant) => participant.userId),
      input.payers,
    ),
  );

const getBalancedParticipants = (groupId: number | null, input: ExpenseInput) =>
  toBadRequest(() => {
    // Personal settlements keep accepting any sign and are normalized below. Group settlements are
    // new, so they must already have the canonical shape.
    if (null !== groupId && SplitType.SETTLEMENT === input.splitType) {
      assertGroupSettlement(input.amount, input.paidBy, input.participants);
    }

    const payers = getInputPayers(input);
    if (payers && !input.supportsMultiPayer) {
      throw new InvalidExpenseError(MULTI_PAYER_UPDATE_MESSAGE);
    }

    const participants = toStoredParticipants({
      amount: input.amount,
      paidBy: input.paidBy,
      participants: input.participants,
      payers,
      splitType: input.splitType,
    });
    if (!input.allowOnePerson && isMissingOtherPerson(groupId, participants)) {
      throw new InvalidExpenseError(NO_OTHER_PERSON_MESSAGE);
    }
    return participants;
  });

const REPEATING_MULTI_PAYER_MESSAGE = 'Repeating expenses can only have one payer for now';

const isStoredMultiPayer = async (tx: Prisma.TransactionClient, expenseId: string) =>
  0 < (await tx.expenseParticipant.count({ where: { expenseId, paid: { not: null } } }));

/**
 * Applies (direction 1) or reverts (direction -1) an expense on the precomputed balances.
 * Each pair is written as a mirrored row on both sides so `Balance` and `GroupBalance` stay
 * antisymmetric. All rows of a table go in one statement, so a save takes about as long for 50
 * people as for 2. A pair can't appear twice: an expense has each person once.
 */
const updateBalances = async (
  tx: Prisma.TransactionClient,
  {
    groupId,
    paidBy,
    currency,
    participants,
  }: {
    groupId: number | null;
    paidBy: number;
    currency: string;
    participants: StoredParticipant[];
  },
  direction: 1 | -1,
) => {
  const rows = getBalanceRows({ paidBy, expenseParticipants: participants }, direction);
  if (!rows.length) {
    return;
  }
  const userIds = rows.map((row) => row.userId);
  const friendIds = rows.map((row) => row.friendId);
  const amounts = rows.map((row) => row.amount);
  // Written as UTC whatever the session's time zone is, like Prisma does.
  const now = new Date();

  await tx.$executeRaw`
    INSERT INTO "Balance" ("userId", currency, "friendId", amount, "createdAt", "updatedAt")
    SELECT r."userId", ${currency}, r."friendId", r.amount,
      ${now}::timestamptz AT TIME ZONE 'UTC', ${now}::timestamptz AT TIME ZONE 'UTC'
    FROM unnest(${userIds}::int[], ${friendIds}::int[], ${amounts}::int[])
      AS r("userId", "friendId", amount)
    ON CONFLICT ("userId", currency, "friendId") DO UPDATE SET
      amount = "Balance".amount + EXCLUDED.amount,
      "updatedAt" = EXCLUDED."updatedAt"`;

  if (null === groupId) {
    return;
  }

  await tx.$executeRaw`
    INSERT INTO "GroupBalance" ("groupId", currency, "userId", "firendId", amount, "updatedAt")
    SELECT ${groupId}, ${currency}, r."userId", r."friendId", r.amount,
      ${now}::timestamptz AT TIME ZONE 'UTC'
    FROM unnest(${userIds}::int[], ${friendIds}::int[], ${amounts}::int[])
      AS r("userId", "friendId", amount)
    ON CONFLICT ("groupId", currency, "firendId", "userId") DO UPDATE SET
      amount = "GroupBalance".amount + EXCLUDED.amount,
      "updatedAt" = EXCLUDED."updatedAt"`;
};

/**
 * Whether an edit leaves the money exactly as it is. A client that can't handle several payers
 * sends none, which means "unchanged" there; a client that can always sends them, so sending none
 * means one person paid it all.
 */
const hasSameFinancialEffect = (
  expense: {
    amount: number;
    currency: string;
    paidBy: number;
    splitType: SplitType;
    expenseParticipants: StoredParticipant[];
  },
  input: ExpenseInput,
) => {
  const participants = input.participants.map((participant) => ({
    userId: participant.userId,
    amount: toInteger(participant.amount),
  }));

  if (true === input.supportsMultiPayer || undefined !== input.payers) {
    let inputPayers;
    try {
      inputPayers = getInputPayers(input);
    } catch {
      // Invalid payers are reported by the full validation of the edit.
      return false;
    }
    const storedPayers = getStoredPayers(expense.expenseParticipants);
    if (JSON.stringify(inputPayers) !== JSON.stringify(storedPayers)) {
      return false;
    }
  }

  if (
    expense.amount !== toInteger(input.amount) ||
    expense.currency !== input.currency ||
    expense.paidBy !== input.paidBy ||
    expense.splitType !== input.splitType ||
    expense.expenseParticipants.length !== participants.length
  ) {
    return false;
  }

  const oldAmounts = new Map(
    expense.expenseParticipants.map((participant) => [participant.userId, participant.amount]),
  );
  return participants.every(
    (participant) => oldAmounts.get(participant.userId) === participant.amount,
  );
};

export async function joinGroup(userId: number, publicGroupId: string) {
  const group = await db.group.findUnique({
    where: {
      publicId: publicGroupId,
    },
  });

  if (!group) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
  }

  const { count } = await db.$transaction(async (tx) => {
    await assertGroupNotArchived(tx, group.id);
    return tx.groupUser.createMany({
      data: [{ groupId: group.id, userId }],
      skipDuplicates: true,
    });
  });

  return { ...group, joined: 0 < count };
}

/**
 * Adds an expense and applies it to the balances, inside a balance transaction. Recurring
 * occurrences are added through here too, so they change balances exactly like a manual add.
 * One that is `scheduled` is only saved: `addScheduledExpense` applies it on its date.
 * Send the notification once the transaction has committed.
 */
export const insertExpense = async (
  tx: Prisma.TransactionClient,
  groupId: number | null,
  input: ExpenseInput,
  occurrence?: { recurringId: number; occurrenceDate: Date; scheduled?: boolean },
) => {
  await assertGroupNotArchived(tx, groupId);
  const participants = getBalancedParticipants(groupId, input);
  if (occurrence && isMultiPayer(participants)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: REPEATING_MULTI_PAYER_MESSAGE });
  }
  // Only personal settlements clear group balances, so only they track allocations.
  const tracksAllocations = SplitType.SETTLEMENT === input.splitType && null === groupId;

  const expense = await tx.expense.create({
    data: {
      groupId,
      paidBy: input.paidBy,
      name: input.name,
      category: input.category,
      amount: toInteger(input.amount),
      splitType: input.splitType,
      currency: input.currency,
      expenseParticipants: { create: participants },
      fileKey: receiptForSave(input.currentUserId, input.fileKey),
      addedBy: input.currentUserId,
      expenseDate: input.expenseDate,
      settlementAllocationVersion: tracksAllocations ? SETTLEMENT_ALLOCATION_VERSION : null,
      recurringId: occurrence?.recurringId,
      occurrenceDate: occurrence?.occurrenceDate,
      scheduled: occurrence?.scheduled,
      source: input.source?.source,
      sourceName: input.source?.sourceName,
    },
  });

  if (expense.scheduled) {
    return expense;
  }

  await updateBalances(
    tx,
    { groupId, paidBy: input.paidBy, currency: input.currency, participants },
    1,
  );

  // A personal settlement that clears a pair also clears their group balances, and records
  // what it cleared so editing or deleting the settlement can put it back.
  if (tracksAllocations) {
    await captureSettlementAllocations(
      tx,
      expense.id,
      input.paidBy,
      participants.map((participant) => participant.userId),
      input.currency,
    );
  }

  return expense;
};

/**
 * Adds a scheduled expense for real: from now on it counts in balances, lists and totals, as if it
 * was just added. Only ever once, as only a scheduled one is added. Lock its rule first.
 */
export const addScheduledExpense = async (
  tx: Prisma.TransactionClient,
  expenseId: string,
  occurrence?: { occurrenceDate: Date; expenseDate: Date },
) => {
  const { count } = await tx.expense.updateMany({
    where: { id: expenseId, scheduled: true, deletedAt: null },
    data: { ...occurrence, scheduled: false, createdAt: new Date(), updatedBy: null },
  });
  if (0 === count) {
    throw new Error('Not a scheduled expense');
  }

  const expense = await tx.expense.findUniqueOrThrow({
    where: { id: expenseId },
    include: { expenseParticipants: true },
  });
  await updateBalances(tx, { ...expense, participants: expense.expenseParticipants }, 1);
  return expense;
};

const createExpense = async (
  groupId: number | null,
  input: ExpenseInput,
  recurrence?: RecurrenceInput,
  inTransaction?: ExpenseWriteExtras['inTransaction'],
) => {
  await checkReceiptFile(input.currentUserId, input.fileKey);
  const expense = await runBalanceTransaction(async (tx) => {
    const occurrence = recurrence
      ? await createRecurringRule(
          tx,
          { groupId, expenseDate: input.expenseDate, splitType: input.splitType },
          recurrence,
          input.currentUserId,
          { isNew: true },
        )
      : undefined;
    const expense = await insertExpense(tx, groupId, input, occurrence);
    if (occurrence) {
      await setRuleTemplate(tx, occurrence.recurringId, expense.id);
    }
    await inTransaction?.(tx, expense.id);
    return expense;
  });

  sendExpensePushNotification(expense.id).catch(console.error);
  return expense;
};

export async function createGroupExpense(
  groupId: number,
  paidBy: number,
  name: string,
  category: string,
  amount: number,
  splitType: SplitType,
  currency: string,
  participants: { userId: number; amount: number }[],
  currentUserId: number,
  expenseDate: Date,
  fileKey?: string,
  recurrence?: RecurrenceInput,
  multiPayer?: MultiPayerOptions,
  extras?: ExpenseWriteExtras,
) {
  return createExpense(
    groupId,
    {
      ...multiPayer,
      source: extras?.source,
      allowOnePerson: extras?.allowOnePerson,
      paidBy,
      name,
      category,
      amount,
      splitType,
      currency,
      participants,
      currentUserId,
      expenseDate,
      fileKey,
    },
    recurrence,
    extras?.inTransaction,
  );
}

export async function addUserExpense(
  paidBy: number,
  name: string,
  category: string,
  amount: number,
  splitType: SplitType,
  currency: string,
  participants: { userId: number; amount: number }[],
  currentUserId: number,
  expenseDate: Date,
  fileKey?: string,
  recurrence?: RecurrenceInput,
  multiPayer?: MultiPayerOptions,
  extras?: ExpenseWriteExtras,
) {
  return createExpense(
    null,
    {
      ...multiPayer,
      source: extras?.source,
      allowOnePerson: extras?.allowOnePerson,
      paidBy,
      name,
      category,
      amount,
      splitType,
      currency,
      participants,
      currentUserId,
      expenseDate,
      fileKey,
    },
    recurrence,
    extras?.inTransaction,
  );
}

export async function deleteExpense(
  expenseId: string,
  deletedBy: number,
  extras?: Pick<ExpenseWriteExtras, 'inTransaction'>,
) {
  const deleted = await runBalanceTransaction(async (tx) => {
    await lockRuleOfExpense(tx, expenseId);
    const expense = await tx.expense.findUnique({
      where: { id: expenseId },
      include: { expenseParticipants: true },
    });

    if (!expense) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' });
    }

    // Deleting twice must never revert the balances twice.
    if (expense.deletedAt) {
      return { deleted: false };
    }
    await assertGroupNotArchived(tx, expense.groupId);

    const { count } = await tx.expense.updateMany({
      where: { id: expenseId, deletedAt: null },
      data: { deletedBy, deletedAt: new Date() },
    });

    if (0 === count) {
      return { deleted: false };
    }

    const changedRuleId = await onOccurrenceDeleted(tx, expense);
    if (!expense.scheduled) {
      await restoreSettlementAllocations(tx, expenseId);
      await updateBalances(
        tx,
        {
          groupId: expense.groupId,
          paidBy: expense.paidBy,
          currency: expense.currency,
          participants: expense.expenseParticipants,
        },
        -1,
      );
    }
    await extras?.inTransaction?.(tx, expenseId);

    return { deleted: true, changedRuleId };
  });

  if (deleted.deleted) {
    sendExpensePushNotification(expenseId).catch(console.error);
  }
  if (deleted.changedRuleId) {
    sendRecurringStatusPushNotification(deleted.changedRuleId).catch(console.error);
  }
}

/**
 * Saves an edit and moves the balances from the old version to the new one. A scheduled expense
 * isn't in them yet, so only the expense changes.
 */
const updateExpense = async (
  tx: Prisma.TransactionClient,
  expenseId: string,
  input: ExpenseInput,
  expectedUpdatedAt?: Date,
) => {
  const { paidBy, name, category, amount, splitType, currency, currentUserId, expenseDate } = input;

  const expense = await tx.expense.findUnique({
    where: { id: expenseId },
    include: { expenseParticipants: true },
  });

  if (!expense) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' });
  }
  if (expense.deletedAt) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Deleted expenses cannot be edited' });
  }
  if (expectedUpdatedAt && expense.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
    throw new TRPCError({ code: 'CONFLICT', message: EXPENSE_CHANGED_MESSAGE });
  }
  await assertGroupNotArchived(tx, expense.groupId);

  const fileKey = receiptForSave(currentUserId, input.fileKey, expense.fileKey);

  // Renaming or changing the date, category or receipt never touches balances, so it must work
  // for old expenses that would not pass today's validations, and from app versions that don't
  // know about several payers.
  if (hasSameFinancialEffect(expense, input)) {
    await tx.expense.update({
      where: { id: expenseId },
      data: { name, category, fileKey, expenseDate, updatedBy: currentUserId },
    });
    return;
  }

  // An app that doesn't know about several payers would save its own single-payer reading of them.
  if (isMultiPayer(expense.expenseParticipants) && !input.supportsMultiPayer) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: MULTI_PAYER_UPDATE_MESSAGE });
  }

  const newParticipants = getBalancedParticipants(expense.groupId, input);
  if (null !== expense.recurringId && isMultiPayer(newParticipants)) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: REPEATING_MULTI_PAYER_MESSAGE });
  }
  const isSettlement = SplitType.SETTLEMENT === splitType;
  if (expense.scheduled && isSettlement) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: "Payments can't repeat" });
  }
  // Settlements created before allocations existed keep their original semantics: they only
  // ever change `Balance`, never `GroupBalance`. Group settlements never track allocations.
  const settlementAllocationVersion =
    !isSettlement || null !== expense.groupId
      ? null
      : SplitType.SETTLEMENT === expense.splitType
        ? expense.settlementAllocationVersion
        : SETTLEMENT_ALLOCATION_VERSION;

  if (!expense.scheduled) {
    await restoreSettlementAllocations(tx, expenseId);
    await updateBalances(
      tx,
      {
        groupId: expense.groupId,
        paidBy: expense.paidBy,
        currency: expense.currency,
        participants: expense.expenseParticipants,
      },
      -1,
    );
  }
  await tx.expenseParticipant.deleteMany({ where: { expenseId } });
  await tx.expense.update({
    where: { id: expenseId },
    data: {
      paidBy,
      name,
      category,
      amount: toInteger(amount),
      splitType,
      currency,
      expenseParticipants: { create: newParticipants },
      fileKey,
      expenseDate,
      updatedBy: currentUserId,
      settlementAllocationVersion,
    },
  });
  if (expense.scheduled) {
    return;
  }

  await updateBalances(
    tx,
    { groupId: expense.groupId, paidBy, currency, participants: newParticipants },
    1,
  );

  if (null === expense.groupId && SETTLEMENT_ALLOCATION_VERSION === settlementAllocationVersion) {
    await captureSettlementAllocations(
      tx,
      expenseId,
      paidBy,
      newParticipants.map((participant) => participant.userId),
      currency,
    );
  }
};

/** Sending the key an expense already has keeps its receipt, so there is no upload to check. */
const checkNewReceipt = async (expenseId: string, userId: number, fileKey?: string) => {
  if (!fileKey) {
    return;
  }
  const expense = await db.expense.findUnique({
    where: { id: expenseId },
    select: { fileKey: true },
  });
  if (fileKey !== receiptKey(expense?.fileKey ?? null)) {
    await checkReceiptFile(userId, fileKey);
  }
};

/**
 * A scheduled expense waits for its rule. When an edit ends that (it doesn't repeat anymore, or
 * repeats by a new rule), it is a normal one, which counts right away whatever its date.
 */
const addIfRuleEnds = async (
  tx: Prisma.TransactionClient,
  expenseId: string,
  recurrence: RecurrenceInput | null,
) => {
  const expense = await tx.expense.findFirst({
    where: { id: expenseId, scheduled: true, deletedAt: null },
    select: { recurring: { select: { status: true } } },
  });
  const keepsRule =
    recurrence && expense?.recurring && RecurringStatus.STOPPED !== expense.recurring.status;
  if (expense && !keepsRule) {
    await addScheduledExpense(tx, expenseId);
  }
};

export async function editExpense(
  expenseId: string,
  paidBy: number,
  name: string,
  category: string,
  amount: number,
  splitType: SplitType,
  currency: string,
  participants: { userId: number; amount: number }[],
  currentUserId: number,
  expenseDate: Date,
  fileKey?: string,
  recurrence?: RecurrenceInput | null,
  multiPayer?: MultiPayerOptions,
  extras?: Pick<ExpenseWriteExtras, 'inTransaction' | 'expectedUpdatedAt' | 'allowOnePerson'>,
) {
  const input: ExpenseInput = {
    ...multiPayer,
    allowOnePerson: extras?.allowOnePerson,
    paidBy,
    name,
    category,
    amount,
    splitType,
    currency,
    participants,
    currentUserId,
    expenseDate,
    fileKey,
  };

  await checkNewReceipt(expenseId, currentUserId, fileKey);
  const changedRuleIds = await runBalanceTransaction(async (tx) => {
    const recurringId = await lockRuleOfExpense(tx, expenseId);
    // Checked against the rule and expense as they were before this edit.
    const changesRecurrence =
      undefined !== recurrence &&
      (await assertCanChangeRecurrence(tx, expenseId, recurrence, currentUserId));
    if (changesRecurrence) {
      await addIfRuleEnds(tx, expenseId, recurrence);
    }
    await updateExpense(tx, expenseId, input, extras?.expectedUpdatedAt);
    const changedRuleIds = await syncRuleTemplate(tx, expenseId, recurringId);
    if (changesRecurrence) {
      if (recurrence && (await isStoredMultiPayer(tx, expenseId))) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: REPEATING_MULTI_PAYER_MESSAGE });
      }
      await setExpenseRecurrence(tx, expenseId, recurrence, currentUserId);
    }
    if (await moveScheduledStart(tx, expenseId)) {
      await addScheduledExpense(tx, expenseId);
    }
    await extras?.inTransaction?.(tx, expenseId);
    return changedRuleIds;
  });

  sendExpensePushNotification(expenseId).catch(console.error);
  changedRuleIds.forEach((ruleId) => {
    sendRecurringStatusPushNotification(ruleId).catch(console.error);
  });
  return { id: expenseId };
}

/**
 * Changes only an expense's name, category, date and receipt, never its money: for edits that don't
 * touch the amount or the split, so they can't write back an older version of either.
 */
export async function updateExpenseDetails(
  expenseId: string,
  /** What is left out stays as it is. An empty `fileKey` removes the receipt. */
  details: { name?: string; category?: string; expenseDate?: Date; fileKey?: string },
  currentUserId: number,
  extras?: Pick<ExpenseWriteExtras, 'inTransaction'>,
) {
  await checkNewReceipt(expenseId, currentUserId, details.fileKey);
  const changedRuleIds = await runBalanceTransaction(async (tx) => {
    const recurringId = await lockRuleOfExpense(tx, expenseId);
    const expense = await tx.expense.findUnique({ where: { id: expenseId } });
    if (!expense) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Expense not found' });
    }
    if (expense.deletedAt) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Deleted expenses cannot be edited' });
    }
    await assertGroupNotArchived(tx, expense.groupId);
    await tx.expense.update({
      where: { id: expenseId },
      data: {
        ...details,
        fileKey: receiptForSave(currentUserId, details.fileKey, expense.fileKey),
        updatedBy: currentUserId,
      },
    });
    const changed = await syncRuleTemplate(tx, expenseId, recurringId);
    if (await moveScheduledStart(tx, expenseId)) {
      await addScheduledExpense(tx, expenseId);
    }
    await extras?.inTransaction?.(tx, expenseId);
    return changed;
  });

  sendExpensePushNotification(expenseId).catch(console.error);
  changedRuleIds.forEach((ruleId) => {
    sendRecurringStatusPushNotification(ruleId).catch(console.error);
  });
  return { id: expenseId };
}

export async function getCompleteFriendsDetails(userId: number) {
  const balances = await db.balance.findMany({
    where: {
      userId,
    },
    include: {
      friend: true,
    },
  });

  const friends = balances.reduce(
    (acc, balance) => {
      const friendId = balance.friendId;
      if (!acc[friendId]) {
        acc[friendId] = {
          balances: [],
          id: balance.friendId,
          email: balance.friend.email,
          name: balance.friend.name,
        };
      }

      if (balance.amount !== 0) {
        acc[friendId]?.balances.push({
          currency: balance.currency,
          amount:
            balance.amount > 0 ? toFixedNumber(balance.amount) : toFixedNumber(balance.amount),
        });
      }

      return acc;
    },
    {} as Record<
      number,
      {
        id: number;
        email?: string | null;
        name?: string | null;
        balances: { currency: string; amount: number }[];
      }
    >,
  );

  return friends;
}

export async function getCompleteGroupDetails(userId: number) {
  const groups = await db.group.findMany({
    where: {
      groupUsers: {
        some: {
          userId,
        },
      },
    },
    include: {
      groupUsers: true,
      groupBalances: true,
    },
  });

  return groups;
}

export async function importUserBalanceFromSplitWise(
  currentUserId: number,
  splitWiseUsers: SplitwiseUser[],
) {
  const operations = [];

  const users = await createUsersFromSplitwise(splitWiseUsers);

  const userMap = users.reduce(
    (acc, user) => {
      if (user.email) {
        acc[user.email] = user;
      }

      return acc;
    },
    {} as Record<string, User>,
  );

  for (const user of splitWiseUsers) {
    const dbUser = userMap[user.email];
    if (!dbUser) {
      continue;
    }

    for (const balance of user.balance) {
      const amount = toInteger(parseFloat(balance.amount));
      const currency = balance.currency_code;
      const existingBalance = await db.balance.findUnique({
        where: {
          userId_currency_friendId: {
            userId: currentUserId,
            currency,
            friendId: dbUser.id,
          },
        },
      });

      if (existingBalance?.importedFromSplitwise) {
        continue;
      }

      operations.push(
        db.balance.upsert({
          where: {
            userId_currency_friendId: {
              userId: currentUserId,
              currency,
              friendId: dbUser.id,
            },
          },
          update: {
            amount: {
              increment: amount,
            },
            importedFromSplitwise: true,
          },
          create: {
            userId: currentUserId,
            currency,
            friendId: dbUser.id,
            amount,
            importedFromSplitwise: true,
          },
        }),
      );

      operations.push(
        db.balance.upsert({
          where: {
            userId_currency_friendId: {
              userId: dbUser.id,
              currency,
              friendId: currentUserId,
            },
          },
          update: {
            amount: {
              increment: -amount,
            },
            importedFromSplitwise: true,
          },
          create: {
            userId: dbUser.id,
            currency,
            friendId: currentUserId,
            amount: -amount,
            importedFromSplitwise: true,
          },
        }),
      );
    }
  }

  await db.$transaction(operations);
}

async function createUsersFromSplitwise(users: Array<SplitwiseUser>) {
  const userEmails = users.map((u) => u.email);

  const existingUsers = await db.user.findMany({
    where: {
      email: {
        in: userEmails,
      },
    },
  });

  const existingUserMap: Record<string, boolean> = {};

  for (const user of existingUsers) {
    if (user.email) {
      existingUserMap[user.email] = true;
    }
  }

  const newUsers = users.filter((u) => !existingUserMap[u.email]);

  await db.user.createMany({
    data: newUsers.map((u) => ({
      email: u.email,
      name: `${u.first_name}${u.last_name ? ' ' + u.last_name : ''}`,
    })),
  });

  return db.user.findMany({
    where: {
      email: {
        in: userEmails,
      },
    },
  });
}

export async function importGroupFromSplitwise(
  currentUserId: number,
  splitWiseGroups: Array<SplitwiseGroup>,
) {
  const splitwiseUserMap: Record<string, SplitwiseUser> = {};

  for (const group of splitWiseGroups) {
    for (const member of group.members) {
      splitwiseUserMap[member.id.toString()] = member;
    }
  }

  const users = await createUsersFromSplitwise(Object.values(splitwiseUserMap));

  const userMap = users.reduce(
    (acc, user) => {
      if (user.email) {
        acc[user.email] = user;
      }

      return acc;
    },
    {} as Record<string, User>,
  );

  const operations: Array<(tx: Prisma.TransactionClient) => Promise<unknown>> = [];

  for (const group of splitWiseGroups) {
    const dbGroup = await db.group.findUnique({
      where: {
        splitwiseGroupId: group.id.toString(),
      },
    });

    if (dbGroup) {
      continue;
    }

    const groupmembers = group.members.map((member) => ({
      userId: userMap[member.email.toString()]!.id,
    }));

    const art = await matchArt(group.name, liveLookup(currentUserId));
    operations.push((tx: Prisma.TransactionClient) =>
      createGroupWithArt(
        tx,
        {
          name: group.name,
          splitwiseGroupId: group.id.toString(),
          publicId: nanoid(),
          userId: currentUserId,
          groupUsers: {
            create: groupmembers,
          },
        },
        art,
      ),
    );
  }

  await db.$transaction(async (tx) => {
    for (const create of operations) await create(tx);
  });
}
