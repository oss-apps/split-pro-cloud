import { TRPCError } from '@trpc/server';
import { type GetServerSideProps } from 'next';
import { BrandWordmark } from '~/components/BrandMark';
import { joinGroup } from '~/server/api/services/splitService';
import { getServerAuthSession } from '~/server/auth';
import { db } from '~/server/db';

export default function InvalidInvite() {
  return (
    <div className="flex h-full flex-col items-center justify-center px-6 text-center">
      <BrandWordmark className="mb-8 text-3xl" />
      <h1 className="text-lg font-semibold">This invite link isn&apos;t valid anymore.</h1>
      <p className="mt-1 text-muted-foreground">Ask for a new one.</p>
    </div>
  );
}

export const getServerSideProps: GetServerSideProps = async (context) => {
  const { groupId } = context.query;
  if ('string' !== typeof groupId || !/^[\w-]+$/.test(groupId)) {
    return { props: {} };
  }

  const session = await getServerAuthSession(context);
  if (!session) {
    // Don't ask someone to create an account for an expired invite.
    const group = await db.group.findUnique({
      where: { publicId: groupId },
      select: { archivedAt: true },
    });
    if (!group || group.archivedAt) {
      return { props: {} };
    }

    const callbackUrl = `/join-group?groupId=${groupId}`;
    return {
      redirect: {
        destination: `/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`,
        permanent: false,
      },
    };
  }

  try {
    const group = await joinGroup(session.user.id, groupId);
    return { redirect: { destination: `/groups/${group.id}`, permanent: false } };
  } catch (error) {
    if (
      error instanceof TRPCError &&
      ('NOT_FOUND' === error.code || 'BAD_REQUEST' === error.code)
    ) {
      return { props: {} };
    }
    throw error;
  }
};
