import { type User } from '@prisma/client';

import { toInteger } from '~/utils/numbers';

import { legacyCalculateParticipantSplit } from '../fixtures/legacyCalculator';
import { legacyToBalancedParticipants } from '../fixtures/legacySplit';
import { createUser } from './multiPayerArbitraries';
import { type UnitCase, toSplitShares } from './splitOracle';

/** An expense as main computed and stored it, or undefined if main couldn't save that split. */
export const storedByMain = (c: UnitCase, payerIndex: number) => {
  const shares = toSplitShares(c);
  const people = c.ids.map((id, i) => ({ ...createUser(id), splitShare: shares[i] }));
  const payer = people[payerIndex % people.length]!;
  const split = legacyCalculateParticipantSplit(c.amount / 100, people, c.type, payer);
  if (!split.canSplitScreenClosed) {
    return undefined;
  }
  try {
    const rows = legacyToBalancedParticipants(
      c.amount / 100,
      payer.id,
      split.participants.map((p) => ({ userId: p.id, amount: p.amount ?? 0 })),
      c.type,
    );
    return {
      payer: payer as User,
      people: people as User[],
      rows: rows.map((r) => ({ userId: r.userId, amount: toInteger(r.amount) })),
    };
  } catch {
    return undefined;
  }
};
