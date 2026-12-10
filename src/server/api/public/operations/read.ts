import { z } from 'zod/v4';

import { getBalanceBreakdownWithFriend } from '~/server/api/services/balanceBreakdown';
import { db } from '~/server/db';
import { isMultiPayerUiEnabled } from '~/server/featureFlags';

import { ApiError } from '../errors';
import { type Money, moneySchema, toMoney } from '../money';
import { defineOperation } from '../operation';
import { personSchema, toPerson } from '../serialize';
import { getKnownPeople, requireGroupMembership, requireKnownPerson } from './access';

const positiveId = z.number().int().positive();

/** Lowercase without accents, so "jose" finds "José". */
const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const sortMoney = (items: Money[]) => [...items].sort((a, b) => a.currency.localeCompare(b.currency));

export const me = defineOperation({
  name: 'me',
  title: 'Who am I',
  description:
    'Returns the signed-in SplitPro user (your id, name, email and default currency), what this connection may do (read only, or read and write), and which features are on. Use your id wherever a user id is needed for yourself.',
  scope: 'read',
  destructive: false,
  input: z.object({}).strict(),
  output: z.object({
    user: z.object({
      id: z.number().int(),
      name: z.string().nullable(),
      email: z.string().nullable(),
      default_currency: z.string(),
    }),
    access: z.object({
      via: z.enum(['api_key', 'oauth']),
      name: z.string().describe('The API key\'s name, or the connected app\'s name'),
      can_write: z.boolean(),
      scopes: z.array(z.string()),
    }),
    features: z.object({
      several_payers: z
        .boolean()
        .describe('Whether expenses paid by several people (payers) can be created'),
    }),
  }),
  rest: { method: 'GET', path: '/me' },
  summarize: (output) =>
    `Signed in as ${output.user.name ?? output.user.email} (user id ${output.user.id}), ${output.access.can_write ? 'read and write' : 'read only'}.`,
  handler: async ({ principal }) => ({
    user: {
      id: principal.user.id,
      name: principal.user.name,
      email: principal.user.email,
      default_currency: principal.user.currency,
    },
    access: {
      via: principal.credential.kind,
      name: principal.credential.name,
      can_write: principal.credential.scopes.includes('splitpro.write'),
      scopes: principal.credential.scopes,
    },
    features: { several_payers: isMultiPayerUiEnabled() },
  }),
});

const personWithEmail = personSchema.extend({ email: z.string().nullable() });

