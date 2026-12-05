import { SplitType, type User } from '@prisma/client';

import { type Participant, calculateParticipantSplit } from '~/store/addStore';
import { toFixedNumber, toInteger } from './numbers';

/**
 * PROTOTYPE (feasibility study, not for merge): the money math for an expense paid by several
 * people. All amounts are integer cents, like the stored `Expense.amount` and
 * `ExpenseParticipant.amount`.
 *
 * Model: each participant has `paid` (what they put in) and `owed` (their share of the split).
 * The stored participant amount stays what it is today, the net `paid - owed`, so the nets of an
 * expense add up to zero. With one payer this is exactly today's convention (the payer's net is
 * `amount - ownShare`, everyone else's is `-share`).
 */

export class InvalidPayersError extends Error {}

export type Payer = { userId: number; paid: number };

export type ParticipantPosition = { userId: number; paid: number; owed: number; net: number };

/** One side of a balance row as `updateBalances` writes it: positive means `friendId` owes `userId`. */
export type BalanceRow = { userId: number; friendId: number; amount: number };

/** A debt created by the expense: `from` owes `to` `amount` cents (always > 0). */
export type Transfer = { from: number; to: number; amount: number };

const validatePayers = (amount: number, participantIds: number[], payers: Payer[]) => {
  if (0 === payers.length) {
    throw new InvalidPayersError('An expense needs at least one payer');
  }
  if (new Set(payers.map((payer) => payer.userId)).size !== payers.length) {
    throw new InvalidPayersError('Payers must be unique');
  }
  if (payers.some((payer) => !participantIds.includes(payer.userId))) {
    throw new InvalidPayersError('Every payer must be a participant');
  }
  if (payers.some((payer) => !Number.isSafeInteger(payer.paid))) {
    throw new InvalidPayersError('Paid amounts must be whole cents');
  }
  // A refund (negative amount) is paid back to the payers: every paid amount takes its sign.
  const sign = 0 > amount ? -1 : 1;
  if (payers.some((payer) => 0 > payer.paid * sign)) {
    throw new InvalidPayersError('Paid amounts must have the same sign as the expense');
  }
  if (payers.reduce((sum, payer) => sum + payer.paid, 0) !== amount) {
    throw new InvalidPayersError('Paid amounts must add up to the expense amount');
  }
};

/**
 * Each participant's paid, owed and net cents for an expense split by `splitType`.
 *
 * The shares come from the same `calculateParticipantSplit` the web and app use today (computed
 * against an "anchor" payer), so rounding is identical: with a single payer the nets are exactly
 * what the app stores now.
 */
export const computePositions = (
  amountCents: number,
  participants: Participant[],
  splitType: SplitType,
  payers: Payer[],
): ParticipantPosition[] => {
  validatePayers(
    amountCents,
    participants.map((participant) => participant.id),
    payers,
  );

  if (SplitType.SETTLEMENT === splitType && 1 !== payers.filter((p) => 0 !== p.paid).length) {
    throw new InvalidPayersError('A settlement has exactly one payer');
  }

  // Any payer works as the anchor; the lowest id keeps it deterministic.
  const paying = payers.filter((payer) => 0 !== payer.paid);
  const anchorId = Math.min(...(paying.length ? paying : payers).map((payer) => payer.userId));
  const anchor = participants.find((participant) => participant.id === anchorId) as User;
  const { participants: split, canSplitScreenClosed } = calculateParticipantSplit(
    toFixedNumber(amountCents),
    participants,
    splitType,
    anchor,
  );

  if (!canSplitScreenClosed) {
    throw new InvalidPayersError('The split does not add up');
  }

  const paidById = new Map(payers.map((payer) => [payer.userId, payer.paid]));

  return split.map((participant) => {
    const singlePayerNet = toInteger(participant.amount ?? 0);
    // Undo the anchor convention to get the share each person owes.
    const owed = participant.id === anchorId ? amountCents - singlePayerNet : -singlePayerNet;
    const paid = paidById.get(participant.id) ?? 0;
    return { userId: participant.id, paid, owed, net: paid - owed };
  });
};

/**
 * Who owes whom, from the nets alone. Each debtor's debt is spread over the creditors in
 * proportion to what they are still owed, with the rounding cents on the largest remainders, so
 * the transfers are whole cents and add up exactly per person. The result is a pure function of
 * the stored nets, so deleting or editing the expense can always recompute and revert it.
 *
 * With one creditor (one payer) or one debtor (a single-payer refund) it gives exactly today's
 * star around the payer.
 */
