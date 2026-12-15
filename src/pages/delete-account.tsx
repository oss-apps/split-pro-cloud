import { type NextPage } from 'next';
import Link from 'next/link';

import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { env } from '~/env';

/** Public page the app stores link to: how to delete a SplitPro account and what happens. */
const DeleteAccount: NextPage<{ feedbackEmail: string }> = ({ feedbackEmail }) => (
  <SiteLayout>
    <Seo
      title="Delete your SplitPro account"
      description="How to delete your SplitPro account and what happens to your data."
      path="/delete-account"
    />
    <div className="mx-auto max-w-3xl px-5 pb-20 lg:px-8">
      <h1 className="mt-14 text-3xl font-medium tracking-[-0.04em] text-ink sm:text-4xl">
        Delete your SplitPro account
      </h1>
      <ol className="mt-6 list-decimal space-y-1 pl-6 text-lg text-ink-soft">
        <li>
          Open Account in the app or go to{' '}
          <Link href="/account" className="text-tone hover:underline">
            splitpro.app/account
          </Link>
          .
        </li>
        <li>
          Choose <strong>Delete account</strong>.
        </li>
        <li>Enter the code we email you.</li>
      </ol>

      <h2 className="mt-10 text-xl font-semibold text-ink">What happens next</h2>
      <p className="mt-3 text-lg text-ink-soft">
        We delete your profile and feedback, sign you out on every device and revoke access for API
        keys and connected apps.
      </p>
      <p className="mt-3 text-lg text-ink-soft">
        Shared expenses, notes and balances stay under &quot;Deleted user&quot; so others can still
        settle up. Deleted data can remain in backups until they expire.
      </p>

      {feedbackEmail ? (
        <p className="mt-12 text-lg text-ink-soft">
          Can&apos;t sign in? Email{' '}
          <a className="text-tone hover:underline" href={'mailto:' + feedbackEmail}>
            {feedbackEmail}
          </a>{' '}
          from the address on your account to request deletion.
        </p>
      ) : null}
    </div>
  </SiteLayout>
);

export default DeleteAccount;

export const getServerSideProps = () => ({
  props: { feedbackEmail: env.FEEDBACK_EMAIL ?? 'hello@ossapps.dev' },
});
