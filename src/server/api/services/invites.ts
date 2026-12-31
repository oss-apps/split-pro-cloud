import { TRPCError } from '@trpc/server';
import { type User } from 'next-auth';

import { env } from '~/env';
import { INVITE_LIMIT_MESSAGE } from '~/lib/constants';
import { db } from '~/server/db';
import { sendInviteEmail } from '~/server/mailer';
import { RateLimitedError, type RateLimitRule, consumeRateLimits } from '~/server/rateLimit';

import { addFriendsByEmail } from './groups';

const INVITE_EMAIL_RULES: RateLimitRule[] = [
  { name: 'invite-email:1h', limit: 20, windowSeconds: 60 * 60 },
  { name: 'invite-email:24h', limit: 50, windowSeconds: 24 * 60 * 60 },
];

/** The link of a group they can invite people to. */
const getGroupPublicId = async (userId: number, groupId: number) => {
  const group = await db.group.findFirst({
    where: { id: groupId, archivedAt: null, groupUsers: { some: { userId } } },
    select: { publicId: true },
  });
  if (!group) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' });
  }
  return group.publicId;
};

/** Adds a friend by email, and emails them an invite if asked to and they're new to SplitPro. */
export const inviteFriend = async (
  user: Pick<User, 'id' | 'name' | 'email'>,
  input: { email: string; sendInviteEmail?: boolean; groupId?: number },
) => {
  const wantsEmail = !!input.sendInviteEmail && !!env.ENABLE_SENDING_INVITES;
  const groupPublicId =
    wantsEmail && undefined !== input.groupId
      ? await getGroupPublicId(user.id, input.groupId)
      : undefined;

  const { friend, isNew } = await db.$transaction(async (tx) => {
    const { friends, newPeople } = await addFriendsByEmail(tx, user.id, [input]);
    if (newPeople && wantsEmail) {
      // In the transaction: over the limit, nobody is added and the attempt isn't counted.
      const limit = await consumeRateLimits(
        INVITE_EMAIL_RULES.map((rule) => [rule, String(user.id)]),
        { tx, count: 1 },
      );
      if (!limit.allowed) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: INVITE_LIMIT_MESSAGE,
          cause: new RateLimitedError(limit.retryAfterSeconds),
        });
      }
    }
    return { friend: friends[0]!, isNew: 0 < newPeople };
  });

  if (isNew && wantsEmail) {
    sendInviteEmail({
      email: input.email,
      inviterName: user.name ?? user.email ?? '',
      groupPublicId,
    }).catch(() => {
      console.error('Error sending invite email from user', user.id);
    });
  }

  return friend;
};
