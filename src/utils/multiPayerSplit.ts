import { SplitType, type User } from '@prisma/client';

import { type Participant, calculateParticipantSplit } from '~/store/addStore';
import { type Payer, getPrimaryPayer } from './multiPayer';
import { AMOUNT_TOO_LARGE_MESSAGE, MAX_AMOUNT_CENTS, toFixedNumber, toInteger } from './numbers';
import { InvalidExpenseError } from './splits';

/**
 * The client side of an expense paid by several people: from the split inputs and what each
 * person paid, the exact cents to send. Amounts are integer cents.
 */

export type ParticipantPosition = { userId: number; paid: number; owed: number; net: number };

/**
 * Each participant's paid, owed and net cents for an expense split by `splitType`.
 *
 * The shares come from the same `calculateParticipantSplit` the web and app use for one payer,
 * computed against one of the payers, so the rounding is the same: with a single payer the nets
 * are exactly what is stored today.
 */
export const computePositions = (
  amountCents: number,
  participants: Participant[],
  splitType: SplitType,
  payers: Payer[],
): ParticipantPosition[] => {
  if (!Number.isSafeInteger(amountCents) || MAX_AMOUNT_CENTS < Math.abs(amountCents)) {
    throw new InvalidExpenseError(AMOUNT_TOO_LARGE_MESSAGE);
  }
  if (0 === amountCents) {
    throw new InvalidExpenseError('Enter an amount to split');
  }
  if (0 === payers.length) {
    throw new InvalidExpenseError('An expense needs a payer');
  }
  if (new Set(payers.map((payer) => payer.userId)).size !== payers.length) {
    throw new InvalidExpenseError('Each payer can only be listed once');
  }
  if (payers.some((payer) => !participants.some((p) => p.id === payer.userId))) {
    throw new InvalidExpenseError('Every payer must be part of the expense');
  }
  const sign = 0 > amountCents ? -1 : 1;
  if (payers.some((payer) => !Number.isSafeInteger(payer.paid) || 0 > payer.paid * sign)) {
    throw new InvalidExpenseError('Paid amounts must have the same sign as the expense');
  }
  if (payers.reduce((sum, payer) => sum + payer.paid, 0) !== amountCents) {
    throw new InvalidExpenseError('Paid amounts must add up to the expense amount');
  }
  const paying = payers.filter((payer) => 0 !== payer.paid);
  if (SplitType.SETTLEMENT === splitType && 1 < paying.length) {
    throw new InvalidExpenseError('A payment has only one payer');
  }

  // Shares are computed against the primary payer, the one stored as `paidBy`, so a single-payer
  // expense gets exactly today's cents and the rounding never depends on input order.
  const anchorId = getPrimaryPayer(paying)!;
  const anchor = participants.find((participant) => participant.id === anchorId) as User;
  const { participants: split, canSplitScreenClosed } = calculateParticipantSplit(
    toFixedNumber(amountCents),
    participants,
    splitType,
    anchor,
  );

  if (!canSplitScreenClosed) {
    throw new InvalidExpenseError('The split does not add up to the expense amount');
  }

  const paidById = new Map(payers.map((payer) => [payer.userId, payer.paid]));

  return split.map((participant) => {
    const singlePayerNet = toInteger(participant.amount ?? 0);
    // Undo the single-payer convention to get each person's share.
    const owed = participant.id === anchorId ? amountCents - singlePayerNet : -singlePayerNet;
    const paid = paidById.get(participant.id) ?? 0;
    return { userId: participant.id, paid, owed, net: paid - owed };
  });
};

/**
 * The participant amounts that give the same shares with `anchorId` as the only payer. Feeding
 * them to `calculateSplitShareBasedOnAmount` rebuilds the split inputs of a stored multi-payer
 * expense with the existing single-payer code.
 */
export const toAnchoredAmounts = (
  amountCents: number,
  positions: Pick<ParticipantPosition, 'userId' | 'paid' | 'net'>[],
  anchorId: number,
) =>
  positions.map((position) => {
    const owed = position.paid - position.net;
    return {
      userId: position.userId,
      amount: position.userId === anchorId ? amountCents - owed : -owed,
    };
  });

/** The API input (`paidBy`, participants and payers in major units) for computed positions. */
export const toExpenseInput = (positions: ParticipantPosition[]) => {
  const payers = positions
    .filter((position) => 0 !== position.paid)
    .map((position) => ({ userId: position.userId, paid: position.paid }));

  return {
    paidBy: getPrimaryPayer(payers)!,
    participants: positions.map((position) => ({
      userId: position.userId,
      amount: toFixedNumber(position.net),
    })),
    payers: payers.map((payer) => ({ userId: payer.userId, amount: toFixedNumber(payer.paid) })),
  };
};
