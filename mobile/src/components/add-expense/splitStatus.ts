import { SplitType, type User } from '@prisma/client';

import { parseAmountText, toAmountText, toLatinDigits } from '~/utils/amountInput';
import { isAmountWithinLimit, toFixedNumber, toInteger } from '~/utils/numbers';

import {
  type Participant,
  formatSplitShare,
  getRemainingPercentage,
  hasUnreadableSplit,
  isSplitWaitingForInvite,
  useAddExpenseStore,
} from '@/store/addExpenseStore';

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

/** Exact amounts and adjustments are money; percentages and shares are plain numbers. */
const isMoneySplit = (splitType: SplitType) =>
  SplitType.EXACT === splitType || SplitType.ADJUSTMENT === splitType;

/**
 * A typed split value as the form stores it. Empty text counts as 0. Money is read like every
 * amount (~/utils/amountInput) and rounded to cents, like the web's inputs. In a percentage or
 * share a comma is always the decimal point (`33,333`): they have no thousands. Null when it can't
 * be read, so it must be fixed before the split is used.
 */
export const parseSplitValue = (
  text: string,
  splitType: SplitType,
  currency: string,
  locale?: string,
) => {
  const trimmed = toLatinDigits(text).trim();
  if ('' === trimmed) {
    return 0;
  }

  if (!isMoneySplit(splitType)) {
    return /^(\d+[.,٫]?\d*|[.,٫]\d+)$/.test(trimmed) ? Number(trimmed.replace(/[,٫]/, '.')) : null;
  }

  const value = parseAmountText(trimmed, { currency, locale });
  return null === value ? null : parseFloat(value.toFixed(2));
};

/** Puts a typed split value in the form. One that can't be read counts as 0 and blocks saving. */
export const enterSplitText = (participant: Participant, text: string) => {
  const { splitType, currency, actions } = useAddExpenseStore.getState();
  const value = parseSplitValue(text, splitType, currency);
  actions.addOrUpdateParticipant({ ...participant, splitShare: value ?? 0 });
  actions.setUnreadableSplit(participant.id, null === value ? text : undefined);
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

/** The text a split input starts with. Exact amounts show as stored, the others rounded. */
export const getSplitInputText = (participant: Participant, splitType: SplitType) =>
  toAmountText(
    (SplitType.EXACT === splitType
      ? participant.splitShare?.toString()
      : formatSplitShare(participant.splitShare)) ?? '',
  );

/** What this person owes towards the expense, negative for a refund they get back. */
export const getParticipantShare = (
  participant: Participant,
  paidBy: Pick<User, 'id'> | undefined,
  amount: number,
) => (paidBy?.id === participant.id ? amount : 0) - (participant.amount ?? 0);

/** Whether everyone is in an equal split. */
export const isEveryoneIncluded = (participants: Participant[]) =>
  participants.every((participant) => 0 !== participant.splitShare);
