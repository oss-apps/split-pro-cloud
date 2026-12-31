import { TRPCError } from '@trpc/server';
import { type GetServerSideProps, type NextPage } from 'next';
import Head from 'next/head';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';

import { BrandWordmark } from '~/components/BrandMark';
import { EmptyState } from '~/components/EmptyState';
import { Button } from '~/components/ui/button';
import { joinGroup } from '~/server/api/services/splitService';
import { getServerAuthSession } from '~/server/auth';
import { db } from '~/server/db';
import { type TranslatedPage } from '~/types';

type Props = {
  /** Signed out with an invite that works: signs in, then comes back here to join. */
  signInUrl?: string;
};

const JoinGroup: NextPage<Props> & TranslatedPage = ({ signInUrl }) => {
  const { t } = useTranslation();

  return (
    <>
      <Head>
        <title key="title">SplitPro group invite</title>
        <meta key="og:title" property="og:title" content="You're invited to a group on SplitPro" />
        <meta
          key="twitter:title"
          name="twitter:title"
          content="You're invited to a group on SplitPro"
        />
        <meta key="robots" name="robots" content="noindex" />
      </Head>
      <div className="flex min-h-full flex-col items-center justify-center px-6 py-8 text-center">
        <BrandWordmark className="text-3xl" />
        {signInUrl ? (
          <EmptyState id="invite">
            <Button asChild size="lg" className="mt-4 w-full max-w-64 rounded-full">
              <Link href={signInUrl}>{t('join.button')}</Link>
            </Button>
            <p className="mt-1 text-balance text-sm text-muted-foreground">{t('join.free')}</p>
          </EmptyState>
        ) : (
          <EmptyState id="invite-invalid" />
        )}
      </div>
    </>
  );
};

JoinGroup.translated = true;

export default JoinGroup;

export const getServerSideProps: GetServerSideProps<Props> = async (context) => {
  const { groupId } = context.query;
  if ('string' !== typeof groupId || !/^[\w-]+$/.test(groupId)) {
    return { props: {} };
  }

  const session = await getServerAuthSession(context);
  if (!session) {
    // Don't ask someone to create an account for an expired invite. The page says nothing about the
    // group itself: anyone with the link can open it.
    const group = await db.group.findUnique({
      where: { publicId: groupId },
      select: { archivedAt: true },
    });
    if (!group || group.archivedAt) {
      return { props: {} };
    }

    const callbackUrl = `/join-group?groupId=${groupId}`;
    return {
      props: { signInUrl: `/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}` },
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
