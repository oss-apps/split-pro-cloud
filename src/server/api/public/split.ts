import { SplitType } from '@prisma/client';
import { z } from 'zod/v4';

import { type Participant } from '~/store/addStore';
import { computeOwedCents, isValidOwed } from '~/utils/exactSplit';
import { type Payer, normalizePayers, toStoredParticipants } from '~/utils/multiPayer';
import { computePositions, toExpenseInput } from '~/utils/multiPayerSplit';
import { MAX_AMOUNT_CENTS, toFixedNumber } from '~/utils/numbers';
import { InvalidExpenseError } from '~/utils/splits';

import { ApiError } from './errors';
import {
  type Money,
  decimalStringSchema,
  formatMinor,
  parseAmount,
  parseHundredths,
  toMoney,
} from './money';

/**
 * Turns an API split (who shares, how, who paid) into the exact participant amounts the app
 * itself would send, with the same calculator (~/utils/exactSplit.ts): the web's
 * `calculateParticipantSplit` for one payer and `computePositions` for several. Callers never send
 * per-person cents except for an exact split, which must add up to the amount to the hundredth.
 */

export const API_SPLIT_TYPES = ['equal', 'exact', 'percent', 'shares'] as const;
export type ApiSplitType = (typeof API_SPLIT_TYPES)[number];

const SPLIT_TYPE_OF: Record<ApiSplitType, SplitType> = {
  equal: SplitType.EQUAL,
  exact: SplitType.EXACT,
  percent: SplitType.PERCENTAGE,
  shares: SplitType.SHARE,
};

export const API_SPLIT_TYPE_OF: Record<SplitType, string> = {
  [SplitType.EQUAL]: 'equal',
  [SplitType.EXACT]: 'exact',
  [SplitType.PERCENTAGE]: 'percent',
  [SplitType.SHARE]: 'shares',
  [SplitType.ADJUSTMENT]: 'adjustment',
  [SplitType.SETTLEMENT]: 'settlement',
};

const userIdSchema = z.number().int().positive();

export const splitSchema = z
  .object({
    type: z
      .enum(API_SPLIT_TYPES)
      .describe(
        "equal: everyone listed pays the same. exact: give each person's amount (must add up to the expense amount exactly). percent: give each person's percent (must add up to exactly 100). shares: give each person a number of shares (e.g. 2 and 1).",
      ),
    participants: z
      .array(
        z
          .object({
            user_id: userIdSchema.describe(
              'A person id from find_people / list_friends, or your own id from me',
            ),
            amount: decimalStringSchema
              .optional()
              .describe(
                'exact splits only: this person\'s share as a decimal string, e.g. "12.50"',
              ),
            percent: z
              .string()
              .max(40)
              .optional()
              .describe('percent splits only: e.g. "33.33" (at most 2 decimals)'),
            shares: z
              .string()
              .max(40)
              .optional()
              .describe('shares splits only: e.g. "2" or "1.5" (at most 2 decimals)'),
          })
          .strict(),
      )
      .min(1)
      .max(100)
      .optional()
      .describe(
        'Who shares the expense. Include yourself if you share it. Omit in a group to split between all its members. Someone who paid but is not listed pays without owing a share.',
      ),
  })
  .strict()
  .describe('How the expense is shared');

export type SplitSpec = z.infer<typeof splitSchema>;

export const payersSchema = z
  .array(
    z
      .object({
        user_id: userIdSchema,
        amount: decimalStringSchema.describe('What this person paid, e.g. "30.00"'),
      })
      .strict(),
  )
  .min(1)
  .max(100)
  .describe(
    'Only when several people paid: who paid how much. The amounts must add up to the expense amount exactly. Use paid_by instead when one person paid.',
  );

export type PayersSpec = z.infer<typeof payersSchema>;

/** Amounts as callers send them (decimal strings), or as stored (minor units) when resubmitted. */
type AmountIn = string | number;
const toMinor = (
  value: AmountIn,
  currency: string,
  field: string,
  options?: { allowZero?: boolean },
) => {
  if ('string' === typeof value) {
    return parseAmount(value, currency, field, options);
  }
  if (!Number.isSafeInteger(value) || 0 > value || (0 === value && !options?.allowZero)) {
    throw new Error(`Invalid stored amount for ${field}`);
  }
  return value;
};

export type BreakdownRow = { user_id: number; paid: Money; owed: Money; net: Money };

/** What the service is given, in the major units its API takes, and what it means per person. */
export type ComputedExpense = {
  amountMinor: number;
  splitType: SplitType;
  paidBy: number;
  /** For the service: each person's net (paid minus owed) in major units, like the web sends. */
  participants: { userId: number; amount: number }[];
  /** For the service: who paid what, in major units, only when several people paid. */
  payers?: { userId: number; amount: number }[];
  /** Per person, in hundredths. */
  rows: { userId: number; paid: number; owed: number; net: number }[];
};

