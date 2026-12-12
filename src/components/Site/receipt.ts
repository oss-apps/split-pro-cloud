import { SplitType } from '@prisma/client';

import { computeOwedCents } from '~/utils/exactSplit';

/** The homepage's "last cent" receipt: an equal split with the app's own split calculator. */

export const RECEIPT_NAMES = ['Alex', 'Finn', 'Mia', 'Jo', 'Sam'] as const;

/** A total like "100", "100.5" or "99,99" (up to 999999.99) in cents, or null. */
export const parseReceiptTotal = (value: string) => {
  const normalized = value.trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{0,2})?$/.test(normalized)) {
    return null;
  }
  const [units = '0', fraction = ''] = normalized.split('.');
  return Number(units) * 100 + Number(fraction.padEnd(2, '0'));
};

/**
 * Everyone's share in cents, in the order of `RECEIPT_NAMES`, adding up to `cents`. The split
 * gives leftover cents to the lowest ids, so ids count down: the extra cent goes to the last
 * people, as in the dinner example above it (Mia pays 33.34).
 */
export const splitReceipt = (cents: number, people: number) =>
  computeOwedCents(
    cents,
    Array.from({ length: people }, (_, index) => ({ id: people - index, splitShare: 1 })),
    SplitType.EQUAL,
  ).owed;

/** 3334 → "33.34" */
export const formatCents = (cents: number) =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
