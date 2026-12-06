import { SplitType } from '@prisma/client';

import { type Participant } from '~/store/addStore';
import { computeOwedCents, isValidOwed } from './exactSplit';
import { type Payer, getPrimaryPayer } from './multiPayer';
import { AMOUNT_TOO_LARGE_MESSAGE, MAX_AMOUNT_CENTS, isWholeCents, toFixedNumber } from './numbers';
import { InvalidExpenseError, SETTLEMENT_PARTIES_MESSAGE, isSettlementBetweenTwo } from './splits';

/**
 * The client side of an expense paid by several people: from the split inputs and what each
 * person paid, the exact cents to send. Amounts are integer cents.
 */

export type ParticipantPosition = { userId: number; paid: number; owed: number; net: number };

/**
 * Each participant's paid, owed and net cents for an expense split by `splitType`. The shares
 * come from the exact calculator (~/utils/exactSplit.ts) that `calculateParticipantSplit` uses
 * for one payer too, so who owes what never depends on who paid or on the order of anyone.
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
  if (
    (SplitType.EXACT === splitType || SplitType.ADJUSTMENT === splitType) &&
    participants.some((p) => !isWholeCents(p.splitShare ?? 0))
  ) {
    throw new InvalidExpenseError('Amounts in a split can have at most 2 decimals');
  }
  const paying = payers.filter((payer) => 0 !== payer.paid);
  if (SplitType.SETTLEMENT === splitType && 1 < paying.length) {
    throw new InvalidExpenseError('A payment has only one payer');
  }
  if (
    SplitType.SETTLEMENT === splitType &&
    !isSettlementBetweenTwo(
      getPrimaryPayer(paying),
      participants.map((p) => p.id),
    )
  ) {
    throw new InvalidExpenseError(SETTLEMENT_PARTIES_MESSAGE);
  }

  // Who owes what doesn't depend on who paid (except that a payment's payer owes nothing).
  const { owed, canSplitScreenClosed } = computeOwedCents(
    amountCents,
    participants,
    splitType,
    getPrimaryPayer(paying),
  );

  if (!canSplitScreenClosed) {
    throw new InvalidExpenseError('The split does not add up to the expense amount');
  }

  const paidById = new Map(payers.map((payer) => [payer.userId, payer.paid]));
  const positions = participants.map((participant, index) => {
    const paid = paidById.get(participant.id) ?? 0;
    return { userId: participant.id, paid, owed: owed[index]!, net: paid - owed[index]! };
  });

  // What the server will check, so it never refuses what this computed.
  if (positions.some((p) => MAX_AMOUNT_CENTS < Math.abs(p.net))) {
    throw new InvalidExpenseError(AMOUNT_TOO_LARGE_MESSAGE);
  }
  if (!isValidOwed(amountCents, owed, splitType)) {
    throw new InvalidExpenseError('The split does not add up to the expense amount');
  }
  return positions;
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