export const findPeople = defineOperation({
  name: 'find_people',
  title: 'Find people and groups',
  description:
    'Finds people you know in SplitPro (friends, people you share expenses or groups with) and your groups by name or email, to get their ids. Matching ignores case and accents. Use it before adding an expense with someone, when you only know their name. Several matches with the same name are all returned: ask the user which one they mean.',
  scope: 'read',
  destructive: false,
  input: z
    .object({
      query: z.string().trim().min(1).max(100).describe('A name or email, or part of one, e.g. "ana"'),
    })
    .strict(),
  output: z.object({
    people: z.array(personWithEmail),
    groups: z.array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        archived: z.boolean().describe('Archived groups are read-only'),
        members: z.array(personSchema),
      }),
    ),
  }),
  rest: { method: 'GET', path: '/people' },
  summarize: (output) =>
    `${output.people.length} ${1 === output.people.length ? 'person' : 'people'} and ${output.groups.length} group${1 === output.groups.length ? '' : 's'} found.`,
  handler: async ({ principal }, { query }) => {
    const needle = normalize(query);
    const matches = (text: string | null) => !!text && normalize(text).includes(needle);
    const [people, groups] = await Promise.all([
      getKnownPeople(principal.user.id),
      db.group.findMany({
        where: { groupUsers: { some: { userId: principal.user.id } } },
        include: {
          groupUsers: { include: { user: { select: { id: true, name: true, email: true } } } },
        },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      people: people
        .filter((person) => matches(person.name) || matches(person.email))
        .slice(0, 25)
        .map((person) => ({ ...toPerson(person), email: person.email })),
      groups: groups
        .filter((group) => matches(group.name))
        .slice(0, 25)
        .map((group) => ({
          id: group.id,
          name: group.name,
          archived: null !== group.archivedAt,
          members: group.groupUsers.map((member) => toPerson(member.user)),
        })),
    };
  },
});

export const listFriends = defineOperation({
  name: 'list_friends',
  title: 'List friends',
  description:
    'Lists everyone you know in SplitPro (friends and people you share expenses with) with your balance with each, per currency. A positive balance means they owe you; negative means you owe them.',
  scope: 'read',
  destructive: false,
  input: z.object({}).strict(),
  output: z.object({
    friends: z.array(
      personWithEmail.extend({
        balances: z.array(moneySchema).describe('Non-zero balances: positive = they owe you'),
      }),
    ),
  }),
  rest: { method: 'GET', path: '/friends' },
  summarize: (output) => `${output.friends.length} friend${1 === output.friends.length ? '' : 's'}.`,
  handler: async ({ principal }) => {
    const [people, balances] = await Promise.all([
      getKnownPeople(principal.user.id, { friendsOnly: true }),
      db.balance.findMany({ where: { userId: principal.user.id, amount: { not: 0 } } }),
    ]);
    return {
      friends: people.map((person) => ({
        ...toPerson(person),
        email: person.email,
        balances: sortMoney(
          balances
            .filter((balance) => balance.friendId === person.id)
            .map((balance) => toMoney(balance.amount, balance.currency)),
        ),
      })),
    };
  },
});

export const listGroups = defineOperation({
  name: 'list_groups',
  title: 'List groups',
  description:
    'Lists your SplitPro groups with their members, default currency and your balance in each. Archived groups are left out unless include_archived is true; they are read-only.',
  scope: 'read',
  destructive: false,
  input: z
    .object({
      include_archived: z.boolean().optional().describe('Also list archived (read-only) groups'),
    })
    .strict(),
  output: z.object({
    groups: z.array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        default_currency: z.string(),
        archived: z.boolean(),
        members: z.array(personSchema),
        your_balances: z
          .array(moneySchema)
          .describe('Your overall balance in the group: positive = the group owes you'),
      }),
    ),
  }),
  rest: { method: 'GET', path: '/groups' },
  summarize: (output) => `${output.groups.length} group${1 === output.groups.length ? '' : 's'}.`,
  handler: async ({ principal }, { include_archived }) => {
    const groups = await db.group.findMany({
      where: {
        groupUsers: { some: { userId: principal.user.id } },
        ...(include_archived ? {} : { archivedAt: null }),
      },
      include: {
        groupUsers: { include: { user: { select: { id: true, name: true, email: true } } } },
        groupBalances: { where: { userId: principal.user.id, amount: { not: 0 } } },
      },
      orderBy: { name: 'asc' },
    });
    return {
      groups: groups.map((group) => {
        const totals = new Map<string, number>();
        group.groupBalances.forEach((balance) =>
          totals.set(balance.currency, (totals.get(balance.currency) ?? 0) + balance.amount),
        );
        return {
          id: group.id,
          name: group.name,
          default_currency: group.defaultCurrency,
          archived: null !== group.archivedAt,
          members: group.groupUsers.map((member) => toPerson(member.user)),
          your_balances: sortMoney(
            [...totals]
              .filter(([, amount]) => 0 !== amount)
              .map(([currency, amount]) => toMoney(amount, currency)),
          ),
        };
      }),
    };
  },
});

const groupBucketSchema = z.object({
  group: z.object({ id: z.number().int(), name: z.string().nullable() }),
  amount: moneySchema,
  can_settle: z.boolean().describe('Both of you are still in the group and it is not archived'),
});