const issue = (field: string, message: string) =>
  new ApiError('invalid_input', `${field}: ${message}`, {
    details: { issues: [{ field, message }] },
  });

const checkOnlyField = (
  type: ApiSplitType,
  participants: NonNullable<SplitSpec['participants']>,
) => {
  const allowed = { equal: null, exact: 'amount', percent: 'percent', shares: 'shares' }[type];
  participants.forEach((participant, index) => {
    (['amount', 'percent', 'shares'] as const).forEach((field) => {
      const value = participant[field];
      if (field === allowed && undefined === value) {
        throw issue(
          `split.participants[${index}].${field}`,
          `Required for a ${type} split: give every participant their ${field}`,
        );
      }
      if (field !== allowed && undefined !== value) {
        throw issue(
          `split.participants[${index}].${field}`,
          allowed
            ? `Not used by a ${type} split (it uses "${allowed}"): remove it`
            : `An equal split takes no amounts: remove it, or use type "exact", "percent" or "shares"`,
        );
      }
    });
  });
};

/**
 * Exact per-person amounts for an expense, computed like the app does. Throws an ApiError that
 * says what to fix when the input can't make a valid expense. `defaultParticipants` is who shares
 * it when the split lists nobody (a group's members); without it a split must list people.
 */
export const computeExpense = ({
  amount,
  currency,
  paidBy: paidByInput,
  payers: payersInput,
  split,
  callerId,
  defaultParticipants,
  multiPayerEnabled,
}: {
  amount: AmountIn;
  currency: string;
  paidBy?: number;
  payers?: { user_id: number; amount: AmountIn }[];
  split: SplitSpec;
  callerId: number;
  defaultParticipants?: number[];
  multiPayerEnabled: boolean;
}): ComputedExpense => {
  const amountMinor = toMinor(amount, currency, 'amount');
  const splitType = SPLIT_TYPE_OF[split.type];

  const listed = split.participants ?? defaultParticipants?.map((userId) => ({ user_id: userId }));
  if (!listed?.length) {
    throw issue(
      'split.participants',
      'List who shares the expense (user ids from find_people or list_friends, and yours from me). Only group expenses can leave it out to split between all members.',
    );
  }
  if (split.participants) {
    checkOnlyField(split.type, split.participants);
  }
  const duplicates = listed
    .map((p) => p.user_id)
    .filter((id, index, ids) => ids.indexOf(id) !== index);
  if (duplicates.length) {
    throw issue(
      'split.participants',
      `Each person can be listed once; repeated: ${[...new Set(duplicates)].join(', ')}`,
    );
  }

  // Who paid
  if (undefined !== paidByInput && undefined !== payersInput) {
    throw issue(
      'payers',
      'Send either paid_by (one person paid) or payers (several paid), not both',
    );
  }
  let payers: Payer[] | null = null;
  let paidBy = paidByInput ?? callerId;
  if (payersInput) {
    const ids = payersInput.map((payer) => payer.user_id);
    if (new Set(ids).size !== ids.length) {
      throw issue('payers', 'Each payer can be listed once');
    }
    const parsed = payersInput
      .map((payer, index) => ({
        userId: payer.user_id,
        paid: toMinor(payer.amount, currency, `payers[${index}].amount`, { allowZero: true }),
      }))
      .filter((payer) => 0 !== payer.paid);
    const total = parsed.reduce((sum, payer) => sum + payer.paid, 0);
    if (total !== amountMinor) {
      throw new ApiError(
        'amounts_do_not_add_up',
        `The payers' amounts add up to ${formatMinor(total)} but the expense amount is ${formatMinor(amountMinor)} (${total > amountMinor ? 'over' : 'short'} by ${formatMinor(Math.abs(total - amountMinor))}). Make them add up exactly.`,
        {
          details: {
            field: 'payers',
            total: toMoney(total, currency),
            expected: toMoney(amountMinor, currency),
            difference: toMoney(total - amountMinor, currency),
          },
        },
      );
    }
    if (1 < parsed.length && !multiPayerEnabled) {
      throw new ApiError(
        'multi_payer_disabled',
        'Expenses paid by several people are not enabled on this server yet. Record it with one payer (paid_by), or as separate expenses.',
      );
    }
    if (1 === parsed.length) {
      paidBy = parsed[0]!.userId;
    } else {
      payers = parsed.sort((a, b) => a.userId - b.userId);
    }
  }

  // Someone who paid without being listed shares nothing, like in the app.
  const payerIds = payers ? payers.map((payer) => payer.userId) : [paidBy];
  const people = [
    ...listed,
    ...payerIds
      .filter((id) => !listed.some((p) => p.user_id === id))
      .map((id) => ({ user_id: id, excluded: true as const })),
  ];

  // Each person's value in hundredths: of the currency (exact), of a percent, or of a share.
  const values = people.map((person, index) => {
    const field = `split.participants[${index}]`;
    if ('excluded' in person) {
      return 0;
    }
    const p = person as { amount?: string; percent?: string; shares?: string };
    switch (split.type) {
      case 'equal':
        return 100;
      case 'exact':
        return parseAmount(p.amount ?? '', currency, `${field}.amount`, { allowZero: true });
      case 'percent':
        return parseHundredths(p.percent ?? '', `${field}.percent`, 100);
      default:
        return parseHundredths(p.shares ?? '', `${field}.shares`, 1_000_000);
    }
  });
  // As the app's split inputs: 33.33 is exactly 3333/100 to the calculator (it reads the decimal).
  const inputs = people.map(
    (person, index) => ({ id: person.user_id, splitShare: values[index]! / 100 }) as Participant,
  );
  const total = values.reduce((sum, value) => sum + value, 0);

  // The sums that must be exact, checked in integers before the calculator sees them.
  if ('exact' === split.type && total !== amountMinor) {
    throw new ApiError(
      'amounts_do_not_add_up',
      `The exact amounts add up to ${formatMinor(total)} but the expense amount is ${formatMinor(amountMinor)} (${total > amountMinor ? 'over' : 'short'} by ${formatMinor(Math.abs(total - amountMinor))}). Change them to add up exactly, or use an equal, percent or shares split and let SplitPro compute the amounts.`,
      {
        details: {
          field: 'split.participants',
          total: toMoney(total, currency),
          expected: toMoney(amountMinor, currency),
          difference: toMoney(total - amountMinor, currency),
        },
      },
    );
  }
  if ('percent' === split.type && 10_000 !== total) {
    throw new ApiError(
      'amounts_do_not_add_up',
      `The percentages add up to ${formatMinor(total)}%, they must add up to exactly 100%. For thirds use "33.33", "33.33" and "33.34", or a shares split with 1 each.`,
      { details: { field: 'split.participants', total_percent: formatMinor(total) } },
    );
  }
  if ('shares' === split.type && 0 === total) {
    throw issue('split.participants', 'At least one person needs more than 0 shares');
  }
  try {
    if (payers) {
      const positions = computePositions(amountMinor, inputs, splitType, payers);
      const input = toExpenseInput(positions);
      return verify({
        amountMinor,
        splitType,
        paidBy: input.paidBy,
        participants: input.participants,
        payers: input.payers,
        rows: positions.map((p) => ({ userId: p.userId, paid: p.paid, owed: p.owed, net: p.net })),
      });
    }

    const { owed, canSplitScreenClosed } = computeOwedCents(amountMinor, inputs, splitType, paidBy);
    if (!canSplitScreenClosed) {
      throw new ApiError(
        'amounts_do_not_add_up',
        'The split does not add up to the expense amount.',
      );
    }
    const rows = inputs.map((p, index) => {
      const paid = p.id === paidBy ? amountMinor : 0;
      return { userId: p.id, paid, owed: owed[index]!, net: paid - owed[index]! };
    });
    return verify({
      amountMinor,
      splitType,
      paidBy,
      participants: rows.map((row) => ({
        userId: row.userId,
        amount: toFixedNumber(row.net) || 0,
      })),
      rows,
    });
  } catch (error) {
    if (error instanceof InvalidExpenseError) {
      throw new ApiError(
        /add up|do not match/i.test(error.message) ? 'amounts_do_not_add_up' : 'invalid_input',
        error.message,
      );
    }
    throw error;
  }
};

