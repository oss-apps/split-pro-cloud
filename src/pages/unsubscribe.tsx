import { type GetServerSideProps, type NextPage } from 'next';
import Link from 'next/link';

import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { env } from '~/env';
import { MONTHLY_SUMMARY_COPY } from '~/server/monthlySummary/copy';
import { UNSUBSCRIBE_API_PATH } from '~/server/monthlySummary/paths';
import { verifyUnsubscribeToken } from '~/server/monthlySummary/unsubscribe';

type Props = {
  state: 'confirm' | 'done' | 'invalid' | 'error';
  u: string;
  t: string;
};

const COPY = MONTHLY_SUMMARY_COPY.page;

/**
 * Where the monthly summary email's "Unsubscribe" link goes. Opening it changes nothing; the
 * button posts to the one-click endpoint. No sign-in needed: the link is signed.
 */
const Unsubscribe: NextPage<Props> = ({ state, u, t }) => (
  <SiteLayout>
    <Seo title={COPY.title} description={COPY.confirm} path="/unsubscribe" noindex />
    <div className="mx-auto max-w-xl px-5 pb-24 lg:px-8">
      <h1 className="mt-14 text-3xl font-medium tracking-[-0.04em] text-ink sm:text-4xl">
        {COPY.title}
      </h1>
      {'confirm' === state || 'error' === state ? (
        <form
          method="post"
          action={`${UNSUBSCRIBE_API_PATH}?u=${encodeURIComponent(u)}&t=${encodeURIComponent(t)}`}
          className="mt-6"
        >
          <input type="hidden" name="from" value="page" />
          <p className="text-lg text-ink-soft">{COPY.confirm}</p>
          {'error' === state ? <p className="mt-3 text-lg text-negative">{COPY.failed}</p> : null}
          <button
            type="submit"
            className="mt-6 rounded-[10px] bg-primary px-6 py-3 text-base font-semibold text-primary-foreground hover:opacity-90"
          >
            {COPY.button}
          </button>
        </form>
      ) : null}
      {'done' === state ? (
        <div className="mt-6">
          <p className="text-lg text-ink">{COPY.done}</p>
          <p className="mt-3 text-lg text-ink-soft">{COPY.doneHint}</p>
        </div>
      ) : null}
      {'invalid' === state ? <p className="mt-6 text-lg text-ink-soft">{COPY.invalid}</p> : null}
      {'confirm' !== state ? (
        <Link href="/balances" className="mt-8 inline-block text-lg text-tone hover:underline">
          {COPY.openApp}
        </Link>
      ) : null}
    </div>
  </SiteLayout>
);

export default Unsubscribe;

export const getServerSideProps: GetServerSideProps<Props> = async ({ query }) => {
  const u = 'string' === typeof query.u ? query.u : '';
  const t = 'string' === typeof query.t ? query.t : '';
  const valid = null !== verifyUnsubscribeToken(u, t, env.NEXTAUTH_SECRET);
  const state: Props['state'] = !valid
    ? 'invalid'
    : '1' === query.done
      ? 'done'
      : '1' === query.error
        ? 'error'
        : 'confirm';
  return { props: { state, u: valid ? u : '', t: valid ? t : '' } };
};
