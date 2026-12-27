import { SplitType } from '@prisma/client';

import { leaveAmountText, toAmountText } from '~/utils/amountInput';
import { isMoneySplit, parseSplitValue } from '~/utils/splitValue';

import { type Participant, formatSplitShare, useAddExpenseStore } from './addStore';

/**
 * Puts a typed split value in the form, on the web and in the app. One that can't be read counts as
 * 0 and blocks saving.
 */
export const enterSplitText = (participant: Participant, text: string) => {
  const { splitType, currency, actions } = useAddExpenseStore.getState();
  const value = parseSplitValue(text, splitType, currency);
  actions.addOrUpdateParticipant({ ...participant, splitShare: value ?? 0 });
  actions.setUnreadableSplit(participant.id, null === value ? text : undefined);
};

/** The text a split input starts with. Exact amounts show as stored, the others rounded. */
export const getSplitInputText = (participant: Participant, splitType: SplitType) =>
  toAmountText(
    (SplitType.EXACT === splitType
      ? participant.splitShare?.toString()
      : formatSplitShare(participant.splitShare)) ?? '',
  );

/** What a split input holds once it is left: money as it was read, like every amount. */
export const leaveSplitText = (text: string, splitType: SplitType, currency: string) =>
  isMoneySplit(splitType) ? leaveAmountText(text, { currency }) : text;
