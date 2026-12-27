import {
  type Group,
  type RecurringFrequency,
  RecurringStatus,
  SplitType,
  type User,
} from '@prisma/client';
import { create } from 'zustand';
import { toAmountText } from '~/utils/amountInput';
import {
  type DefaultSplit,
  getGroupDefaultSplit,
  isDefaultSplitType,
  resolveDefaultSplit,
} from '~/utils/defaultSplit';
import { type DraftKey, keyForDraft } from '~/utils/draftKey';
import { computeOwedCents, isValidOwed, splitByWeights } from '~/utils/exactSplit';
import { type Payer, getPrimaryPayer, getStoredPayers } from '~/utils/multiPayer';
import { toAnchoredAmounts, toExpenseInput } from '~/utils/multiPayerSplit';
import {
  MAX_AMOUNT_CENTS,
  isAmountWithinLimit,
  sumHundredths,
  toFixedNumber,
  toInteger,
} from '~/utils/numbers';
import { InvalidExpenseError } from '~/utils/splits';

export type Participant = User & { amount?: number; splitShare?: number };

/** A split without an amount: its values as on the screen when they were last changed by hand. */
type SplitBeforeAmount = {
  splitType: SplitType;
  participants: Array<Participant>;
  /** Who was unticked or given a 0. Anyone else at 0 just has no value yet. */
  leftOutIds: number[];
};

/**
 * An expense as it was opened for editing. While its amount, currency, payer, participants and
 * split type are the same as loaded (also after changing one and back) and no split value was
 * edited, it is shown and saved with its stored cents, even if today's rounding would distribute
 * them differently.
 */
type EditSnapshot = {
  amountCents: number;
  currency: string;
  paidById: number;
  splitType: SplitType;
  participants: Array<Participant>;
  /** The stored payers in cents, by user id, when several people paid; else null. */
  payers: Payer[] | null;
  /**
   * For an expense paid by several people: the stored participant amounts (major units), saved
   * unchanged while the form matches. `participants` holds them as if `paidById` paid it all.
   */
  storedParticipants?: Array<{ userId: number; amount: number }>;
};

/** How the selected group's default split fit its members, shown under the split. */
export type DefaultSplitHint = {
  splitType: DefaultSplit['splitType'];
  addedIds: number[];
  outdated: boolean;
};

interface AddExpenseState {
  amount: number;
  amountStr: string;
  currentUser: User | undefined;
  splitType: SplitType;
  group: Group | undefined;
  participants: Array<Participant>;
  description: string;
  currency: string;
  /** The user's default currency, restored for every new expense. */
  preferredCurrency: string | undefined;
  /**
   * Whether this form's currency was picked by hand or loaded from the expense being edited. Only
   * an untouched currency follows the selected group.
   */
  currencyTouched: boolean;
  /**
   * Whether this form's split was changed by hand or loaded from the expense being edited. Only an
   * untouched split takes the selected group's default.
   */
  splitTouched: boolean;
  /** The split changed by hand, put back when the group is selected again. */
  manualSplit: DefaultSplit | undefined;
  /**
   * Values of the manual split given to pending invites that left the form because a group was
   * selected, by placeholder id. Each goes to the invitee if they are in the form once the invite
   * returns, else it is dropped. Until then the split can't be changed or saved.
   */
  pendingInviteSplit: Record<number, number>;
  defaultSplitHint: DefaultSplitHint | undefined;
  /**
   * Split values typed in the app that can't be read as an amount, as typed, by user id. They count
   * as 0 in the split, so it can't be saved or changed to another type until they are fixed (see
   * `getUnreadableSplit`).
   */
  unreadableSplit: { splitType: SplitType; texts: Record<number, string> } | undefined;
  category: string;
  categoryTouched: boolean;
  nameOrEmail: string;
  paidBy: User | undefined;
  /**
   * When several people paid: what each of them paid, in cents with the expense's sign, by user
   * id. `paidBy` is then the primary payer (who paid the most), and the participant amounts are
   * worked out as if they paid it all, like for one payer; the payers only change who is owed
   * what when saving. Null when `paidBy` paid it all.
   */
  payers: Payer[] | null;
  /** Whether the payers sheet is open, e.g. opened on save because the payers don't add up. */
  payersScreenOpen: boolean;
  /** The expense being edited belongs to a repeating rule (even a stopped one): one payer only. */
  hasRecurringRule: boolean;
  showFriends: boolean;
  isFileUploading: boolean;
  fileKey?: string;
  canSplitScreenClosed: boolean;
  splitScreenOpen: boolean;
  expenseDate: Date | undefined;
  /** How the expense repeats, or null if it doesn't. */
  recurrence: RecurringFrequency | null;
  /**
   * How the expense being edited repeated when it was opened. An edit only changes how it repeats
   * when this was changed.
   */
  loadedRecurrence: RecurringFrequency | null | undefined;
  /** The key this form's new expense was last sent with, so a retry of it is saved once. */
  saveKey: DraftKey | null;
  /** Bumped on every reset. Async work started for an older form must not write to a newer one. */
  formGeneration: number;
  /**
   * The allocation that split type switches rebuild from, kept until a value changes. Switching to a
   * type that can't express it (e.g. equal) and back then restores the same cents.
   */
  splitTypeSource: Array<Participant> | undefined;
  /**
   * Without an amount nobody owes anything yet, so another split type can't be worked out from what
   * they owe. It is worked out from this instead (`getSplitIn`), again when the amount is entered.
   * Dropped by the first change after that.
   */
  splitBeforeAmount: SplitBeforeAmount | undefined;
  /** Dropped as soon as a split value or the participants change. */
  editSnapshot: EditSnapshot | undefined;
  actions: {
    setAmount: (amount: number) => void;
    setAmountStr: (amountStr: string) => void;
    setSplitType: (splitType: SplitType) => void;
    setGroup: (group: Group | undefined) => void;
    /** Splits with everyone in the group, using its default split unless the split was touched. */
    selectGroup: (group: Group, members: Array<User>) => void;
    addOrUpdateParticipant: (user: Participant) => void;
    /** Keeps a split value that can't be read, as typed. Without a text, it was fixed. */
    setUnreadableSplit: (userId: number, text?: string) => void;
    /** Starts over with these people, split equally between all of them. */
    setParticipants: (participants: Array<Participant>) => void;
    removeParticipant: (userId: number) => void;
    replaceParticipant: (fromId: number, user: User) => void;
    removeLastParticipant: () => void;
    setCurrency: (currency: string) => void;
    setPreferredCurrency: (currency: string) => void;
    setCategory: (category: string) => void;
    setNameOrEmail: (nameOrEmail: string) => void;
    /** One person paid it all. Clears what several people paid. */
    setPaidBy: (user: User) => void;
    /** Several people paid, in cents with the expense's sign. One payer is `setPaidBy`. */
    setPayers: (payers: Payer[]) => void;
    setPayersScreenOpen: (open: boolean) => void;
    setCurrentUser: (user: User) => void;
    setDescription: (description: string) => void;
    setFileUploading: (isFileUploading: boolean) => void;
    setFileKey: (fileKey: string) => void;
    resetState: () => void;
    setSplitScreenOpen: (splitScreenOpen: boolean) => void;
    setExpenseDate: (expenseDate: Date | undefined) => void;
    setRecurrence: (recurrence: RecurringFrequency | null) => void;
  };
}

