import { type NextPage } from 'next';
import Link from 'next/link';

import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { env } from '~/env';

const Privacy: NextPage<{ feedbackEmail: string; adsEnabled: boolean }> = ({
  feedbackEmail,
  adsEnabled,
}) => (
  <SiteLayout>
    <Seo
      title="Privacy policy | SplitPro"
      description="What SplitPro stores, who can see your expenses and how to manage your data."
      path="/privacy"
    />
    <article className="mx-auto max-w-3xl px-5 pb-20 text-lg text-ink-soft lg:px-8 [&_a]:text-tone [&_a]:underline [&_h2]:mt-10 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-ink [&_p]:mt-3 [&_strong]:font-medium [&_strong]:text-ink">
      <h1 className="mt-14 text-3xl font-medium tracking-[-0.04em] text-ink sm:text-4xl">
        Privacy policy
      </h1>
      <p className="text-sm">Last updated: 15 December 2026</p>
      <p>
        This policy covers splitpro.app and our iOS and Android apps. We don&apos;t sell your data.
        SplitPro isn&apos;t for children under 13.
      </p>

      <h2>What we collect and why</h2>
      <p>
        We use your name, email and optional profile photo to set up your account and help friends
        find you. We save the friends, groups and expenses you add or import to keep track of who
        owes whom.
      </p>
      <p>
        We email sign-in codes, account confirmations and replies to your feedback. If you turn on
        notifications, we use your device or browser details to send expense and group updates.
      </p>
      <p>
        We use your IP address to prevent abuse and collect usage data to understand how people use
        the site and apps. Our website analytics respect Do Not Track.
      </p>

      <h2>Who can see your expenses</h2>
      <p>
        Only the people involved and current group members can see an expense, its notes and its
        receipts. When you delete an expense, we delete its receipts too.
      </p>
      <p>
        Anyone with a group invite link can sign in and join. Anyone with a Quick split link can
        view and edit that split without an account.
      </p>

      <h2 id="api-and-ai">API keys and connected AI apps</h2>
      <p>
        For each API key or connected app, choose <strong>Read only</strong> to share your profile,
        friends, groups, balances and expenses. Choose <strong>Read and write</strong> to also let
        the app create and edit groups, add members and friends, add, edit or delete expenses and
        record settle-ups.
      </p>
      <p>
        If you connect Claude, ChatGPT or another assistant, its provider handles the data it
        receives under its own privacy policy. Revoke a key or disconnect an app anytime in{' '}
        <Link href="/account/api">Account › API &amp; AI</Link>.
      </p>

      <h2>Service providers</h2>
      <p>We share data with these providers to run SplitPro:</p>
      <ul className="mt-3 list-disc pl-6">
        <li>Railway for hosting</li>
        <li>Cloudflare for web traffic, security and file storage</li>
        <li>Unsend for email delivery</li>
        <li>Expo for push notifications and app updates</li>
        <li>Google and Apple for sign-in and mobile notifications</li>
        <li>Umami for website analytics</li>
        <li>TypeSafe for category suggestions (only the expense description as you type)</li>
      </ul>
      {adsEnabled ? (
        <>
          <h2 id="advertising" className="scroll-mt-8">
            Advertising
          </h2>
          <p>
            Some pages show Google AdSense ads. Google and its partners may use cookies and your IP
            address to serve and measure ads and, with your consent, personalise them. See{' '}
            <a href="https://policies.google.com/technologies/partner-sites">
              how Google uses this data
            </a>{' '}
            or <a href="https://adssettings.google.com">change your ad settings</a>.
          </p>
        </>
      ) : null}

      <h2>Download or delete your data</h2>
      <p>
        In Account, choose <strong>Download SplitPro data</strong> to save your friends, groups and
        balances. To export expenses with a friend, open their page on the web and choose Export.
      </p>
      <p>
        We keep your data until you delete your account. Choose{' '}
        <Link href="/delete-account">Delete account</Link> and enter the code we email you. We
        delete your profile and feedback and revoke your API keys and connected apps. Shared
        expenses and balances stay under &quot;Deleted user&quot; so others can still settle up.
        Deleted data may remain in backups until they expire.
      </p>

      <h2>Contact us</h2>
      <p>
        For privacy questions or requests, email{' '}
        <a href={'mailto:' + feedbackEmail}>{feedbackEmail}</a>.
      </p>
    </article>
  </SiteLayout>
);

export default Privacy;

export const getServerSideProps = () => ({
  props: {
    feedbackEmail: env.FEEDBACK_EMAIL ?? 'hello@ossapps.dev',
    adsEnabled: !!(env.ADSENSE_CLIENT && env.ADSENSE_FEED_SLOT && env.ADSENSE_FEED_LAYOUT_KEY),
  },
});
