import { SplitType } from '@prisma/client';

import { computeExpense } from '~/server/api/public/split';
import {
  addUserExpense,
  createGroupExpense,
  deleteExpense,
} from '~/server/api/services/splitService';
import { db } from '~/server/db';
import { toFixedNumber } from '~/utils/numbers';

import { reconcileBalances } from './balanceReconcile';

/**
 * Fills the app review demo account (REVIEWER_LOGIN_EMAIL) with made-up friends, two groups,
 * expenses of every split type and a settle-up, saved through the same services as the app, so
 * balances are exactly what the expenses say. Safe to run again: it does nothing when the account
 * already has expenses, and `reset` deletes them (reverting balances) and adds them afresh.
 * It refuses to touch an account that is connected to anyone outside the demo.
 */

const DEMO_DOMAIN = 'example.com';
const FRIENDS = [
  { key: 'maya', name: 'Maya Chen' },
  { key: 'leo', name: 'Leo Martins' },
  { key: 'priya', name: 'Priya Nair' },
  { key: 'tom', name: 'Tom Becker' },
] as const;
type Key = 'riley' | (typeof FRIENDS)[number]['key'];

const demoEmail = (key: string) => `splitpro-demo-${key}@${DEMO_DOMAIN}`;
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000);

type ExpenseSpec = {
  name: string;
  category: string;
  amount: string;
  currency: string;
  paidBy: Key;
  days: number;
  split: { type: 'equal' | 'exact' | 'percent' | 'shares'; people: [Key, string?][] };
};

const PORTO: ExpenseSpec[] = [
  {
    name: 'Apartment in Ribeira',
    category: 'rent',
    amount: '420.00',
    currency: 'EUR',
    paidBy: 'riley',
    days: 20,
    split: { type: 'equal', people: [['riley'], ['maya'], ['leo'], ['priya']] },
  },
  {
    name: 'Dinner at Cantinho',
    category: 'diningOut',
    amount: '96.40',
    currency: 'EUR',
    paidBy: 'maya',
    days: 19,
    split: { type: 'equal', people: [['riley'], ['maya'], ['leo'], ['priya']] },
  },
  {
    name: 'Port wine tasting',
    category: 'liquor',
    amount: '72.00',
    currency: 'EUR',
    paidBy: 'leo',
    days: 18,
    split: {
      type: 'shares',
      people: [
        ['riley', '1'],
        ['maya', '1'],
        ['leo', '2'],
      ],
    },
  },
  {
    name: 'Taxi from the airport',
    category: 'taxi',
    amount: '38.50',
    currency: 'EUR',
    paidBy: 'priya',
    days: 20,
    split: {
      type: 'exact',
      people: [
        ['riley', '10.00'],
        ['maya', '10.00'],
        ['leo', '9.25'],
        ['priya', '9.25'],
      ],
    },
  },
];
const FLAT: ExpenseSpec[] = [
  {
    name: 'December rent',
    category: 'rent',
    amount: '2400.00',
    currency: 'USD',
    paidBy: 'riley',
    days: 9,
    split: {
      type: 'percent',
      people: [
        ['riley', '40'],
        ['tom', '30'],
        ['maya', '30'],
      ],
    },
  },
  {
    name: 'Internet',
    category: 'internet',
    amount: '59.99',
    currency: 'USD',
    paidBy: 'tom',
    days: 7,
    split: { type: 'equal', people: [['riley'], ['tom'], ['maya']] },
  },
  {
    name: 'Groceries',
    category: 'groceries',
    amount: '134.27',
    currency: 'USD',
    paidBy: 'maya',
    days: 3,
    split: { type: 'equal', people: [['riley'], ['tom'], ['maya']] },
  },
];
const PERSONAL: ExpenseSpec[] = [
  {
    name: 'Concert tickets',
    category: 'music',
    amount: '180.00',
    currency: 'USD',
    paidBy: 'leo',
    days: 12,
    split: { type: 'equal', people: [['riley'], ['leo']] },
  },
  {
    name: 'Coffee beans',
    category: 'groceries',
    amount: '24.00',
    currency: 'USD',
    paidBy: 'riley',
    days: 2,
    split: { type: 'equal', people: [['riley'], ['tom']] },
  },
];