/** The payer must be a participant. Without them, the current user (or else anyone left) pays. */
const getPayerAmong = (
  participants: Array<Participant>,
  paidBy: User | undefined,
  currentUser: User | undefined,
) =>
  [paidBy, currentUser].find(
    (user) => user && participants.some((participant) => participant.id === user.id),
  ) ?? participants[0];

const isSameParticipantSet = (a: Array<{ id: number }>, b: Array<{ id: number }>) =>
  a.length === b.length && a.every((participant) => b.some((other) => other.id === participant.id));

/** Payers who paid something, by user id, so equal lists compare equal. */
const normalizedPayers = (payers: Payer[] | null) =>
  payers ? payers.filter((payer) => 0 !== payer.paid).sort((a, b) => a.userId - b.userId) : null;

const isSamePayers = (a: Payer[] | null, b: Payer[] | null) =>
  JSON.stringify(normalizedPayers(a)) === JSON.stringify(normalizedPayers(b));

/** Whether the form still holds the financial inputs of the expense as it was opened. */
export const matchesEditSnapshot = (
  state: Pick<
    AddExpenseState,
    'editSnapshot' | 'amount' | 'currency' | 'paidBy' | 'splitType' | 'participants' | 'payers'
  >,
): state is typeof state & { editSnapshot: EditSnapshot } => {
  const snapshot = state.editSnapshot;
  return (
    !!snapshot &&
    toInteger(state.amount) === snapshot.amountCents &&
    state.currency === snapshot.currency &&
    state.paidBy?.id === snapshot.paidById &&
    state.splitType === snapshot.splitType &&
    isSameParticipantSet(state.participants, snapshot.participants) &&
    isSamePayers(state.payers ?? null, snapshot.payers ?? null)
  );
};

/**
 * The participants to save: the stored ones while the expense is unchanged, else the form's.
 * A new expense saves someone who deleted their account only with a share or as the payer: a row
 * with nothing would only record them in it, and keep a repeating one from going on. An edit keeps
 * the rows it has, so saving it unchanged leaves the expense as it was.
 */
export const getParticipantsToSave = (
  state: Pick<
    AddExpenseState,
    | 'editSnapshot'
    | 'loadedRecurrence'
    | 'amount'
    | 'currency'
    | 'paidBy'
    | 'splitType'
    | 'participants'
    | 'payers'
  >,
) => {
  if (matchesEditSnapshot(state)) {
    return state.editSnapshot.participants;
  }

  // Only an expense opened for editing has it, as null when it doesn't repeat
  if (undefined !== state.loadedRecurrence) {
    return state.participants;
  }

  return state.participants.filter(
    (p) => !p.deletedAt || 0 !== toInteger(p.amount ?? 0) || p.id === state.paidBy?.id,
  );
};

/** Shows the stored cents again when a change returns the form to the expense as it was opened. */
const withEditSnapshot = <T extends Partial<AddExpenseState>>(state: AddExpenseState, next: T) => {
  const merged = { ...state, ...next };
  if (!matchesEditSnapshot(merged)) {
    return next;
  }

  return {
    ...next,
    participants: merged.editSnapshot.participants,
    canSplitScreenClosed: true,
  };
};

/**
 * The payers still in the expense. Someone who left takes what they paid with them, so the rest
 * no longer add up and must be fixed by hand: nothing is moved to anyone else.
 */
const keepPayers = (
  state: Pick<AddExpenseState, 'payers' | 'paidBy'>,
  participants: Array<Participant>,
): Payer[] | null => {
  const isIn = (userId: number) => participants.some((p) => p.id === userId);
  if (!state.payers) {
    // One payer: exactly as before several payers existed (the current user, or else anyone
    // left, pays when the payer leaves).
    return null;
  }
  // Everyone who paid left: none chosen ([]) rather than someone picked silently.
  return state.payers.filter((payer) => isIn(payer.userId));
};

/** Whether "Paid by" has nobody: the payer left the expense and no one was chosen since. */
export const hasNoPayer = (state: Pick<AddExpenseState, 'payers'>) =>
  !!state.payers && 0 === state.payers.length;

/** The message shown until someone is chosen in "Paid by". */
export const NO_PAYER_MESSAGE = 'Choose who paid';

/**
 * The participant amounts for the same owed shares with `to` as the payer: what each person owes
 * is (all of it for the payer) minus their amount, and stays exactly that. Changing who paid
 * never changes who owes what, also for shares the split inputs can't express (e.g. imported or
 * stored ones). Null when the amounts aren't a complete split yet, or wouldn't fit int4.
 */
const withSameShares = (
  state: Pick<
    AddExpenseState,
    'amount' | 'participants' | 'paidBy' | 'splitType' | 'canSplitScreenClosed'
  >,
  to: User,
) => {
  const amountCents = toInteger(state.amount);
  // A payment's payer owes nothing, so its shares do depend on who paid.
  if (
    0 === amountCents ||
    SplitType.SETTLEMENT === state.splitType ||
    !state.canSplitScreenClosed
  ) {
    return null;
  }
  const nets = state.participants.map((p) => {
    const owed = (p.id === state.paidBy?.id ? amountCents : 0) - toInteger(p.amount ?? 0);
    return (p.id === to.id ? amountCents : 0) - owed;
  });
  if (nets.some((net) => !Number.isSafeInteger(net) || MAX_AMOUNT_CENTS < Math.abs(net))) {
    return null;
  }
  return {
    participants: state.participants.map((p, index) => ({
      ...p,
      amount: toFixedNumber(nets[index]!) || 0,
    })),
    canSplitScreenClosed: true,
  };
};

const splitWithParticipants = (
  state: AddExpenseState,
  participants: Array<Participant>,
  splitType = state.splitType,
) => {
  const payers = keepPayers(state, participants);
  const primaryId = payers?.length ? getPrimaryPayer(payers) : undefined;
  // With nobody chosen, the split is still worked out with someone (shares don't depend on who
  // paid), but nothing can be saved until a payer is chosen.
  const paidBy =
    participants.find((p) => p.id === primaryId) ??
    getPayerAmong(participants, state.paidBy, state.currentUser);

  return {
    paidBy,
    payers,
    splitType,
    splitTypeSource: undefined,
    splitBeforeAmount: undefined,
    editSnapshot: undefined,
    defaultSplitHint: undefined,
    ...calculateParticipantSplit(state.amount, participants, splitType, paidBy),
  };
};

const getSplitBeforeAmount = (state: AddExpenseState): SplitBeforeAmount =>
  state.splitBeforeAmount ?? {
    splitType: state.splitType,
    participants: state.participants,
    // An adjustment of 0 leaves nobody out
    leftOutIds:
      SplitType.ADJUSTMENT === state.splitType
        ? []
        : state.participants.filter((p) => 0 === p.splitShare).map((p) => p.id),
  };

const toEqualSplit = (before: SplitBeforeAmount): SplitBeforeAmount => ({
  ...before,
  splitType: SplitType.EQUAL,
  participants: before.participants.map((p) => ({
    ...p,
    splitShare: before.leftOutIds.includes(p.id) ? 0 : 1,
  })),
});

/**
 * Whether another split type starts even: nothing was typed, or someone in the split has no value
 * yet and would be left out by it (an adjustment of 0 leaves nobody out).
 */
const startsEven = ({ splitType, participants, leftOutIds }: SplitBeforeAmount, to: SplitType) =>
  SplitType.EQUAL === splitType ||
  (to !== splitType &&
    SplitType.ADJUSTMENT !== to &&
    participants.some((p) => !p.splitShare && !leftOutIds.includes(p.id)));

