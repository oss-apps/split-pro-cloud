import { SplitType } from '@prisma/client';

import { AMOUNT_TOO_LARGE_MESSAGE, MAX_AMOUNT_CENTS, toInteger } from './numbers';
import { InvalidExpenseError, PROPORTIONAL_SPLIT_TYPES, toBalancedParticipants } from './splits';

/**
 * Expenses paid by several people.
 *
 * Every participant row keeps today's meaning: `amount` is what the person is owed (positive) or
 * owes (negative) on the expense, i.e. what they paid minus their share, so the rows add up to
 * zero. An expense paid by several people also stores `paid` on every row (0 for those who paid
 * nothing); a single-payer expense keeps `paid` null, so its rows are exactly what they were.
 *
 * `Expense.paidBy` is the primary payer: the one who paid the most (the lowest user id on a tie).
 * Balances are written through the primary payer exactly like a single-payer expense: everyone
 * else's net moves their balance with the primary payer. That keeps every per-person total
 * correct, and every reader of `paidBy` (balances, reversal on edit and delete, the balance
 * repair, older app versions) keeps working unchanged.
 */

/** A payer as the API takes it: `amount` in major units, like participant amounts. */
export type PayerInput = { userId: number; amount: number };

/** What one person paid, in cents. */
export type Payer = { userId: number; paid: number };

/** A participant row as stored. `paid` is null unless the expense has several payers. */
export type StoredParticipant = { userId: number; amount: number; paid: number | null };

/** One side of a balance change: positive means `friendId` owes `userId` more. */
export type BalanceRow = { userId: number; friendId: number; amount: number };

/** Clients that send this feature in this header can save and edit multi-payer expenses. */
export const CLIENT_FEATURES_HEADER = 'x-splitpro-features';
export const MULTI_PAYER_FEATURE = 'multi-payer';

export const MULTI_PAYER_UPDATE_MESSAGE =
  'Several people paid for this expense. Update SplitPro to change its amount, payers or split.';

/** Reads the feature list a client sent, e.g. `multi-payer, other`. */
export const parseClientFeatures = (header: string | string[] | undefined) =>
  (Array.isArray(header) ? header.join(',') : header ?? '')
    .split(',')
    .map((feature) => feature.trim().toLowerCase())
    .filter(Boolean);

/**
 * The primary payer, stored as `Expense.paidBy`: whoever paid the most, the lowest user id on a
 * tie. Undefined without payers.
 */
export const getPrimaryPayer = (payers: Payer[]) =>
  payers.reduce<Payer | undefined>(
    (primary, payer) =>
      !primary ||
      Math.abs(payer.paid) > Math.abs(primary.paid) ||
      (Math.abs(payer.paid) === Math.abs(primary.paid) && payer.userId < primary.userId)
        ? payer
        : primary,
    undefined,
  )?.userId;

/** Whether stored participant rows are an expense paid by several people. */
export const isMultiPayer = (participants: { paid: number | null }[]) =>
  participants.some((participant) => null !== participant.paid);

/** The payers of stored rows, in cents. Null for a single-payer expense. */
export const getStoredPayers = (participants: StoredParticipant[]): Payer[] | null =>
  isMultiPayer(participants)
    ? participants
        .filter((participant) => 0 !== (participant.paid ?? 0))
        .map((participant) => ({ userId: participant.userId, paid: participant.paid ?? 0 }))
        .sort((a, b) => a.userId - b.userId)
    : null;

/**
 * Validates payers sent by a client and converts them to cents. Payers who paid nothing are
 * dropped. Returns null when one person paid it all: that is a plain single-payer expense, and
 * must be saved exactly like one.
 */
export const normalizePayers = (
  amount: number,
  paidBy: number,
  participantIds: number[],
  payers: PayerInput[] | undefined,
): Payer[] | null => {
  if (!payers) {
    return null;
  }

  const storedAmount = toInteger(amount);
  const converted = payers.map((payer) => ({
    userId: payer.userId,
    paid: toInteger(payer.amount),
  }));

  if (
    !Number.isFinite(storedAmount) ||
    converted.some((payer) => !Number.isSafeInteger(payer.paid))
  ) {
    throw new InvalidExpenseError('Paid amounts are not valid');
  }
  if (
    MAX_AMOUNT_CENTS < Math.abs(storedAmount) ||
    converted.some((payer) => MAX_AMOUNT_CENTS < Math.abs(payer.paid))
  ) {
    throw new InvalidExpenseError(AMOUNT_TOO_LARGE_MESSAGE);
  }
  if (new Set(converted.map((payer) => payer.userId)).size !== converted.length) {
    throw new InvalidExpenseError('Each payer can only be listed once');
  }
  if (converted.some((payer) => !participantIds.includes(payer.userId))) {
    throw new InvalidExpenseError('Every payer must be part of the expense');
  }

  const paying = converted.filter((payer) => 0 !== payer.paid).sort((a, b) => a.userId - b.userId);

  // A refund (negative amount) is paid back to the payers, so every paid amount takes its sign.
  if (paying.some((payer) => Math.sign(payer.paid) !== Math.sign(storedAmount))) {
    throw new InvalidExpenseError('Paid amounts must have the same sign as the expense');
  }
  if (paying.reduce((sum, payer) => sum + payer.paid, 0) !== storedAmount) {
    throw new InvalidExpenseError('Paid amounts must add up to the expense amount');
  }
  // Nothing was paid (a zero expense): that is the single payer `paidBy`.
  if (0 === paying.length) {
    return null;
  }
  if (getPrimaryPayer(paying) !== paidBy) {
    throw new InvalidExpenseError('The payer must be whoever paid the most');
  }

  return 1 < paying.length ? paying : null;
};

