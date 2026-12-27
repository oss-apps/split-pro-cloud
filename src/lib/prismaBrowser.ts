/**
 * What browsers get for `@prisma/client` (see next.config.js): the enums our pages use, without the
 * 17 KB of Prisma's own browser build on every page. `satisfies` fails typecheck if one of these
 * changes in the schema. A page that needs another enum fails the build until it's added here.
 */
/* eslint-disable @typescript-eslint/no-redeclare -- a value and a type per enum, like Prisma's */
import type * as Prisma from '@prisma/client';

export const SplitType = {
  EQUAL: 'EQUAL',
  PERCENTAGE: 'PERCENTAGE',
  EXACT: 'EXACT',
  SHARE: 'SHARE',
  ADJUSTMENT: 'ADJUSTMENT',
  SETTLEMENT: 'SETTLEMENT',
} as const satisfies typeof Prisma.SplitType;
export type SplitType = Prisma.SplitType;

export const RecurringFrequency = {
  DAILY: 'DAILY',
  WEEKLY: 'WEEKLY',
  MONTHLY: 'MONTHLY',
  LAST_DAY_OF_MONTH: 'LAST_DAY_OF_MONTH',
  YEARLY: 'YEARLY',
} as const satisfies typeof Prisma.RecurringFrequency;
export type RecurringFrequency = Prisma.RecurringFrequency;

export const RecurringStatus = {
  ACTIVE: 'ACTIVE',
  PAUSED: 'PAUSED',
  STOPPED: 'STOPPED',
} as const satisfies typeof Prisma.RecurringStatus;
export type RecurringStatus = Prisma.RecurringStatus;

export const ApiScope = {
  READ: 'READ',
  WRITE: 'WRITE',
} as const satisfies typeof Prisma.ApiScope;
export type ApiScope = Prisma.ApiScope;