/** An equal split as another type, as if the type was changed after entering the amount. */
const getEvenSplit = (
  participants: Array<Participant>,
  amount: number,
  splitType: SplitType,
): Array<Participant> => {
  if (SplitType.SHARE === splitType) {
    return participants;
  }
  if (0 === amount && SplitType.PERCENTAGE !== splitType) {
    return participants.map((p) => ({ ...p, splitShare: 0 }));
  }
  // Percentages don't need an amount: those of 100.00 have two decimals and add up
  const total = 0 === amount ? 100 : amount;
  const owed = splitByWeights(toInteger(total), participants);
  const even = calculateSplitShareBasedOnAmount(
    total,
    participants.map((p, index) => ({
      ...p,
      amount: toFixedNumber(0 > total ? owed[index]! : -owed[index]!),
    })),
    splitType,
  );
  return participants.map((p, index) => ({ ...p, splitShare: even[index]!.splitShare }));
};

/** The same proportions in the smallest whole shares, e.g. 1 and 3 for 25% and 75%, if possible. */
const toSmallShares = (participants: Array<Participant>): Array<Participant> => {
  const values = participants.map((p) => p.splitShare ?? 0);
  const smallest = Math.min(...values.filter((value) => 0 !== value));
  const shares = values.map((value) => value / smallest);
  return shares.every((share) => 0 <= share && Number.isInteger(share)) && 0 < smallest
    ? participants.map((p, index) => ({ ...p, splitShare: shares[index] }))
    : participants;
};

/**
 * The split in another type: who is in it for an equal one, else the values typed by hand as they
 * are, or an even split.
 */
const getSplitIn = (
  before: SplitBeforeAmount,
  amount: number,
  splitType: SplitType,
): Array<Participant> => {
  if (before.splitType === splitType) {
    return before.participants;
  }
  if (SplitType.EQUAL === splitType) {
    return toEqualSplit(before).participants;
  }
  if (startsEven(before, splitType)) {
    return getEvenSplit(toEqualSplit(before).participants, amount, splitType);
  }
  return SplitType.SHARE === splitType && SplitType.PERCENTAGE === before.splitType
    ? toSmallShares(before.participants)
    : before.participants;
};

/** The split on the screen, whatever it was worked out from. */
const getSplitOnScreen = (state: AddExpenseState): SplitBeforeAmount => {
  const before = getSplitBeforeAmount(state);
  return startsEven(before, state.splitType)
    ? toEqualSplit(before)
    : { ...before, splitType: state.splitType, participants: state.participants };
};

const splitWithoutAmount = (state: AddExpenseState, splitBeforeAmount: SplitBeforeAmount) => ({
  ...splitWithParticipants(state, getSplitIn(splitBeforeAmount, 0, state.splitType)),
  splitBeforeAmount,
});

/** The split on the screen with someone's value changed: a 0 leaves them out, except as adjustment. */
const changeByHand = (
  state: AddExpenseState,
  participants: Array<Participant>,
  { id, splitShare }: Participant,
): SplitBeforeAmount => {
  const { leftOutIds } = getSplitBeforeAmount(state);
  const others = leftOutIds.filter((leftOutId) => leftOutId !== id);
  const isAdjustmentOfZero = SplitType.ADJUSTMENT === state.splitType && !splitShare;
  return {
    splitType: state.splitType,
    participants,
    leftOutIds: isAdjustmentOfZero ? leftOutIds : 0 === splitShare ? [...others, id] : others,
  };
};

/** Removes or replaces people. */
const updatePeople = (
  state: AddExpenseState,
  update: (participants: Array<Participant>) => Array<Participant>,
  getNewId = (id: number) => id,
) => {
  if (0 !== state.amount) {
    return splitWithParticipants(state, update(state.participants));
  }
  // Values typed before looking at the equal split come back in their own type
  const before =
    SplitType.EQUAL === state.splitType ? getSplitBeforeAmount(state) : getSplitOnScreen(state);
  return splitWithoutAmount(state, {
    ...before,
    participants: update(before.participants),
    leftOutIds: before.leftOutIds.map(getNewId),
  });
};

/** The split as changed by hand, kept while it is one a group could also use as its default. */
const touchSplit = (participants: Array<Participant>, splitType: SplitType) => ({
  splitTouched: true,
  manualSplit: isDefaultSplitType(splitType)
    ? {
        splitType,
        shares: Object.fromEntries(
          participants.map((p) => [
            p.id,
            // Without a value, someone is in an equal split but has no percentage or share.
            SplitType.EQUAL === splitType ? (0 === p.splitShare ? 0 : 1) : p.splitShare ?? 0,
          ]),
        ),
      }
    : undefined,
  defaultSplitHint: undefined,
});

/**
 * The split changed by hand, with a participant's value moved to who replaced them (an invite that
 * returned their account) or dropped when they left the form, so selecting a group later never
 * applies a value to the wrong person.
 */
const moveInManualSplit = (
  manualSplit: DefaultSplit | undefined,
  fromId: number,
  toId?: number,
): DefaultSplit | undefined => {
  if (undefined === manualSplit?.shares[fromId]) {
    return manualSplit;
  }

  const { [fromId]: value, ...shares } = manualSplit.shares;
  return {
    ...manualSplit,
    shares: undefined === toId || undefined === value ? shares : { ...shares, [toId]: value },
  };
};

/** Moves the values of pending invites out of a manual split, e.g. when a group replaces them. */
const takePendingInvites = (
  manualSplit: DefaultSplit | undefined,
  pendingInviteSplit: Record<number, number>,
) => {
  if (!manualSplit) {
    return { manualSplit, pendingInviteSplit };
  }

  const entries = Object.entries(manualSplit.shares);
  const isInvite = ([id]: [string, number]) => isPendingInvite({ id: Number(id) });
  return {
    manualSplit: {
      ...manualSplit,
      shares: Object.fromEntries(entries.filter((entry) => !isInvite(entry))),
    },
    pendingInviteSplit: {
      ...pendingInviteSplit,
      ...Object.fromEntries(entries.filter(isInvite)),
    },
  };
};

const withoutPendingInvite = (pendingInviteSplit: Record<number, number>, placeholderId: number) =>
  Object.fromEntries(
    Object.entries(pendingInviteSplit).filter(([id]) => Number(id) !== placeholderId),
  );

/** The manual split applied to these participants, as when its group is selected. */
const applyManualSplit = (
  state: AddExpenseState,
  manualSplit: DefaultSplit,
  participants: Array<Participant>,
) => {
  const resolved = resolveDefaultSplit(
    manualSplit,
    participants.map((p) => p.id),
  );
  return splitWithParticipants(
    state,
    participants.map((p, index) => ({ ...p, splitShare: resolved.shares[index] ?? 0 })),
    resolved.splitType,
  );
};

/** The split values that can't be read, by user id, of the people and split type in the form. */
export const getUnreadableSplit = (
  state: Pick<AddExpenseState, 'unreadableSplit' | 'splitType' | 'participants'>,
): Record<number, string> => {
  const { unreadableSplit } = state;
  if (unreadableSplit?.splitType !== state.splitType) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(unreadableSplit.texts).filter(([id]) =>
      state.participants.some((p) => p.id === Number(id)),
    ),
  );
};

