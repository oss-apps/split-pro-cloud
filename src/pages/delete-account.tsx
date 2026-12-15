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
      <p className="mt-4 text-lg text-ink-soft">
        You can delete your SplitPro account yourself, at any time, from the app or the website.
      </p>

      <h2 className="mt-12 text-xl font-semibold text-ink">In the SplitPro app</h2>
      <ol className="mt-3 list-decimal space-y-1 pl-6 text-lg text-ink-soft">
        <li>Open the Account tab.</li>
        <li>Tap Delete account.</li>
        <li>Enter the code we email you to confirm.</li>
      </ol>

      <h2 className="mt-10 text-xl font-semibold text-ink">On the website</h2>
      <ol className="mt-3 list-decimal space-y-1 pl-6 text-lg text-ink-soft">
        <li>
          Sign in at{' '}
          <Link href="/account" className="text-tone hover:underline">
            splitpro.app/account
          </Link>
          .
        </li>
        <li>Choose Delete account.</li>
        <li>Enter the code we email you to confirm.</li>
      </ol>

      <h2 className="mt-12 text-xl font-semibold text-ink">What gets deleted</h2>
      <p className="mt-3 text-lg text-ink-soft">
        We remove your name, email address, profile photo, sign-in methods, sessions, push
        registrations, friends list, feedback records, platform activity, API keys and connected
        apps.
      </p>

      <h2 className="mt-10 text-xl font-semibold text-ink">What is kept</h2>
      <p className="mt-3 text-lg text-ink-soft">
        Expenses, balances and notes stay under &quot;Deleted user&quot; so others can still settle
        up. Deleting your account doesn&apos;t erase uploaded receipts. Anyone with a direct file
        link can still open it.
      </p>
      <p className="mt-3 text-lg text-ink-soft">
        Groups you own pass to another member. If nobody else is left and the group is settled, we
        archive it. You stay in groups where you still have a balance as &quot;Deleted user&quot;.
        Deleted data can remain in backups until they expire.
      </p>

      {feedbackEmail ? (
        <p className="mt-12 text-lg text-ink-soft">
          Can&apos;t sign in any more? Email{' '}
          <a className="text-tone hover:underline" href={'mailto:' + feedbackEmail}>
            {feedbackEmail}
          </a>{' '}
          from the address on your account and we&apos;ll delete it for you.
        </p>
      ) : null}
    </div>
  </SiteLayout>
);

export default DeleteAccount;

export const getServerSideProps = () => ({
  props: { feedbackEmail: env.FEEDBACK_EMAIL ?? '' },
});