/**
 * Never hands the service anything that isn't exact: what people owe adds up to the amount, what
 * they paid adds up to the amount, nets add up to zero, and the service's own validation accepts
 * it unchanged (no rounding correction). A failure here is a bug, so nothing is saved.
 */
const verify = (expense: ComputedExpense): ComputedExpense => {
  const { amountMinor, rows, splitType, paidBy, participants, payers } = expense;
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const owed = rows.map((row) => row.owed);
  const ok =
    sum(owed) === amountMinor &&
    sum(rows.map((row) => row.paid)) === amountMinor &&
    0 === sum(rows.map((row) => row.net)) &&
    rows.every((row) => row.net === row.paid - row.owed && Math.abs(row.net) <= MAX_AMOUNT_CENTS) &&
    isValidOwed(amountMinor, owed, splitType);

  // The same validation the service runs before saving; it must keep every amount as computed.
  const normalized = normalizePayers(
    toFixedNumber(amountMinor),
    paidBy,
    participants.map((p) => p.userId),
    payers,
  );
  const stored = toStoredParticipants({
    amount: toFixedNumber(amountMinor),
    paidBy,
    participants,
    payers: normalized,
    splitType,
  });
  const unchanged = stored.every((row, index) => row.amount === rows[index]!.net);

  if (!ok || !unchanged) {
    throw new Error('Computed split is not exact');
  }
  return expense;
};

export const toBreakdown = (rows: ComputedExpense['rows'], currency: string): BreakdownRow[] =>
  rows.map((row) => ({
    user_id: row.userId,
    paid: toMoney(row.paid, currency),
    owed: toMoney(row.owed, currency),
    net: toMoney(row.net, currency),
  }));