export const hasUnreadableSplit = (state: Parameters<typeof getUnreadableSplit>[0]) =>
  0 < Object.keys(getUnreadableSplit(state)).length;

/** Moves someone's unreadable value to who replaced them, or drops it when they left the form. */
const moveUnreadableSplit = (
  unreadableSplit: AddExpenseState['unreadableSplit'],
  fromId: number,
  toId?: number,
): AddExpenseState['unreadableSplit'] => {
  const text = unreadableSplit?.texts[fromId];
  if (!unreadableSplit || undefined === text) {
    return unreadableSplit;
  }
  const { [fromId]: _, ...texts } = unreadableSplit.texts;
  return { ...unreadableSplit, texts: undefined === toId ? texts : { ...texts, [toId]: text } };
};

/** Whether an invite in the form or in its split hasn't returned yet, so it can't be saved. */
export const hasUnresolvedInvite = (
  state: Pick<AddExpenseState, 'participants' | 'manualSplit' | 'pendingInviteSplit'>,
) =>
  state.participants.some(isPendingInvite) ||
  Object.keys(state.manualSplit?.shares ?? {}).some((id) => isPendingInvite({ id: Number(id) })) ||
  0 < Object.keys(state.pendingInviteSplit).length;

/** Whether the split waits for an invite that left the form, so it can't be changed yet. */
export const isSplitWaitingForInvite = (state: Pick<AddExpenseState, 'pendingInviteSplit'>) =>
  0 < Object.keys(state.pendingInviteSplit).length;

/**
 * Whether the split type can be changed. The new split is built from what everyone owes now, so not
 * while that isn't known: a value can't be read, or the amount, a share or what someone gets back
 * is too large to be stored. Without an amount the values are kept as they are.
 */
export const canSwitchSplitType = (
  state: Pick<
    AddExpenseState,
    'amount' | 'participants' | 'splitType' | 'paidBy' | 'unreadableSplit' | 'pendingInviteSplit'
  >,
) =>
  !hasUnreadableSplit(state) &&
  !isSplitWaitingForInvite(state) &&
  (0 === state.amount ||
    (isAmountWithinLimit(state.amount) &&
      !computeNets(state.amount, state.participants, state.splitType, state.paidBy).tooLarge));

/**
 * An invite whose placeholder left the form when a group was selected has returned. Its value goes
 * to the invitee if they are in the form (e.g. a group member) and have no value of their own,
 * else it is dropped. Nobody is added to the form.
 */
const resolvePendingInvite = (
  state: AddExpenseState,
  placeholderId: number,
  user: User,
): Partial<AddExpenseState> => {
  const value = state.pendingInviteSplit[placeholderId];
  if (undefined === value) {
    return {};
  }

  const pendingInviteSplit = withoutPendingInvite(state.pendingInviteSplit, placeholderId);
  const { manualSplit } = state;
  const isParticipant = state.participants.some((p) => p.id === user.id);
  if (!manualSplit || !isParticipant || undefined !== manualSplit.shares[user.id]) {
    return {
      pendingInviteSplit,
      unreadableSplit: moveUnreadableSplit(state.unreadableSplit, placeholderId),
    };
  }

  const withInvitee = { ...manualSplit, shares: { ...manualSplit.shares, [user.id]: value } };
  return {
    ...applyManualSplit(state, withInvitee, state.participants),
    manualSplit: withInvitee,
    pendingInviteSplit,
    unreadableSplit: moveUnreadableSplit(state.unreadableSplit, placeholderId, user.id),
  };
};

/** An untouched currency follows the group, and goes back to the user's without one. */
const getGroupCurrency = (state: AddExpenseState, group: Group | undefined) => {
  if (state.currencyTouched) {
    return state.currency;
  }

  const currency = group
    ? group.defaultCurrency
    : state.preferredCurrency ?? state.currentUser?.currency ?? state.currency;
  return currency ?? state.currency;
};

/**
 * The amount's text once the currency is `currency`. What was typed may read as another amount in
 * it (`1.500` is 1.5 in USD and 1500 in JPY), so it becomes the amount as it is saved, in cents.
 */
const getAmountStr = (state: AddExpenseState, currency: string) => {
  // An empty field stays empty, and a refund's minus stays without an amount yet
  if (currency === state.currency || /^[-−]?$/.test(state.amountStr)) {
    return state.amountStr;
  }
  const amount = toFixedNumber(toInteger(state.amount));
  return amount ? toAmountText(amount) : '';
};

