import { EmptyState } from '~/components/EmptyState';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useIsMutating } from '@tanstack/react-query';
import { useEffect } from 'react';
import { GroupView } from '~/components/QuickSplit/GroupView';
import { useRecentSplits } from '~/components/QuickSplit/useRecentSplits';
import { CtaBand } from '~/components/Site/blocks';
import { QUICK_SPLIT_PATH } from '~/components/Site/constants';
import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { Panel } from '~/components/Tools/ToolUi';
import { api } from '~/utils/api';

const POLL_MS = 4000;

const QuickSplitGroupPage = () => {
  const router = useRouter();
  const id = 'string' === typeof router.query.id ? router.query.id : '';
  const { remember, forget } = useRecentSplits();
  const mutating = 0 < useIsMutating();

  const splitQuery = api.quickSplit.get.useQuery(
    { id },
    {
      enabled: router.isReady && 21 === id.length,
      // A poll that starts while a change is saving could briefly show the old split. Without a
      // split, each poll would swap the missing or error page for the loading box and back.
      refetchInterval: (data) => (data && !mutating ? POLL_MS : false),
      refetchOnWindowFocus: true,
      retry: (count, error) => 'NOT_FOUND' !== error.data?.code && 3 > count,
    },
  );

  const split = splitQuery.data;
  const notFound =
    (router.isReady && 21 !== id.length) || 'NOT_FOUND' === splitQuery.error?.data?.code;

  const splitId = split?.id;
  const splitName = split?.name;

  useEffect(() => {
    if (splitId && undefined !== splitName) {
      remember(splitId, splitName);
    }
  }, [splitId, splitName, remember]);

  useEffect(() => {
    if (notFound && id) {
      forget(id);
    }
  }, [notFound, id, forget]);

  return (
    <SiteLayout>
      <Seo
        title={split?.name ? `${split.name} | Quick split` : 'Quick split | SplitPro'}
        description="A shared split on SplitPro. See who paid what and who owes whom."
        path={QUICK_SPLIT_PATH}
        noindex
      />
      <section className="mx-auto max-w-6xl px-5 pt-10 sm:pt-14 lg:px-8">
        <Link
          href={QUICK_SPLIT_PATH}
          className="inline-flex items-center gap-1.5 text-sm text-ink-soft transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Quick split
        </Link>
        <div className="mt-6">
          {notFound ? (
            <Panel>
              <EmptyState id="quick-missing" onAction={() => void router.push(QUICK_SPLIT_PATH)} />
            </Panel>
          ) : split ? (
            <GroupView split={split} />
          ) : splitQuery.isError || splitQuery.isPaused ? (
            <Panel>
              <EmptyState
                id={splitQuery.isPaused ? 'offline' : 'quick-error'}
                onAction={() => void splitQuery.refetch()}
              />
            </Panel>
          ) : (
            <div className="h-[520px] animate-pulse rounded-xl border border-ink/10" />
          )}
        </div>
      </section>
      <div className="mt-24">
        <CtaBand
          title="Track ongoing expenses with a free account"
          description="Keep a running balance for every group, with recurring bills, receipt photos, and push notifications."
        />
      </div>
    </SiteLayout>
  );
};

export default QuickSplitGroupPage;