/**
 * Validates and normalizes participant amounts before they change any balance, for one payer or
 * several. With one payer this is exactly `toBalancedParticipants` and leaves `paid` null.
 *
 * With several payers the client must send exact cents: the nets add up to zero with no rounding
 * drift to correct, and for EQUAL, PERCENTAGE and SHARE everyone's share (paid minus net) is
 * between nothing and the whole amount. Amounts are returned in cents.
 */
export const toStoredParticipants = ({
  amount,
  paidBy,
  participants,
  payers,
  splitType,
}: {
  amount: number;
  paidBy: number;
  participants: { userId: number; amount: number }[];
  payers: Payer[] | null;
  splitType: SplitType;
}): StoredParticipant[] => {
  if (!payers) {
    return toBalancedParticipants(amount, paidBy, participants, splitType).map((participant) => ({
      userId: participant.userId,
      amount: toInteger(participant.amount),
      paid: null,
    }));
  }

  if (SplitType.SETTLEMENT === splitType) {
    throw new InvalidExpenseError('A payment has only one payer');
  }

  const storedAmount = toInteger(amount);
  const stored = participants.map((participant) => ({
    userId: participant.userId,
    amount: toInteger(participant.amount),
  }));

  if (stored.some((participant) => !Number.isSafeInteger(participant.amount))) {
    throw new InvalidExpenseError('Expense amount is not valid');
  }
  if (
    MAX_AMOUNT_CENTS < Math.abs(storedAmount) ||
    stored.some((participant) => MAX_AMOUNT_CENTS < Math.abs(participant.amount))
  ) {
    throw new InvalidExpenseError(AMOUNT_TOO_LARGE_MESSAGE);
  }
  if (new Set(stored.map((participant) => participant.userId)).size !== stored.length) {
    throw new InvalidExpenseError('Expense participants must be unique');
  }
  if (0 !== stored.reduce((sum, participant) => sum + participant.amount, 0)) {
    throw new InvalidExpenseError('Participant amounts must add up to the expense amount');
  }

  const paidById = new Map(payers.map((payer) => [payer.userId, payer.paid]));
  const rows = stored.map((participant) => ({
    ...participant,
    paid: paidById.get(participant.userId) ?? 0,
  }));

  if (PROPORTIONAL_SPLIT_TYPES.includes(splitType)) {
    const sign = 0 > storedAmount ? -1 : 1;
    if (
      rows.some((row) => {
        const share = (row.paid - row.amount) * sign;
        return 0 > share || Math.abs(storedAmount) < share;
      })
    ) {
      throw new InvalidExpenseError('Participant amounts do not match the expense amount');
    }
  }

  return rows;
};

/**
 * The balance rows an expense writes (direction 1) or reverts (direction -1): every participant
 * other than `paidBy` against `paidBy`, mirrored on both sides, in a stable order so concurrent
 * transactions don't deadlock. Shared by single- and multi-payer expenses.
 */
export const getBalanceRows = (
  paidBy: number,
  participants: { userId: number; amount: number }[],
  direction: 1 | -1,
): BalanceRow[] =>
  participants
    .filter((participant) => participant.userId !== paidBy)
    .flatMap((participant) => [
      { userId: paidBy, friendId: participant.userId, amount: -participant.amount * direction },
      { userId: participant.userId, friendId: paidBy, amount: participant.amount * direction },
    ])
    .sort((a, b) => a.userId - b.userId || a.friendId - b.friendId);

/** Payers in the order to name them: who paid the most first, the lowest user id on a tie. */
export const orderPayers = <T extends { userId: number; paid: number | null }>(rows: T[]) =>
  rows
    .filter((row) => 0 !== (row.paid ?? 0))
    .sort((a, b) => Math.abs(b.paid ?? 0) - Math.abs(a.paid ?? 0) || a.userId - b.userId);

/** Display text for the payers of an expense, e.g. "Alice and Bob" or "Alice, Bob and 2 others". */
export const formatPayerNames = (names: string[]) => {
  if (names.length <= 1) {
    return names[0] ?? '';
  }
  if (2 === names.length) {
    return `${names[0]} and ${names[1]}`;
  }
  const others = names.length - 2;
  return `${names[0]}, ${names[1]} and ${others} other${1 === others ? '' : 's'}`;
};