export const useAddExpenseStore = create<AddExpenseState>()((set) => ({
  amount: 0,
  amountStr: '',
  splitType: SplitType.EQUAL,
  group: undefined,
  participants: [],
  currency: 'USD',
  preferredCurrency: undefined,
  currencyTouched: false,
  splitTouched: false,
  manualSplit: undefined,
  pendingInviteSplit: {},
  defaultSplitHint: undefined,
  unreadableSplit: undefined,
  category: 'general',
  categoryTouched: false,
  nameOrEmail: '',
  paidBy: undefined,
  payers: null,
  payersScreenOpen: false,
  hasRecurringRule: false,
  currentUser: undefined,
  description: '',
  showFriends: true,
  isFileUploading: false,
  fileKey: undefined,
  canSplitScreenClosed: true,
  splitScreenOpen: false,
  expenseDate: undefined,
  recurrence: null,
  loadedRecurrence: undefined,
  saveKey: null,
  formGeneration: 0,
  splitTypeSource: undefined,
  splitBeforeAmount: undefined,
  editSnapshot: undefined,
  actions: {
    setAmount: (amount) =>
      set((s) => {
        const { participants, canSplitScreenClosed } = calculateParticipantSplit(
          amount,
          s.splitBeforeAmount
            ? getSplitIn(s.splitBeforeAmount, amount, s.splitType)
            : s.participants,
          s.splitType,
          s.paidBy,
        );

        return withEditSnapshot(s, {
          amount,
          participants,
          canSplitScreenClosed,
          splitTypeSource: undefined,
        });
      }),
    setAmountStr: (amountStr) => set({ amountStr }),
    setSplitType: (splitType) =>
      set((state) => {
        if (!canSwitchSplitType(state)) {
          return {};
        }

        if (0 === state.amount) {
          const splitBeforeAmount = getSplitBeforeAmount(state);
          const participants = getSplitIn(splitBeforeAmount, 0, splitType);
          return {
            splitType,
            unreadableSplit: undefined,
            splitBeforeAmount,
            participants,
            canSplitScreenClosed: true,
            ...touchSplit(participants, splitType),
          };
        }

        const source = state.splitTypeSource ?? state.participants;
        const participants = calculateSplitShareBasedOnAmount(
          state.amount,
          source,
          splitType,
          state.paidBy,
        );

        return withEditSnapshot(state, {
          splitType,
          unreadableSplit: undefined,
          splitTypeSource: source,
          splitBeforeAmount: undefined,
          ...touchSplit(participants, splitType),
          ...calculateParticipantSplit(state.amount, participants, splitType, state.paidBy),
        });
      }),
    setGroup: (group) =>
      set((s) => {
        if (s.currencyTouched) {
          return { group, defaultSplitHint: undefined };
        }

        const currency = getGroupCurrency(s, group);
        return withEditSnapshot(s, {
          group,
          currency,
          amountStr: getAmountStr(s, currency),
          defaultSplitHint: undefined,
        });
      }),
    selectGroup: (group, members) =>
      set((s) => {
        const { currentUser } = s;
        if (!currentUser) {
          return {};
        }

        const participants: Array<Participant> = [
          currentUser,
          ...members.filter((member) => member.id !== currentUser.id),
        ];
        const state = { ...s, group, currency: getGroupCurrency(s, group) };
        const amountStr = getAmountStr(s, state.currency);
        // Pending invites aren't group members. Their values wait for the invite to return.
        const { manualSplit, pendingInviteSplit } = takePendingInvites(
          s.manualSplit,
          s.pendingInviteSplit,
        );
        const split = s.splitTouched ? manualSplit : getGroupDefaultSplit(group);
        // Members who deleted their account start out of the split, unless it was ticked by hand
        const leftOutIds = participants
          .filter(
            (p) => p.deletedAt && !(s.splitTouched && undefined !== manualSplit?.shares[p.id]),
          )
          .map((p) => p.id);
        if (!split) {
          return {
            group,
            currency: state.currency,
            amountStr,
            manualSplit,
            pendingInviteSplit,
            ...splitWithParticipants(
              state,
              participants.map((p) => ({ ...p, splitShare: leftOutIds.includes(p.id) ? 0 : 1 })),
              SplitType.EQUAL,
            ),
          };
        }

        const resolved = resolveDefaultSplit(
          split,
          participants.map((p) => p.id),
          leftOutIds,
        );
        return {
          group,
          currency: state.currency,
          amountStr,
          manualSplit,
          pendingInviteSplit,
          ...splitWithParticipants(
            state,
            participants.map((p, index) => ({ ...p, splitShare: resolved.shares[index] ?? 0 })),
            resolved.splitType,
          ),
          defaultSplitHint: s.splitTouched
            ? undefined
            : {
                splitType: split.splitType,
                addedIds: resolved.addedIds,
                outdated: resolved.outdated,
              },
        };
      }),
    addOrUpdateParticipant: (user) =>
      set((state) => {
        const participants = [...state.participants];
        const userIndex = participants.findIndex((p) => p.id === user.id);
        if (userIndex === -1) {
          const added = (splitType: SplitType) => ({
            ...user,
            splitShare: splitType === SplitType.EQUAL ? 1 : 0,
          });
          if (0 !== state.amount) {
            return splitWithParticipants(state, [...participants, added(state.splitType)]);
          }
          const shown = getSplitOnScreen(state);
          return splitWithoutAmount(state, {
            ...shown,
            participants: [...shown.participants, added(shown.splitType)],
            leftOutIds: shown.leftOutIds.filter((id) => id !== user.id),
          });
        }

        if (isSplitWaitingForInvite(state)) {
          return {};
        }

        // Updating someone already in the split is a change to their split value.
        participants[userIndex] = user;
        return {
          ...splitWithParticipants(state, participants),
          splitBeforeAmount:
            0 === state.amount ? changeByHand(state, participants, user) : undefined,
          ...touchSplit(participants, state.splitType),
        };
      }),
    setUnreadableSplit: (userId, text) =>
      set((state) => {
        const texts =
          state.unreadableSplit?.splitType === state.splitType ? state.unreadableSplit.texts : {};
        const { [userId]: _, ...others } = texts;
        return {
          unreadableSplit: {
            splitType: state.splitType,
            texts: undefined === text ? others : { ...others, [userId]: text },
          },
        };
      }),
    setParticipants: (_participants) =>
      set((state) => {
        // The new form is split equally between everyone, whatever the split was before (e.g. the
        // percentages of a group that was just removed): a 0 here would leave someone out of it.
        const participants = _participants.map((p) => ({ ...p, splitShare: 1 }));
        return splitWithParticipants(state, participants, SplitType.EQUAL);
      }),
    removeLastParticipant: () => {
      set((state) => {
        if (state.participants.length === 1) return {};
        const removed = state.participants.at(-1);
        return {
          ...updatePeople(state, (people) => people.slice(0, -1)),
          manualSplit: removed
            ? moveInManualSplit(state.manualSplit, removed.id)
            : state.manualSplit,
          unreadableSplit: removed
            ? moveUnreadableSplit(state.unreadableSplit, removed.id)
            : state.unreadableSplit,
        };
      });
    },
    removeParticipant: (userId) => {
      set((state) => {
        const manualSplit = moveInManualSplit(state.manualSplit, userId);
        const pendingInviteSplit = withoutPendingInvite(state.pendingInviteSplit, userId);
        const unreadableSplit = moveUnreadableSplit(state.unreadableSplit, userId);
        if (!state.participants.some((p) => p.id === userId)) {
          return { manualSplit, pendingInviteSplit, unreadableSplit };
        }

        return {
          ...updatePeople(state, (people) => people.filter((p) => p.id !== userId)),
          manualSplit,
          pendingInviteSplit,
          unreadableSplit,
        };
      });
    },
    replaceParticipant: (fromId, user) =>
      set((state) => {
        if (!state.participants.some((p) => p.id === fromId)) {
          return resolvePendingInvite(state, fromId, user);
        }

        // Keeps the position, split value and payer choice. If they were already added, the
        // placeholder just goes away.
        const isAlreadyParticipant = state.participants.some((p) => p.id === user.id);
        const replace = (people: Array<Participant>) =>
          people.flatMap((p) => {
            if (p.id !== fromId) {
              return [p];
            }

            return isAlreadyParticipant
              ? []
              : [{ ...user, splitShare: p.splitShare, amount: p.amount }];
          });
        const paidBy = state.paidBy?.id === fromId ? user : state.paidBy;

        return {
          ...updatePeople({ ...state, paidBy }, replace, (id) =>
            fromId === id && !isAlreadyParticipant ? user.id : id,
          ),
          // Someone already in the form keeps their own value, as they do in the split.
          manualSplit: moveInManualSplit(
            state.manualSplit,
            fromId,
            isAlreadyParticipant ? undefined : user.id,
          ),
          unreadableSplit: moveUnreadableSplit(
            state.unreadableSplit,
            fromId,
            isAlreadyParticipant ? undefined : user.id,
          ),
        };
      }),
    setCurrency: (currency) =>
      set((s) =>
        withEditSnapshot(s, {
          currency,
          currencyTouched: true,
          amountStr: getAmountStr(s, currency),
        }),
      ),
    setPreferredCurrency: (preferredCurrency) => set({ preferredCurrency }),
    setCategory: (category) => set({ category, categoryTouched: true }),
    setNameOrEmail: (nameOrEmail) => set({ nameOrEmail, showFriends: nameOrEmail.length > 0 }),
    setPaidBy: (paidBy) =>
      set((s) => {
        if (!s.participants.some((p) => p.id === paidBy.id)) {
          return {};
        }
        // Picking the current payer again must not recalculate, e.g. an imported uneven split.
        if (paidBy.id === s.paidBy?.id && !s.payers) {
          return {};
        }

        return withEditSnapshot(s, {
          paidBy,
          payers: null,
          splitTypeSource: undefined,
          ...(withSameShares(s, paidBy) ??
            calculateParticipantSplit(s.amount, s.participants, s.splitType, paidBy)),
        });
      }),
    setPayers: (_payers) =>
      set((s) => {
        const payers = normalizedPayers(_payers) ?? [];
        if (
          0 === payers.length ||
          SplitType.SETTLEMENT === s.splitType ||
          payers.some((payer) => !s.participants.some((p) => p.id === payer.userId))
        ) {
          return {};
        }

        const primary = s.participants.find((p) => p.id === getPrimaryPayer(payers))!;
        if (1 === payers.length && primary.id === s.paidBy?.id && !s.payers) {
          return {};
        }
        // Who paid only changes who is owed what: everyone keeps the share they owe, held as if the
        // primary payer paid it all, like for one payer. Someone who paid it all is a plain
        // single-payer expense.
        return withEditSnapshot(s, {
          paidBy: primary,
          payers: 1 === payers.length ? null : payers,
          splitTypeSource: undefined,
          ...(withSameShares(s, primary) ??
            calculateParticipantSplit(s.amount, s.participants, s.splitType, primary)),
        });
      }),
    setPayersScreenOpen: (payersScreenOpen) => set({ payersScreenOpen }),
    setCurrentUser: (currentUser) =>
      set((s) => {
        const cUser = s.participants.find((p) => p.id === currentUser.id);
        const participants = [...s.participants];

        if (!cUser) {
          participants.push(currentUser);
        }
        return {
          currentUser,
          paidBy: currentUser,
          payers: null,
          participants,
          // It must have the same people
          splitBeforeAmount: cUser ? s.splitBeforeAmount : undefined,
        };
      }),
    setDescription: (description) =>
      set((s) => ({
        description,
        category: s.categoryTouched || s.description === description ? s.category : 'general',
      })),
    setFileUploading: (isFileUploading) => set({ isFileUploading }),
    setFileKey: (fileKey) => set({ fileKey }),
    resetState: () => {
      set((s) => ({
        amount: 0,
        amountStr: '',
        participants: s.currentUser ? [s.currentUser] : [],
        paidBy: s.currentUser,
        payers: null,
        payersScreenOpen: false,
        hasRecurringRule: false,
        description: '',
        currency: s.preferredCurrency ?? s.currentUser?.currency ?? s.currency,
        currencyTouched: false,
        splitTouched: false,
        manualSplit: undefined,
        pendingInviteSplit: {},
        defaultSplitHint: undefined,
        unreadableSplit: undefined,
        fileKey: undefined,
        isFileUploading: false,
        category: 'general',
        categoryTouched: false,
        splitType: SplitType.EQUAL,
        group: undefined,
        nameOrEmail: '',
        showFriends: true,
        canSplitScreenClosed: true,
        splitScreenOpen: false,
        expenseDate: undefined,
        recurrence: null,
        loadedRecurrence: undefined,
        saveKey: null,
        formGeneration: s.formGeneration + 1,
        splitBeforeAmount: undefined,
        splitTypeSource: undefined,
        editSnapshot: undefined,
      }));
    },
    setSplitScreenOpen: (splitScreenOpen) => set({ splitScreenOpen }),
    setExpenseDate: (expenseDate) => set({ expenseDate }),
    setRecurrence: (recurrence) => set({ recurrence }),
  },
}));

