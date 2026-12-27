import { SplitType } from '@prisma/client';

import { enterAmount, parseAmountText, toLatinDigits } from './amountInput';

/** Exact amounts and adjustments are money; percentages and shares are plain numbers. */
export const isMoneySplit = (splitType: SplitType) =>
  SplitType.EXACT === splitType || SplitType.ADJUSTMENT === splitType;

/**
 * A typed split value as it is stored, on the web and in the app. Empty text counts as 0. Money is
 * read and rounded to cents like every amount (./amountInput). In a percentage or share a comma is
 * always the decimal point (`33,333`): they have no thousands. Null when it can't be read, so it
 * must be fixed before the split is used.
 */
export const parseSplitValue = (
  text: string,
  splitType: SplitType,
  currency?: string,
  locale?: string,
) => {
  const trimmed = toLatinDigits(text).trim();
  if ('' === trimmed) {
    return 0;
  }

  // Too many digits for a number give Infinity, which can't be used either
  const readable = (value: number) => (Number.isFinite(value) ? value : null);

  if (!isMoneySplit(splitType)) {
    return /^(\d+([.,٫]\d*)?|[.,٫]\d+)$/.test(trimmed)
      ? readable(Number(trimmed.replace(/[,٫]/, '.')))
      : null;
  }

  const options = { currency, locale };
  return null === parseAmountText(trimmed, options)
    ? null
    : readable(enterAmount(trimmed, options).amount);
};
