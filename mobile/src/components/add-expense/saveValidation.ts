import { SplitType } from '@prisma/client';

import { isAmountWithinLimit, toInteger } from '~/utils/numbers';
import { getPayersDifference } from '~/utils/payerDraft';
import { isSettlementBetweenTwo } from '~/utils/splits';

import {
  hasNoPayer,
  hasUnreadableSplit,
  hasUnresolvedInvite,
  type useAddExpenseStore,
} from '@/store/addExpenseStore';

type AddExpenseState = ReturnType<typeof useAddExpenseStore.getState>;

export type SaveProblem =
  | { reason: 'no_participants'; field: 'participants' }
  | { reason: 'no_amount'; field: 'amount' }
  | { reason: 'amount_too_large'; field: 'amount' }
  | { reason: 'no_description'; field: 'description' }
  | { reason: 'receipt_uploading' }
  | { reason: 'invite_pending' }
  | { reason: 'settlement_parties'; field: 'participants' }
  | { reason: 'nobody_in_split'; field: 'split' }
  | { reason: 'split_mismatch'; field: 'split' }
  | { reason: 'no_payer' }
  | { reason: 'payers_mismatch'; field: 'payers' };

type SaveValidationState = Pick<
  AddExpenseState,
  | 'participants'
  | 'group'
  | 'amount'
  | 'description'
  | 'isFileUploading'
  | 'canSplitScreenClosed'
  | 'splitType'
  | 'manualSplit'
  | 'pendingInviteSplit'
  | 'unreadableSplit'
  | 'paidBy'
  | 'payers'
>;

/**
 * Why the add/edit expense form can't be saved yet, checked in the order the form reads: who it's
 * with, the amount, the description, then uploads, invites and the split. `undefined` when it can.
 */
export const getSaveProblem = (state: SaveValidationState): SaveProblem | undefined => {
  if (2 > state.participants.length && !state.group) {
    return { reason: 'no_participants', field: 'participants' };
  }

  if (!state.amount) {
    return { reason: 'no_amount', field: 'amount' };
  }

  if (!isAmountWithinLimit(state.amount)) {
    return { reason: 'amount_too_large', field: 'amount' };
  }

  if ('' === state.description.trim()) {
    return { reason: 'no_description', field: 'description' };
  }

  if (state.isFileUploading) {
    return { reason: 'receipt_uploading' };
  }

  if (hasUnresolvedInvite(state)) {
    return { reason: 'invite_pending' };
  }

  // A payment edited to include more people: the split screen has no payment tab to fix it.
  if (
    SplitType.SETTLEMENT === state.splitType &&
    !isSettlementBetweenTwo(
      state.paidBy?.id,
      state.participants.map((p) => p.id),
    )
  ) {
    return { reason: 'settlement_parties', field: 'participants' };
  }

  // Everyone who paid left the expense: someone must be chosen, never picked silently.
  if (hasNoPayer(state)) {
    return { reason: 'no_payer' };
  }

  // What several people paid no longer adds up, e.g. after changing the amount.
  if (0 !== getPayersDifference(toInteger(state.amount), state.payers)) {
    return { reason: 'payers_mismatch', field: 'payers' };
  }

  // A value that can't be read counts as 0, which can add up without what was typed.
  if (!state.canSplitScreenClosed || hasUnreadableSplit(state)) {
    return SplitType.EQUAL === state.splitType
      ? { reason: 'nobody_in_split', field: 'split' }
      : { reason: 'split_mismatch', field: 'split' };
  }

  return undefined;
};