/** Remaining percentage to assign, compared in hundredths so float noise never blocks a split. */
export function getRemainingPercentage(participants: Array<Participant>) {
  return (10_000 - sumHundredths(participants.map((p) => p.splitShare ?? 0))) / 100;
}

/** What everyone is owed (+) or owes (-) in cents, and whether any of it is too large to store. */
const computeNets = (
  amount: number,
  participants: Array<Participant>,
  splitType: SplitType,
  paidBy: User | undefined,
) => {
  const amountCents = toInteger(amount);
  const result = computeOwedCents(amountCents, participants, splitType, paidBy?.id);
  const nets = participants.map((p, index) =>
    p.id === paidBy?.id ? amountCents - result.owed[index]! : 0 - result.owed[index]!,
  );
  // A net beyond int4 can't be saved (an adjustment can make the payer's exceed the amount).
  const fits = nets.every((net) => Math.abs(net) <= MAX_AMOUNT_CENTS);
  return {
    nets,
    fits,
    canSplitScreenClosed: result.canSplitScreenClosed,
    tooLarge: !fits || (!result.canSplitScreenClosed && !!result.tooLarge),
  };
};

/**
 * The participant amounts (major units) for a split: what each person is owed (+) or owes (-)
 * with `paidBy` paying the amount. The shares come from the exact calculator in
 * ~/utils/exactSplit.ts (integer cents, largest remainders, ties to the lower user id), so they
 * never depend on the order of `participants` and no rounding correction crosses zero.
 */
export function calculateParticipantSplit(
  amount: number,
  participants: Array<Participant>,
  splitType: SplitType,
  paidBy?: User,
) {
  if (amount === 0) return { participants, canSplitScreenClosed: true };

  const { nets, fits, canSplitScreenClosed } = computeNets(amount, participants, splitType, paidBy);

  return {
    participants: participants.map((p, index) => ({
      ...p,
      amount: fits ? toFixedNumber(nets[index]!) || 0 : 0,
    })),
    canSplitScreenClosed: canSplitScreenClosed && fits,
  };
}

type ExpenseToEdit = {
  amount: number;
  splitType: SplitType;
  category: string;
  currency: string;
  name: string;
  expenseDate: Date;
  fileKey: string | null;
  group: Group | null;
  paidByUser: User;
  expenseParticipants: Array<{ amount: number; paid?: number | null; user: User }>;
  recurring?: { frequency: RecurringFrequency; status: RecurringStatus } | null;
};

/** The form state for editing a stored expense. Its participant cents are kept as stored. */
export const getEditFormState = (expense: ExpenseToEdit) => {
  const amount = toFixedNumber(expense.amount);
  // A stopped rule only records where the expense came from.
  const recurrence =
    expense.recurring && RecurringStatus.STOPPED !== expense.recurring.status
      ? expense.recurring.frequency
      : null;
  const stored = expense.expenseParticipants.map((participant) => ({
    ...participant.user,
    amount: toFixedNumber(participant.amount),
  }));
  const payers = getStoredPayers(
    expense.expenseParticipants.map((participant) => ({
      userId: participant.user.id,
      amount: participant.amount,
      paid: participant.paid ?? null,
    })),
  );
  // Several people paid: the split inputs come from the shares, as if the primary payer paid it
  // all, exactly like for one payer. The payers are kept apart.
  const anchored = payers
    ? toAnchoredAmounts(
        expense.amount,
        expense.expenseParticipants.map((participant) => ({
          userId: participant.user.id,
          paid: participant.paid ?? 0,
          net: participant.amount,
        })),
        expense.paidByUser.id,
      )
    : undefined;
  // Very old expenses may lack the payer's row. It is implied by everyone else's.
  const withPayer = anchored
    ? stored.map((participant, index) => ({
        ...participant,
        amount: toFixedNumber(anchored[index]!.amount),
      }))
    : stored.some((participant) => participant.id === expense.paidByUser.id)
      ? stored
      : [
          ...stored,
          {
            ...expense.paidByUser,
            amount: toFixedNumber(
              -expense.expenseParticipants.reduce(
                (total, participant) => total + participant.amount,
                0,
              ),
            ),
          },
        ];

  const participants = calculateSplitShareBasedOnAmount(
    amount,
    withPayer,
    expense.splitType,
    expense.paidByUser,
  );

  return {
    amount,
    amountStr: toAmountText(amount),
    canSplitScreenClosed: true,
    category: expense.category,
    categoryTouched: true,
    currency: expense.currency,
    // An edit keeps its stored currency, whatever the group's default.
    currencyTouched: true,
    // And its stored split, whatever the group's default.
    splitTouched: true,
    manualSplit: undefined,
    pendingInviteSplit: {},
    defaultSplitHint: undefined,
    unreadableSplit: undefined,
    description: expense.name,
    expenseDate: expense.expenseDate,
    recurrence,
    loadedRecurrence: recurrence,
    fileKey: expense.fileKey ?? undefined,
    group: expense.group ?? undefined,
    paidBy: expense.paidByUser,
    payers,
    payersScreenOpen: false,
    // Only an expense linked to a rule has it loaded.
    hasRecurringRule: !!expense.recurring,
    participants,
    showFriends: false,
    splitType: expense.splitType,
    splitBeforeAmount: undefined,
    splitTypeSource: undefined,
    editSnapshot: {
      amountCents: expense.amount,
      currency: expense.currency,
      paidById: expense.paidByUser.id,
      splitType: expense.splitType,
      participants,
      payers,
      storedParticipants: payers
        ? stored.map((participant) => ({ userId: participant.id, amount: participant.amount }))
        : undefined,
    },
  } satisfies Partial<AddExpenseState>;
};