export const getBalances = defineOperation({
  name: 'get_balances',
  title: 'Get balances',
  description:
    'Who owes whom. Without arguments: your balance with everyone, and your totals per currency. With friend_id: your balance with that person, split into each shared group and outside groups. With group_id: your balance with each member of that group. Positive amounts mean they owe you; negative mean you owe them. Balances in different currencies are never converted or added together.',
  scope: 'read',
  destructive: false,
  input: z
    .object({
      friend_id: positiveId.optional().describe('Only your balance with this person'),
      group_id: positiveId.optional().describe('Only balances inside this group'),
    })
    .strict()
    .refine((input) => !(input.friend_id && input.group_id), {
      error: 'Send friend_id or group_id, not both',
    }),
  output: z.object({
    totals: z.array(
      z.object({
        currency: z.string(),
        you_are_owed: moneySchema,
        you_owe: moneySchema.describe('Negative or zero'),
        net: moneySchema,
      }),
    ),
    people: z.array(
      z.object({
        person: personSchema,
        balances: z.array(moneySchema).describe('Positive = they owe you'),
        by_group: z
          .array(
            z.object({
              currency: z.string(),
              outside_groups: moneySchema,
              groups: z.array(groupBucketSchema),
            }),
          )
          .optional()
          .describe('Only with friend_id: where the balance comes from'),
      }),
    ),
  }),
  rest: { method: 'GET', path: '/balances' },
  summarize: (output) =>
    output.totals.length
      ? output.totals
          .map((total) => `${total.currency}: you are owed ${total.you_are_owed.amount}, you owe ${total.you_owe.amount.replace('-', '')}`)
          .join('; ')
      : 'All settled up: no balances.',
  handler: async ({ principal }, { friend_id, group_id }) => {
    const userId = principal.user.id;
    type Row = { friendId: number; currency: string; amount: number };
    let rows: Row[];
    if (group_id) {
      await requireGroupMembership(userId, group_id);
      const groupRows = await db.groupBalance.findMany({
        where: { groupId: group_id, userId, amount: { not: 0 } },
      });
      rows = groupRows.map((row) => ({ friendId: row.firendId, currency: row.currency, amount: row.amount }));
    } else {
      if (friend_id) {
        await requireKnownPerson(userId, friend_id);
      }
      rows = await db.balance.findMany({
        where: { userId, amount: { not: 0 }, ...(friend_id ? { friendId: friend_id } : {}) },
      });
    }

    const friendIds = [...new Set([...rows.map((row) => row.friendId), ...(friend_id ? [friend_id] : [])])];
    const users = await db.user.findMany({
      where: { id: { in: friendIds } },
      select: { id: true, name: true, email: true },
    });
    const breakdown = friend_id ? await getBalanceBreakdownWithFriend(userId, friend_id) : null;

    const totals = new Map<string, { owed: number; owe: number }>();
    rows.forEach((row) => {
      const total = totals.get(row.currency) ?? { owed: 0, owe: 0 };
      if (0 < row.amount) {
        total.owed += row.amount;
      } else {
        total.owe += row.amount;
      }
      totals.set(row.currency, total);
    });

    return {
      totals: [...totals]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, total]) => ({
          currency,
          you_are_owed: toMoney(total.owed, currency),
          you_owe: toMoney(total.owe, currency),
          net: toMoney(total.owed + total.owe, currency),
        })),
      people: users
        .map((user) => ({
          person: toPerson(user),
          balances: sortMoney(
            rows
              .filter((row) => row.friendId === user.id)
              .map((row) => toMoney(row.amount, row.currency)),
          ),
          ...(breakdown
            ? {
                by_group: breakdown.map((entry) => ({
                  currency: entry.currency,
                  outside_groups: toMoney(entry.nonGroup, entry.currency),
                  groups: entry.groups.map((group) => ({
                    group: { id: group.groupId, name: group.name },
                    amount: toMoney(group.amount, entry.currency),
                    can_settle: group.canSettle,
                  })),
                })),
              }
            : {}),
        }))
        .sort((a, b) => (a.person.name ?? '').localeCompare(b.person.name ?? '')),
    };
  },
});

export const assertNever = (value: never): never => {
  throw new ApiError('invalid_input', `Unexpected value ${String(value)}`);
};
