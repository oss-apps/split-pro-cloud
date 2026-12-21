import { type PrismaClient } from '@prisma/client';

/** Turns the monthly summary email on or off for someone (Account settings, unsubscribe link). */
export const setMonthlySummaryEmail = (
  db: Pick<PrismaClient, 'emailPreference'>,
  userId: number,
  enabled: boolean,
) =>
  db.emailPreference.upsert({
    where: { userId },
    create: { userId, monthlySummary: enabled },
    update: { monthlySummary: enabled },
    select: { monthlySummary: true },
  });