/** Whether async work started for form `generation` may still write to the form. */
export const isCurrentForm = (generation: number) =>
  generation === useAddExpenseStore.getState().formGeneration;

/**
 * The key to send the form's new expense with: the same one while `input` is unchanged, and a new
 * one once it changes or the form is reset.
 */
export const getSaveKey = (input: unknown, newKey: () => string) => {
  const saveKey = keyForDraft(useAddExpenseStore.getState().saveKey, JSON.stringify(input), newKey);
  useAddExpenseStore.setState({ saveKey });
  return saveKey.key;
};

const MAX_WHOLE_SHARE = 100;

/**
 * Rebuilds the split inputs from participant amounts, e.g. when editing an expense or switching
 * split type. Works on what each person owes of the absolute amount, so a refund rebuilds the same
 * inputs as the matching expense; `calculateParticipantSplit` re-applies the sign.
 *
 * Readable inputs (whole percentages, 1:2 shares) are only used when they give back exactly the
 * same cents. Otherwise the inputs keep the exact ratios, and the split screen rounds them for
 * display only, so opening and saving an expense never moves a cent.
 */
export function calculateSplitShareBasedOnAmount(
  amount: number,
  participants: Array<Participant>,
  splitType: SplitType,
  paidBy?: User,
) {
  const sign = 0 > amount ? -1 : 1;
  const totalCents = toInteger(Math.abs(amount));
  const cents = participants.map((p) => toInteger(p.amount ?? 0));
  // What each person owes towards the expense, in cents of the absolute amount.
  const owed = participants.map((p, index) =>
    toInteger(sign * ((paidBy?.id === p.id ? amount : 0) - toFixedNumber(cents[index] ?? 0))),
  );
  const withShares = (shares: number[]) =>
    participants.map((p, index) => ({ ...p, splitShare: shares[index] ?? 0 }));
  const keepsCents = (candidate: Array<Participant>) =>
    calculateParticipantSplit(amount, candidate, splitType, paidBy).participants.every(
      (p, index) => toInteger(p.amount ?? 0) === cents[index],
    );
  // The first candidate that keeps every cent, else the last one, which is exact.
  const pick = (...candidates: number[][]) => {
    const rebuilt = candidates.map(withShares);
    return rebuilt.find(keepsCents) ?? rebuilt[rebuilt.length - 1] ?? [...participants];
  };

  switch (splitType) {
    case SplitType.EQUAL:
      return pick(owed.map((owedCents) => (0 === owedCents ? 0 : 1)));

    case SplitType.PERCENTAGE: {
      if (0 === totalCents) {
        return pick(owed.map(() => 0));
      }

      // Percentages with `decimals` decimals, with the rounding remainder on the largest share so
      // they add up to exactly 100%.
      const toPercentages = (decimals: number) => {
        const scale = 10 ** decimals;
        const units = owed.map((owedCents) => Math.round((owedCents / totalCents) * 100 * scale));
        const remainder = 100 * scale - units.reduce((total, value) => total + value, 0);
        const largest = units.indexOf(Math.max(...units));
        if (-1 !== largest && Math.abs(remainder) <= participants.length) {
          units[largest] = (units[largest] ?? 0) + remainder;
        }
        return units.map((value) => value / scale);
      };

      // Whole percentages first, e.g. 43% rather than 42.96% when both give the same cents.
      return pick(
        toPercentages(0),
        toPercentages(1),
        toPercentages(2),
        owed.map((owedCents) => (owedCents / totalCents) * 100),
      );
    }

    case SplitType.SHARE: {
      // Relative to the smallest non-zero share, which becomes 1.
      const positive = owed.filter((owedCents) => 0 < owedCents);
      const minOwed = positive.length ? Math.min(...positive) : 0;
      if (0 === minOwed) {
        return pick(owed.map(() => 0));
      }

      // The smallest whole numbers that give the same cents, e.g. 2 and 3 rather than 1 and 1.5,
      // even when a leftover cent hides the exact ratio (31.17 and 46.76 of 77.93). Each candidate
      // gives the smallest share one more, while every share stays at most 100.
      const wholeShares = Array.from({ length: MAX_WHOLE_SHARE }, (_, index) =>
        owed.map((owedCents) => Math.round((owedCents * (index + 1)) / minOwed)),
      ).filter((shares) => shares.every((share) => MAX_WHOLE_SHARE >= Math.abs(share)));

      return pick(
        ...wholeShares,
        owed.map((owedCents) => Math.round((owedCents / minOwed) * 100) / 100),
        owed.map((owedCents) => owedCents / minOwed),
      );
    }

    case SplitType.EXACT:
      return pick(owed.map((owedCents) => toFixedNumber(owedCents)));

    case SplitType.ADJUSTMENT: {
      // Everyone gets the smallest share equally, plus their difference from it as adjustment.
      const minOwed = owed.length ? Math.min(...owed) : 0;

      return pick(owed.map((owedCents) => toFixedNumber(owedCents - minOwed)));
    }

    default:
      return [...participants];
  }
}

/** Split inputs are kept exact, so the split screen rounds them for display. */
export const formatSplitShare = (splitShare: number | undefined) =>
  undefined === splitShare ? undefined : String(Math.round(splitShare * 100) / 100);

/**
 * Whether "Paid by" offers several people: for an expense (not a payment) that doesn't repeat,
 * with at least two people who can pay. An expense that several people already paid always shows
 * it, so it can be read and changed back. The app passes `enabled` from the server's config, which
 * is false until it loads.
 */
export const canChooseSeveralPayers = (
  state: Pick<
    AddExpenseState,
    'payers' | 'splitType' | 'recurrence' | 'hasRecurringRule' | 'participants'
  >,
  enabled = true,
) =>
  !!state.payers?.length ||
  (enabled &&
    SplitType.SETTLEMENT !== state.splitType &&
    !state.recurrence &&
    !state.hasRecurringRule &&
    2 <= state.participants.filter((p) => !isPendingInvite(p)).length);

/** An invited friend is a placeholder with a negative id until the invite returns their account. */
export const isPendingInvite = (participant: { id: number }) => 0 > participant.id;

let lastPlaceholderId = 0;

/**
 * Adds an invited email as a placeholder participant until the invite returns their account. Every
 * invite has its own placeholder, so overlapping invites only replace or remove their own. A result
 * for a form that was reset in the meantime is dropped.
 */
