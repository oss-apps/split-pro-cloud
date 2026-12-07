import { type Payer } from './multiPayer';
import { MAX_AMOUNT_CENTS } from './numbers';

/**
 * The "Paid by: multiple people" sheet: what each person paid, as typed. Values are read as the
 * decimals they were written as, straight into integer cents, so no float ever decides whether
 * the paid amounts add up. Like split amounts, they are typed as positive amounts, also for a
 * refund; the expense's sign is applied when they become payers.
 */

/** What each participant typed, by user id. A missing or empty value is nothing paid. */
export type PayerDraft = Record<number, string>;

const MONEY_INPUT = /^(\d*)(?:[.,](\d{0,2}))?$/;

/**
 * Cents for a typed amount: `12`, `12.3`, `12,34` and `.5` read exactly; empty is 0. Null for
 * anything else: a sign, an exponent, more than 2 decimals, or more than an amount can hold.
 */
export const parsePaidCents = (value: string): number | null => {
  const trimmed = value.trim();
  if ('' === trimmed) {
    return 0;
  }
  const match = MONEY_INPUT.exec(trimmed);
  if (!match) {
    return null;
  }
  const [, whole = '', fraction = ''] = match;
  if ('' === whole && '' === fraction) {
    return null;
  }
  const cents = BigInt(whole || '0') * 100n + BigInt(fraction.padEnd(2, '0'));
  return cents > BigInt(MAX_AMOUNT_CENTS) ? null : Number(cents);
};

/** Cents as an input value, e.g. 8000 as `80` and 4050 as `40.50`; the sign is dropped. */
export const formatPaidCents = (cents: number) => {
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const fraction = abs % 100;
  return 0 === fraction ? String(whole) : `${whole}.${String(fraction).padStart(2, '0')}`;
};

export type PayerDraftStatus = {
  /** What the valid values add up to, in cents (positive). */
  paidCents: number;
  /** What is left to assign: positive when short, negative when over, 0 when exact. */
  remainingCents: number;
  /** Participants whose value can't be read as an amount. */
  invalidIds: number[];
  /** The payers to save, in cents with the expense's sign, by user id; only those who paid. */
  payers: Payer[];
  /** Whether the values can be saved: all readable, and they add up to the amount exactly. */
  isExact: boolean;
};

/**
 * Where the sheet stands for an expense of `amountCents`: what is left, what is over, and whether
 * Done can be pressed. Only participants' values count, so someone who left the expense can't pay.
 */
export const getPayerDraftStatus = (
  amountCents: number,
  draft: PayerDraft,
  participantIds: number[],
): PayerDraftStatus => {
  const sign = 0 > amountCents ? -1 : 1;
  const values = participantIds.map((userId) => ({
    userId,
    cents: parsePaidCents(draft[userId] ?? ''),
  }));
  const invalidIds = values.filter((value) => null === value.cents).map((value) => value.userId);
  const paying = values
    .filter((value): value is { userId: number; cents: number } => !!value.cents)
    .sort((a, b) => a.userId - b.userId);
  // Each value is at most int4, so the sum is exact in a double for any realistic group; checked.
  const paidCents = paying.reduce((sum, value) => sum + value.cents, 0);
  const remainingCents = Math.abs(amountCents) - paidCents;

  return {
    paidCents,
    remainingCents,
    invalidIds,
    payers: paying.map((value) => ({ userId: value.userId, paid: sign * value.cents })),
    isExact:
      Number.isSafeInteger(amountCents) &&
      0 !== amountCents &&
      Number.isSafeInteger(paidCents) &&
      0 === invalidIds.length &&
      0 === remainingCents &&
      0 < paying.length,
  };
};

/** The sheet's starting values: the payers chosen before, or empty to start over. */
export const toPayerDraft = (payers: Payer[] | null): PayerDraft =>
  Object.fromEntries((payers ?? []).map((payer) => [payer.userId, formatPaidCents(payer.paid)]));

/** What the payers add up to, minus the amount: 0 when they match, in cents of the expense. */
export const getPayersDifference = (amountCents: number, payers: Payer[] | null) =>
  payers ? payers.reduce((sum, payer) => sum + payer.paid, 0) - amountCents : 0;