export const seedReviewerDemo = async (
  email: string,
  { reset = false }: { reset?: boolean } = {},
) => {
  const address = email.trim().toLowerCase();
  const riley =
    (await db.user.findFirst({ where: { email: address } })) ??
    (await db.user.create({ data: { email: address, name: 'Riley Morgan', currency: 'USD' } }));
  if (riley.deletedAt) {
    throw new Error('The demo account was deleted');
  }

  // Never write into a real person's account: everyone it knows must be a demo person.
  const linked = await db.user.findMany({
    where: {
      OR: [
        { friendships: { some: { friendId: riley.id } } },
        { userBalances: { some: { friendId: riley.id } } },
        { associatedGroups: { some: { group: { groupUsers: { some: { userId: riley.id } } } } } },
      ],
      NOT: { id: riley.id },
    },
    select: { email: true },
  });
  if (
    linked.some(
      (user) =>
        !user.email?.endsWith(`@${DEMO_DOMAIN}`) || !user.email.startsWith('splitpro-demo-'),
    )
  ) {
    throw new Error(`${address} is connected to people outside the demo. Refusing to change it.`);
  }

  const existing = await db.expense.findMany({
    where: { addedBy: riley.id, deletedAt: null },
    select: { id: true },
  });
  if (existing.length && !reset) {
    return { userId: riley.id, created: 0, skipped: true };
  }
  for (const expense of existing) {
    await deleteExpense(expense.id, riley.id);
  }

  const people: Record<Key, number> = { riley: riley.id } as Record<Key, number>;
  for (const friend of FRIENDS) {
    const user =
      (await db.user.findFirst({ where: { email: demoEmail(friend.key) } })) ??
      (await db.user.create({ data: { email: demoEmail(friend.key), name: friend.name } }));
    people[friend.key] = user.id;
    await db.friendship.createMany({
      data: [
        { userId: riley.id, friendId: user.id },
        { userId: user.id, friendId: riley.id },
      ],
      skipDuplicates: true,
    });
  }

  const group = async (slug: string, name: string, currency: string, members: Key[]) => {
    const publicId = `reviewer-demo-${slug}-${riley.id}`;
    const found = await db.group.findUnique({ where: { publicId } });
    const row =
      found ??
      (await db.group.create({
        data: { name, publicId, userId: riley.id, defaultCurrency: currency },
      }));
    await db.groupUser.createMany({
      data: members.map((key) => ({ groupId: row.id, userId: people[key] })),
      skipDuplicates: true,
    });
    return row.id;
  };
  const porto = await group('porto', 'Porto weekend', 'EUR', ['riley', 'maya', 'leo', 'priya']);
  const flat = await group('flat', 'Flat 4B', 'USD', ['riley', 'tom', 'maya']);

  let created = 0;
  const add = async (spec: ExpenseSpec, groupId: number | null) => {
    const computed = computeExpense({
      amount: spec.amount,
      currency: spec.currency,
      paidBy: people[spec.paidBy],
      split: {
        type: spec.split.type,
        participants: spec.split.people.map(([key, value]) => ({
          user_id: people[key],
          ...('exact' === spec.split.type ? { amount: value } : {}),
          ...('percent' === spec.split.type ? { percent: value } : {}),
          ...('shares' === spec.split.type ? { shares: value } : {}),
        })),
      },
      callerId: riley.id,
      multiPayerEnabled: false,
    });
    const args = [
      computed.paidBy,
      spec.name,
      spec.category,
      toFixedNumber(computed.amountMinor),
      computed.splitType,
      spec.currency,
      computed.participants,
      riley.id,
      daysAgo(spec.days),
    ] as const;
    if (null === groupId) {
      await addUserExpense(...args);
    } else {
      await createGroupExpense(groupId, ...args);
    }
    created += 1;
  };
  for (const spec of PORTO) {
    await add(spec, porto);
  }
  for (const spec of FLAT) {
    await add(spec, flat);
  }
  for (const spec of PERSONAL) {
    await add(spec, null);
  }
  // Tom paid Riley back part of what he owes
  await addUserExpense(
    people.tom,
    'Settle up',
    'general',
    100,
    SplitType.SETTLEMENT,
    'USD',
    [
      { userId: people.tom, amount: 100 },
      { userId: riley.id, amount: -100 },
    ],
    riley.id,
    daysAgo(1),
  );
  created += 1;

  return { userId: riley.id, created, skipped: false, people: Object.values(people) };
};

/** Whether every balance of these people is exactly what their expenses say. */
export const isReconciledFor = async (userIds: number[]) => {
  const ids = new Set(userIds);
  const report = await reconcileBalances(db, { limit: null });
  const touches = (row: { userId: number; friendId: number }) =>
    ids.has(row.userId) || ids.has(row.friendId);
  return (
    0 === report.mismatches.filter(touches).length && 0 === report.unmirrored.filter(touches).length
  );
};
