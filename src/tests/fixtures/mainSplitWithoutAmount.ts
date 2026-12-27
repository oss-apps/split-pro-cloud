/**
 * FROZEN COPY of what the add form's store did without an amount on main at d5065d88, for the
 * differential test. Do not edit: it is what the store must still do, except for main's bug.
 * Changing the split type kept every number as it was (`setSplitType`), someone new got 1 in an
 * equal split and 0 in any other (`addOrUpdateParticipant`), and the amount was split by those
 * numbers (`setAmount`). You are in the form without a number from the start.
 */
import { SplitType } from '@prisma/client';

import { type Participant, calculateParticipantSplit } from '~/store/addStore';

export type MainForm = { splitType: SplitType; participants: Participant[] };

export const mainForm = {
  setSplitType: (form: MainForm, splitType: SplitType): MainForm => ({ ...form, splitType }),
  setShare: (form: MainForm, id: number, splitShare: number): MainForm => ({
    ...form,
    participants: form.participants.map((p) => (p.id === id ? { ...p, splitShare } : p)),
  }),
  add: (form: MainForm, user: Participant): MainForm => ({
    ...form,
    participants: [
      ...form.participants,
      { ...user, splitShare: SplitType.EQUAL === form.splitType ? 1 : 0 },
    ],
  }),
  remove: (form: MainForm, id: number): MainForm => ({
    ...form,
    participants: form.participants.filter((p) => p.id !== id),
  }),
  /** What everyone gets back or owes once the amount is entered; null when it can't be saved. */
  save: ({ splitType, participants }: MainForm, amount: number, payer: Participant) => {
    const result = calculateParticipantSplit(amount, participants, splitType, payer);
    return result.canSplitScreenClosed ? result.participants.map((p) => p.amount) : null;
  },
};
