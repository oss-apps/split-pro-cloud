import { type Prisma } from '@prisma/client';
import { z } from 'zod/v4';

import {
  addFriendsByEmail,
  addMembersIn,
  createGroupIn,
  prepareGroupUpdate,
  updateGroupIn,
} from '~/server/api/services/groups';
import { deleteImage } from '~/server/api/services/images';
import { db } from '~/server/db';
import { tryNormalizeEmail } from '~/server/emailIdentifier';
import { liveLookup, matchArt } from '~/server/groupArt';
import { groupArt, scenes } from '~/utils/paperArt';

import { ApiError } from '../errors';
import { currencySchema } from '../money';
import { type OperationContext, defineOperation } from '../operation';
import { consumeNewPeopleLimit } from '../rateLimits';
import { personSchema, toPerson } from '../serialize';

const positiveId = z.number().int().positive().max(2_147_483_647);
const groupId = positiveId.describe('From list_groups or create_group');
const groupName = z.string().trim().min(1).max(500);
const contact = z.strictObject({
  email: z
    .string()
    .max(320)
    .transform(tryNormalizeEmail)
    .pipe(z.string({ error: 'Invalid email address' }))
    .meta({ format: 'email' })
    .describe('Use an email supplied by the user. Never guess an address.'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('Only for a new person. Defaults to the part before @.'),
});
const membersSchema = z
  .array(
    z.union([
      z.strictObject({ user_id: positiveId.describe('From find_people or list_friends') }),
      contact,
    ]),
  )
  .max(50)
  .describe('Up to 50 people. For each, send either user_id or email with an optional name.');

const groupOutput = z.object({
  group: z.object({
    id: positiveId,
    name: z.string(),
    art_key: z.string().describe('Current picture, either a scene or a generated landscape.'),
    default_currency: z.string(),
    members: z.array(personSchema),
  }),
});

const saveMembers = async (
  tx: Prisma.TransactionClient,
  ctx: OperationContext,
  groupId: number,
  members: z.infer<typeof membersSchema>,
) => {
  const { newPeople } = await addMembersIn(
    tx,
    ctx.principal.user.id,
    groupId,
    members.flatMap((m) => ('user_id' in m ? [m.user_id] : [])),
    members.filter((m): m is z.infer<typeof contact> => 'email' in m),
  );
  await consumeNewPeopleLimit(tx, ctx.principal.user.id, newPeople);
  return recordGroup(tx, ctx, groupId);
};

const recordGroup = async (
  tx: Prisma.TransactionClient,
  ctx: OperationContext,
  groupId: number,
) => {
  const group = await tx.group.findUniqueOrThrow({
    where: { id: groupId },
    select: {
      id: true,
      name: true,
      artKey: true,
      defaultCurrency: true,
      groupUsers: {
        select: { user: { select: { id: true, name: true, email: true } } },
        orderBy: { userId: 'asc' },
      },
    },
  });
  const output = {
    group: {
      id: groupId,
      name: group.name,
      art_key: groupArt(group),
      default_currency: group.defaultCurrency,
      members: group.groupUsers.map(({ user }) => toPerson(user)),
    },
  };
  await ctx.recordResult(tx, output);
  return output;
};

const emailNote =
  'Adding by email also adds a friend, creating a placeholder if needed. No invitation is sent.';

export const createGroup = defineOperation({
  name: 'create_group',
  title: 'Create a group',
  description: `Creates a group with you as a member. Include other members now or use add_group_members later. ${emailNote} Use the returned group.id as group_id in create_expense.`,
  scope: 'write',
  destructive: false,
  input: z.strictObject({
    name: groupName,
    currency: currencySchema
      .optional()
      .describe('Default currency for expenses, e.g. EUR. Defaults to USD.'),
    members: membersSchema.optional(),
  }),
  output: groupOutput,
  rest: { method: 'POST', path: '/groups' },
  summarize: ({ group }) =>
    `Created "${group.name}" (group id ${group.id}) with ${group.members.length} member${group.members.length === 1 ? '' : 's'}.`,
  handler: async (ctx, input) => {
    const userId = ctx.principal.user.id;
    const art = await matchArt(input.name, liveLookup(userId));
    return db.$transaction(async (tx) => {
      const group = await createGroupIn(tx, userId, input, art);
      return saveMembers(tx, ctx, group.id, input.members ?? []);
    });
  },
});

export const updateGroup = defineOperation({
  name: 'update_group',
  title: 'Update a group',
  description:
    'Renames an active group you belong to, changes its picture for everyone, or both. Send only the fields to change. Renaming updates automatic artwork but keeps a picture chosen by a member.',
  scope: 'write',
  destructive: true,
  input: z
    .strictObject({
      group_id: groupId,
      name: groupName.optional(),
      art_key: z
        .enum(scenes.map(({ key }) => key))
        .optional()
        .describe('Choose a picture from the scene list, e.g. scenes/beach.'),
    })
    .refine(({ name, art_key }) => name !== undefined || art_key !== undefined, {
      error: 'Send a new name, an art_key, or both.',
    }),
  output: groupOutput,
  rest: { method: 'PATCH', path: '/groups/{group_id}' },
  summarize: ({ group }) =>
    `Updated "${group.name}" (group id ${group.id}), picture ${group.art_key}.`,
  handler: async (ctx, { group_id, name, art_key }) => {
    const userId = ctx.principal.user.id;
    const changes = await prepareGroupUpdate(db, userId, {
      groupId: group_id,
      name,
      artKey: art_key,
    });
    const { output, replacedImage } = await db.$transaction(async (tx) => {
      const { replacedImage } = await updateGroupIn(tx, userId, group_id, changes);
      return { output: await recordGroup(tx, ctx, group_id), replacedImage };
    });
    await deleteImage(replacedImage);
    return output;
  },
});

export const addGroupMembers = defineOperation({
  name: 'add_group_members',
  title: 'Add group members',
  description: `Adds people to an active group you belong to. New members can see the group's expenses. Existing members are skipped. ${emailNote} Returns the full member list.`,
  scope: 'write',
  destructive: false,
  input: z.strictObject({
    group_id: groupId,
    members: membersSchema.min(1),
  }),
  output: groupOutput,
  rest: { method: 'POST', path: '/groups/{group_id}/members' },
  summarize: ({ group }) =>
    `"${group.name}" (group id ${group.id}) now has ${group.members.length} member${group.members.length === 1 ? '' : 's'}.`,
  handler: async (ctx, input) =>
    db.$transaction((tx) => saveMembers(tx, ctx, input.group_id, input.members)),
});

export const addFriend = defineOperation({
  name: 'add_friend',
  title: 'Add a friend',
  description:
    'Adds a friend by email so you can split expenses outside a group. Creates a placeholder if needed, without sending an invitation. Use friend.id as user_id in create_expense.',
  scope: 'write',
  destructive: false,
  input: contact,
  output: z.object({ friend: personSchema }),
  rest: { method: 'POST', path: '/friends' },
  summarize: ({ friend }) => `${friend.name} is on your friends list (user id ${friend.id}).`,
  handler: async ({ principal, recordResult }, input) =>
    db.$transaction(async (tx) => {
      const { friends, newPeople } = await addFriendsByEmail(tx, principal.user.id, [input]);
      const friend = friends[0]!;
      if (friend.id === principal.user.id) {
        throw new ApiError('invalid_input', 'Use another person’s email, not your own.');
      }
      await consumeNewPeopleLimit(tx, principal.user.id, newPeople);
      const output = { friend: toPerson(friend) };
      await recordResult(tx, output);
      return output;
    }),
});
