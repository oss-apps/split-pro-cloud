/**
 * FROZEN COPY of the split calculator on origin/main at fe8bc5a (src/store/addStore.ts:
 * `calculateParticipantSplit` and its helpers), for the differential test of the exact
 * calculator and to create expenses as main stored them. Do not edit.
 */
/* eslint-disable */
import { SplitType, type User } from '@prisma/client';

import { type Participant } from '~/store/addStore';

// FROZEN COPY of main's float helpers (src/utils/numbers.ts at fe8bc5a), so this calculator never
// depends on production code. Do not edit.
function toFixedNumber(num: number) {
  return num / 100;
}

function toInteger(num: number) {
  return Math.round(num * 100);
}

function sumHundredths(values: number[]) {
  return Math.round(values.reduce((total, value) => total + value, 0) * 100);
}

const sumSplitShares = (participants: Array<Participant>) =>
  participants.reduce((acc, p) => acc + (p.splitShare ?? 0), 0);

/** Remaining percentage to assign, compared in hundredths so float noise never blocks a split. */
function getRemainingPercentage(participants: Array<Participant>) {
  return (10_000 - sumHundredths(participants.map((p) => p.splitShare ?? 0))) / 100;
}

export function legacyCalculateParticipantSplit(
  amount: number,
  participants: Array<Participant>,
  splitType: SplitType,
  paidBy?: User,
) {
  let canSplitScreenClosed = true;
  if (amount === 0) return { participants, canSplitScreenClosed };

  // Shares are worked out on the absolute amount. A refund (negative amount) gets its sign back
  // once, when the shares become participant amounts below.
  const sign = 0 > amount ? -1 : 1;
  const absAmount = Math.abs(amount);
  let updatedParticipants = participants;

  switch (splitType) {
    case SplitType.EQUAL:
      const totalParticipants = participants.filter((p) => p.splitShare !== 0).length;
      updatedParticipants = participants.map((p) => ({
        ...p,
        amount: p.splitShare === 0 ? 0 : absAmount / totalParticipants,
      }));
      canSplitScreenClosed = !!updatedParticipants.find((p) => p.splitShare);
      break;
    case SplitType.PERCENTAGE:
      updatedParticipants = participants.map((p) => ({
        ...p,
        amount: ((p.splitShare ?? 0) / 100) * absAmount,
      }));

      canSplitScreenClosed = 0 === getRemainingPercentage(participants);
      break;
    case SplitType.SHARE:
      const totalShare = sumSplitShares(participants);
      canSplitScreenClosed = Number.isFinite(totalShare) && 0 < totalShare;
      updatedParticipants = participants.map((p) => ({
        ...p,
        amount: canSplitScreenClosed ? ((p.splitShare ?? 0) * absAmount) / totalShare : 0,
      }));
      break;
    case SplitType.EXACT:
      canSplitScreenClosed = toInteger(absAmount) === toInteger(sumSplitShares(participants));
      updatedParticipants = participants.map((p) => ({ ...p, amount: p.splitShare ?? 0 }));
      break;
    case SplitType.ADJUSTMENT:
      const totalAdjustment = sumSplitShares(participants);
      if (toInteger(totalAdjustment) > toInteger(absAmount)) {
        canSplitScreenClosed = false;
      }
      const remainingAmountShare = (absAmount - totalAdjustment) / participants.length;
      updatedParticipants = participants.map((p) => ({
        ...p,
        amount: remainingAmountShare + (p.splitShare ?? 0),
      }));
      break;
    case SplitType.SETTLEMENT:
      // The payer gets the whole amount back from the other person.
      const receivers = participants.filter((p) => p.id !== paidBy?.id).length;
      updatedParticipants = participants.map((p) => ({
        ...p,
        amount: p.id === paidBy?.id || 0 === receivers ? 0 : absAmount / receivers,
      }));
      break;
  }

  const participantsToAdjust = updatedParticipants
    .filter((participant) => 0 !== participant.amount)
    .map((participant) => participant.id)
    .sort((a, b) => a - b);

  updatedParticipants = updatedParticipants.map((p) => {
    const share = sign * (p.amount ?? 0);
    if (p.id === paidBy?.id) {
      return { ...p, amount: amount - share };
    }
    return { ...p, amount: 0 - share };
  });

  if (updatedParticipants.some((participant) => !Number.isFinite(participant.amount))) {
    return {
      participants: updatedParticipants.map((participant) => ({ ...participant, amount: 0 })),
      canSplitScreenClosed: false,
    };
  }

  if (canSplitScreenClosed && participantsToAdjust.length) {
    const amounts = new Map(
      updatedParticipants.map((participant) => [
        participant.id,
        toInteger(participant.amount ?? 0),
      ]),
    );
    let imbalance = [...amounts.values()].reduce((total, participantAmount) => {
      return total + participantAmount;
    }, 0);
    let index = 0;

    if (!Number.isFinite(imbalance)) {
      return { participants: updatedParticipants, canSplitScreenClosed: false };
    }

    while (0 !== imbalance) {
      const participantId = participantsToAdjust[index % participantsToAdjust.length];
      if (undefined === participantId) {
        break;
      }

      const correction = 0 < imbalance ? -1 : 1;
      amounts.set(participantId, (amounts.get(participantId) ?? 0) + correction);
      imbalance += correction;
      index += 1;
    }

    updatedParticipants = updatedParticipants.map((participant) => ({
      ...participant,
      amount: toFixedNumber(amounts.get(participant.id) ?? 0),
    }));
  }

  return { participants: updatedParticipants, canSplitScreenClosed };
}
