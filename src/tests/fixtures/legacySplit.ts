/**
 * FROZEN COPY of the single-payer money code on origin/main at fe8bc5a, before multi-payer
 * support, for the differential test. Do not edit: it is the reference the new code must match
 * byte for byte. Generated from:
 *   git show fe8bc5a:src/utils/splits.ts   (toBalancedParticipants, verbatim)
 *   git show fe8bc5a:src/server/api/services/splitService.ts   (toStoredParticipants and the
 *   row building of updateBalances, verbatim)
 */
/* eslint-disable */
import { SplitType } from '@prisma/client';

// FROZEN COPY of main's helpers (src/utils/numbers.ts at fe8bc5a). Do not edit.
const MAX_AMOUNT_CENTS = 2_147_483_647;
const AMOUNT_TOO_LARGE_MESSAGE = `This amount is too large. Amounts and balances can be at most ${(
  MAX_AMOUNT_CENTS / 100
).toLocaleString('en-US', { minimumFractionDigits: 2 })}.`;
function toFixedNumber(num: number) {
  return num / 100;
}
function toInteger(num: number) {
  return Math.round(num * 100);
}
import { InvalidExpenseError } from '~/utils/splits';

// These split types can only give each person a share between zero and the full amount.
const PROPORTIONAL_SPLIT_TYPES: SplitType[] = [
  SplitType.EQUAL,
  SplitType.PERCENTAGE,
  SplitType.SHARE,
];

/**
 * Validates and normalizes participant amounts before they change any balance.
 *
 * Stored participant amounts are what each person is owed (positive) or owes (negative), so they
 * add up to zero. A negative expense (a refund) mirrors the signs: the payer owes, others are owed.
 */
export const legacyToBalancedParticipants = (
  amount: number,
  paidBy: number,
  participants: { userId: number; amount: number }[],
  splitType: SplitType,
) => {
  const storedAmount = toInteger(amount);
  const storedParticipants = participants.map((participant) => ({
    userId: participant.userId,
    amount: toInteger(participant.amount),
  }));

  if (
    !Number.isFinite(storedAmount) ||
    storedParticipants.some((participant) => !Number.isFinite(participant.amount))
  ) {
    throw new InvalidExpenseError('Expense amount is not valid');
  }

  if (
    MAX_AMOUNT_CENTS < Math.abs(storedAmount) ||
    storedParticipants.some((participant) => MAX_AMOUNT_CENTS < Math.abs(participant.amount))
  ) {
    throw new InvalidExpenseError(AMOUNT_TOO_LARGE_MESSAGE);
  }

  if (
    new Set(storedParticipants.map((participant) => participant.userId)).size !==
    storedParticipants.length
  ) {
    throw new InvalidExpenseError('Expense participants must be unique');
  }

  if (!storedParticipants.some((participant) => participant.userId === paidBy)) {
    throw new InvalidExpenseError('The payer must be one of the participants');
  }

  if (SplitType.SETTLEMENT === splitType) {
    const others = storedParticipants.filter((participant) => participant.userId !== paidBy);
    const [receiver] = others;

    if (!receiver || 1 !== others.length) {
      throw new InvalidExpenseError('A settlement must be between two people');
    }

    return [
      { userId: paidBy, amount: toFixedNumber(storedAmount) },
      { userId: receiver.userId, amount: toFixedNumber(-storedAmount) },
    ];
  }

  const payer = storedParticipants.find((participant) => participant.userId === paidBy);
  if (!payer) {
    throw new InvalidExpenseError('The payer must be one of the participants');
  }

  const imbalance = storedParticipants.reduce((sum, participant) => sum + participant.amount, 0);
  if (storedParticipants.length < Math.abs(imbalance)) {
    throw new InvalidExpenseError('Participant amounts must add up to the expense amount');
  }

  // Old clients rounded each participant independently. Correct only that bounded rounding drift.
  payer.amount -= imbalance;

  if (PROPORTIONAL_SPLIT_TYPES.includes(splitType)) {
    const sign = 0 > storedAmount ? -1 : 1;
    const tolerance = storedParticipants.length;
    const hasInvalidParticipant = storedParticipants.some((participant) => {
      const signedAmount = participant.amount * sign;

      if (participant.userId === paidBy) {
        return 0 > signedAmount || Math.abs(storedAmount) + tolerance < signedAmount;
      }

      return 0 < signedAmount;
    });

    if (hasInvalidParticipant) {
      throw new InvalidExpenseError('Participant amounts do not match the expense amount');
    }
  }

  return storedParticipants.map((participant) => ({
    userId: participant.userId,
    amount: toFixedNumber(participant.amount),
  }));
};

export const legacyToStoredParticipants = (participants: { userId: number; amount: number }[]) =>
  participants.map((participant) => ({
    userId: participant.userId,
    amount: toInteger(participant.amount),
  }));

/** The rows of `updateBalances` on fe8bc5a, verbatim, as a pure function. */
export const legacyBalanceRows = (
  paidBy: number,
  participants: { userId: number; amount: number }[],
  direction: 1 | -1,
) =>
  participants
    .filter((participant) => participant.userId !== paidBy)
    .flatMap((participant) => [
      { userId: paidBy, friendId: participant.userId, amount: -participant.amount * direction },
      { userId: participant.userId, friendId: paidBy, amount: participant.amount * direction },
    ])
    // A stable write order keeps concurrent transactions from deadlocking on each other.
    .sort((a, b) => a.userId - b.userId || a.friendId - b.friendId);