export const toTransfers = (positions: Pick<ParticipantPosition, 'userId' | 'net'>[]) => {
  const byId = (a: { userId: number }, b: { userId: number }) => a.userId - b.userId;
  const creditors = positions
    .filter((p) => 0 < p.net)
    .sort(byId)
    .map((p) => ({ userId: p.userId, remaining: p.net }));
  const debtors = positions.filter((p) => 0 > p.net).sort(byId);

  if (0 !== positions.reduce((sum, p) => sum + p.net, 0)) {
    throw new InvalidPayersError('Nets must add up to zero');
  }

  let remainingDebt = debtors.reduce((sum, p) => sum - p.net, 0);
  const transfers: Transfer[] = [];

  debtors.forEach((debtor) => {
    const debt = -debtor.net;
    // Exact rational share of every remaining credit, floored, then the leftover cents go to the
    // largest fractions (ties by user id). Integer maths only, so no float drift.
    const parts = creditors.map((creditor) => {
      const numerator = creditor.remaining * debt;
      return {
        creditor,
        amount: Math.floor(numerator / remainingDebt),
        fraction: numerator % remainingDebt,
      };
    });
    let leftover = debt - parts.reduce((sum, part) => sum + part.amount, 0);
    [...parts]
      .sort((a, b) => b.fraction - a.fraction || a.creditor.userId - b.creditor.userId)
      .forEach((part) => {
        if (0 < leftover && part.amount < part.creditor.remaining) {
          part.amount += 1;
          leftover -= 1;
        }
      });

    parts.forEach((part) => {
      if (0 === part.amount) {
        return;
      }
      part.creditor.remaining -= part.amount;
      transfers.push({ from: debtor.userId, to: part.creditor.userId, amount: part.amount });
    });
    remainingDebt -= debt;
  });

  return transfers;
};

/**
 * The alternative to `toTransfers`: everything goes through one hub, the primary payer stored in
 * `Expense.paidBy`. Anyone with a negative net owes the hub; anyone else with a positive net is owed
 * by the hub. This is exactly what `updateBalances` already writes for the stored nets, so
 * balances, reversal, the balance repair and old app versions all keep working unchanged.
 */
export const toHubTransfers = (
  positions: Pick<ParticipantPosition, 'userId' | 'net'>[],
  hubId: number,
): Transfer[] =>
  positions
    .filter((p) => p.userId !== hubId && 0 !== p.net)
    .sort((a, b) => a.userId - b.userId)
    .map((p) =>
      0 > p.net
        ? { from: p.userId, to: hubId, amount: -p.net }
        : { from: hubId, to: p.userId, amount: p.net },
    );

/** The mirrored balance rows for a set of transfers, in `updateBalances`' write order. */
export const toBalanceRows = (transfers: Transfer[], direction: 1 | -1 = 1): BalanceRow[] =>
  transfers
    .flatMap((transfer) => [
      { userId: transfer.to, friendId: transfer.from, amount: transfer.amount * direction },
      { userId: transfer.from, friendId: transfer.to, amount: -transfer.amount * direction },
    ])
    .sort((a, b) => a.userId - b.userId || a.friendId - b.friendId);

/** Today's rows (copied from `updateBalances` in splitService.ts), to compare against. */
export const legacyBalanceRows = (
  paidBy: number,
  participants: { userId: number; amount: number }[],
  direction: 1 | -1 = 1,
): BalanceRow[] =>
  participants
    .filter((participant) => participant.userId !== paidBy)
    .flatMap((participant) => [
      { userId: paidBy, friendId: participant.userId, amount: -participant.amount * direction },
      { userId: participant.userId, friendId: paidBy, amount: participant.amount * direction },
    ])
    .sort((a, b) => a.userId - b.userId || a.friendId - b.friendId);

/** Adds rows per (user, friend), dropping zeros, so two row sets can be compared by effect. */
export const sumRows = (rows: BalanceRow[]) => {
  const totals = new Map<string, number>();
  rows.forEach((row) => {
    const key = `${row.userId}:${row.friendId}`;
    totals.set(key, (totals.get(key) ?? 0) + row.amount);
  });
  return new Map([...totals].filter(([, amount]) => 0 !== amount));
};

/**
 * For the edit form: the single-payer participant amounts that give the same shares, anchored on
 * `anchorId`. Feeding them to `calculateSplitShareBasedOnAmount` rebuilds the split inputs exactly
 * as for a single-payer expense, so editing needs no new reconstruction code.
 */
export const toAnchoredAmounts = (
  amountCents: number,
  positions: Pick<ParticipantPosition, 'userId' | 'paid' | 'net'>[],
  anchorId: number,
) =>
  positions.map((position) => {
    const owed = position.paid - position.net;
    return {
      userId: position.userId,
      amount: position.userId === anchorId ? amountCents - owed : -owed,
    };
  });

/** Who is shown as "paid by" for old clients and lists: the largest payer, lowest id on ties. */
export const getPrimaryPayer = (payers: Payer[]) =>
  [...payers].sort((a, b) => Math.abs(b.paid) - Math.abs(a.paid) || a.userId - b.userId)[0]?.userId;
