import { SplitType } from '@prisma/client';

import { type useAddExpenseStore } from '@/store/addExpenseStore';

type FormState = ReturnType<typeof useAddExpenseStore.getState>;

/**
 * Everything the user can change in the add/edit form, as a string to compare: the form has
 * unsaved changes when it differs from the snapshot taken once the form was filled in.
 */
export const getFormSnapshot = (state: FormState) =>
  JSON.stringify([
    state.amountStr,
    state.description,
    state.category,
    state.currency,
    state.splitType,
    state.group?.id ?? null,
    state.paidBy?.id ?? null,
    // Who paid what, when several people did. Same order and no zeros, so equal lists match.
    state.payers
      ?.filter((payer) => 0 !== payer.paid)
      .sort((a, b) => a.userId - b.userId)
      .map((payer) => [payer.userId, payer.paid]) ?? null,
    state.participants.map((participant) => [
      participant.id,
      participant.amount ?? null,
      // You start without a value in an equal split, which is the same as being ticked
      participant.splitShare ?? (SplitType.EQUAL === state.splitType ? 1 : null),
    ]),
    state.fileKey ?? null,
    state.expenseDate?.getTime() ?? null,
    state.recurrence,
  ]);
