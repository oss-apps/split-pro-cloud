import { SplitType, type User } from '@prisma/client';

import { isAmountWithinLimit, toFixedNumber, toInteger } from '~/utils/numbers';

import {
  type Participant,
  formatSplitShare,
  getRemainingPercentage,
  hasUnreadableSplit,
  isSplitWaitingForInvite,
  type useAddExpenseStore,
} from '@/store/addExpenseStore';

/** Typed split values are read by the web's code. */
export { enterSplitText, getSplitInputText } from '~/store/splitInput';
export { parseSplitValue } from '~/utils/splitValue';

/**
 * What the split editor shows above the people, like the web's split sections: the amount per
 * person, what is left to assign, or the total shares. Amounts are in major units.
 */
export type SplitStatus =
  | { kind: 'perPerson'; amount: number }
  | { kind: 'remainingPercentage'; percentage: number }
  | { kind: 'remainingAmount'; amount: number }
  | { kind: 'totalShares'; shares: string }
  | { kind: 'remainingToSplit'; amount: number };

const sumSplitShares = (participants: Participant[]) =>
  participants.reduce((total, participant) => total + (participant.splitShare ?? 0), 0);

/** Shares are entered as positive amounts, also for a refund. */
const getRemainingAmount = (amount: number, participants: Participant[]) =>
  toFixedNumber(toInteger(Math.abs(amount)) - toInteger(sumSplitShares(participants)));

export const getSplitStatus = (
  splitType: SplitType,
  participants: Participant[],
  amount: number,
): SplitStatus => {
  switch (splitType) {
    case SplitType.PERCENTAGE:
      return { kind: 'remainingPercentage', percentage: getRemainingPercentage(participants) };
    case SplitType.EXACT:
      return { kind: 'remainingAmount', amount: getRemainingAmount(amount, participants) };
    case SplitType.SHARE:
      return { kind: 'totalShares', shares: formatSplitShare(sumSplitShares(participants)) ?? '0' };
    case SplitType.ADJUSTMENT:
      return { kind: 'remainingToSplit', amount: getRemainingAmount(amount, participants) };
    default: {
      const included = participants.filter((participant) => 0 !== participant.splitShare).length;
      return { kind: 'perPerson', amount: 0 === included ? 0 : amount / included };
    }
  }
};

/**
 * How the split editor can be closed: with Done, and by swiping down, tapping outside or Android's
 * back. Only a value that can't be read keeps it open, since it is shown there in red to be fixed.
 * Anything else must leave a way out, or the whole form is lost: saving checks the split by itself
 * (`getSaveProblem`).
 */
export const getSplitEditorClosing = (
  state: Parameters<typeof hasUnreadableSplit>[0] &
    Pick<
      ReturnType<typeof useAddExpenseStore.getState>,
      'amount' | 'canSplitScreenClosed' | 'pendingInviteSplit'
    >,
) => {
  const isReadable = !hasUnreadableSplit(state);
  return {
    // No split of an amount over the limit is ever complete, so nothing here could fix it
    canConfirm: isReadable && (state.canSplitScreenClosed || !isAmountWithinLimit(state.amount)),
    // While an invite is pending every input is disabled
    canDismiss: isReadable || isSplitWaitingForInvite(state),
  };
};

/** What this person owes towards the expense, negative for a refund they get back. */
export const getParticipantShare = (
  participant: Participant,
  paidBy: Pick<User, 'id'> | undefined,
  amount: number,
) => (paidBy?.id === participant.id ? amount : 0) - (participant.amount ?? 0);

/** Whether everyone is in an equal split. */
export const isEveryoneIncluded = (participants: Participant[]) =>
  participants.every((participant) => 0 !== participant.splitShare);