export const inviteParticipant = async (
  email: string,
  invite: (email: string) => Promise<User>,
) => {
  const { formGeneration, actions } = useAddExpenseStore.getState();
  lastPlaceholderId -= 1;
  const placeholderId = lastPlaceholderId;
  actions.addOrUpdateParticipant({
    id: placeholderId,
    name: email,
    email,
    emailVerified: new Date(),
    image: null,
    currency: 'USD',
    deletedAt: null,
    createdAt: null,
  });

  try {
    const user = await invite(email);
    if (!isCurrentForm(formGeneration)) {
      return;
    }

    actions.replaceParticipant(placeholderId, user);
    // Keep anything typed since, e.g. the next email to invite.
    if (email === useAddExpenseStore.getState().nameOrEmail) {
      actions.setNameOrEmail('');
    }
  } catch (error) {
    if (!isCurrentForm(formGeneration)) {
      return;
    }

    actions.removeParticipant(placeholderId);
    throw error;
  }
};

type UploadUrlInput = { fileName: string; fileType: string; fileSize: number };

/**
 * Uploads a receipt for the current form. The form is captured before anything async, including
 * `prepare` (e.g. checking the image), so resetting the form at any point aborts the upload and
 * drops its result.
 */
export const uploadReceipt = async (
  file: { name: string; type: string; size: number } & BodyInit,
  getUploadUrl: (input: UploadUrlInput) => Promise<{ fileUrl: string; key: string }>,
  prepare?: () => Promise<unknown>,
): Promise<'uploaded' | 'failed' | 'stale'> => {
  const { formGeneration, actions } = useAddExpenseStore.getState();
  const controller = new AbortController();
  const unsubscribe = useAddExpenseStore.subscribe((state) => {
    if (state.formGeneration !== formGeneration) {
      controller.abort();
    }
  });
  const isCurrent = () => !controller.signal.aborted && isCurrentForm(formGeneration);

  actions.setFileUploading(true);
  try {
    await prepare?.();
    if (!isCurrent()) {
      return 'stale';
    }

    const { fileUrl, key } = await getUploadUrl({
      fileName: file.name,
      fileType: file.type,
      fileSize: file.size,
    });
    if (!isCurrent()) {
      return 'stale';
    }

    const response = await fetch(fileUrl, { method: 'PUT', body: file, signal: controller.signal });
    if (!isCurrent()) {
      return 'stale';
    }

    if (!response.ok) {
      return 'failed';
    }

    actions.setFileKey(key);
    return 'uploaded';
  } catch (error) {
    if (!isCurrent()) {
      return 'stale';
    }

    throw error;
  } finally {
    unsubscribe();
    if (isCurrentForm(formGeneration)) {
      actions.setFileUploading(false);
    }
  }
};

/**
 * How the form's expense should repeat, as saved: for a new expense only when it repeats, for an
 * edit only when that was changed (`null` stops it).
 */
export const getRecurrenceToSave = (
  state: Pick<AddExpenseState, 'recurrence' | 'loadedRecurrence' | 'splitType'>,
  timezone: string,
) => {
  const recurrence = SplitType.SETTLEMENT === state.splitType ? null : state.recurrence;
  if (recurrence === (state.loadedRecurrence ?? null)) {
    return undefined;
  }
  return recurrence ? { frequency: recurrence, timezone } : null;
};

/**
 * Who paid and the participant amounts to send for the form's expense, in major units like the
 * API takes them, plus `payers` when several people paid.
 *
 * With several payers, everyone's share is the one shown on the split screen (what they owe as if
 * the primary payer paid it all, from the exact calculator or as stored), and their amount is what
 * they paid minus that share. It is checked the way the server checks it, so what is saved is
 * exactly what was shown, or nothing is: this throws `InvalidExpenseError` instead.
 */
export const getExpenseToSave = (
  state: Pick<
    AddExpenseState,
    | 'editSnapshot'
    | 'loadedRecurrence'
    | 'amount'
    | 'currency'
    | 'paidBy'
    | 'payers'
    | 'splitType'
    | 'participants'
    | 'canSplitScreenClosed'
  >,
): {
  paidBy: number;
  participants: Array<{ userId: number; amount: number }>;
  payers?: Array<{ userId: number; amount: number }>;
} => {
  if (!state.paidBy || hasNoPayer(state)) {
    throw new InvalidExpenseError(NO_PAYER_MESSAGE);
  }
  if (!state.payers) {
    return {
      paidBy: state.paidBy.id,
      participants: getParticipantsToSave(state).map((p) => ({
        userId: p.id,
        amount: p.amount ?? 0,
      })),
    };
  }

  // Unchanged: its stored rows and payers, so saving it moves nothing.
  if (matchesEditSnapshot(state) && state.editSnapshot.storedParticipants) {
    return {
      paidBy: state.editSnapshot.paidById,
      participants: state.editSnapshot.storedParticipants,
      payers: (state.editSnapshot.payers ?? []).map((payer) => ({
        userId: payer.userId,
        amount: toFixedNumber(payer.paid),
      })),
    };
  }

  const amountCents = toInteger(state.amount);
  const payers = normalizedPayers(state.payers) ?? [];
  if (SplitType.SETTLEMENT === state.splitType) {
    throw new InvalidExpenseError('A payment has only one payer');
  }
  if (!Number.isSafeInteger(amountCents) || 0 === amountCents) {
    throw new InvalidExpenseError('Enter an amount to split');
  }
  if (payers.some((payer) => !state.participants.some((p) => p.id === payer.userId))) {
    throw new InvalidExpenseError('Every payer must be part of the expense');
  }
  if (payers.some((payer) => !Number.isSafeInteger(payer.paid) || 0 > payer.paid * amountCents)) {
    throw new InvalidExpenseError('Paid amounts must have the same sign as the expense');
  }
  if (payers.reduce((sum, payer) => sum + payer.paid, 0) !== amountCents) {
    throw new InvalidExpenseError('Paid amounts must add up to the expense amount');
  }
  if (getPrimaryPayer(payers) !== state.paidBy.id) {
    throw new InvalidExpenseError('The payer must be whoever paid the most');
  }
  if (!state.canSplitScreenClosed) {
    throw new InvalidExpenseError('The split does not add up to the expense amount');
  }

  // Each share as shown: what they owe with the primary payer paying it all.
  const paidById = new Map(payers.map((payer) => [payer.userId, payer.paid]));
  const positions = state.participants.map((p) => {
    const owed = (p.id === state.paidBy?.id ? amountCents : 0) - toInteger(p.amount ?? 0);
    const paid = paidById.get(p.id) ?? 0;
    return { userId: p.id, paid, owed, net: paid - owed, deleted: !!p.deletedAt };
  });
  if (
    !isValidOwed(
      amountCents,
      positions.map((position) => position.owed),
      state.splitType,
    ) ||
    positions.some((position) => MAX_AMOUNT_CENTS < Math.abs(position.net))
  ) {
    throw new InvalidExpenseError('The split does not add up to the expense amount');
  }

  // Like one payer: a new expense leaves out deleted accounts that neither owe nor paid.
  const kept =
    undefined === state.loadedRecurrence
      ? positions.filter(
          (position) => !position.deleted || 0 !== position.net || 0 !== position.paid,
        )
      : positions;
  return toExpenseInput(kept.map(({ userId, paid, owed, net }) => ({ userId, paid, owed, net })));
};
