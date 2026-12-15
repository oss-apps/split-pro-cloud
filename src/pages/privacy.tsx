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
        This policy covers splitpro.app and our iOS and Android apps. We use your data to keep track
        of who owes whom. We don&apos;t sell it or move money.
      </p>

      <h2>Who can see your expenses</h2>
      <p>
        We save your friends, groups, expenses, splits, notes and settle-ups. Payers, participants
        and current group members can see the expense and its notes. Anyone with a valid group
        invite link can sign in and join.
      </p>
      <p>
        Adding someone by email can show their name and photo or create a profile for them. A
        Splitwise import adds friends, balances, groups and members, including names and emails.
      </p>
      <p>
        <strong>Receipts.</strong> We store attachments in Cloudflare R2. People who can see the
        expense can open the receipt. Anyone with the direct file link can also open it without
        signing in. Removing a receipt or deleting an expense or account doesn&apos;t erase the
        uploaded file.
      </p>
      <p>
        <strong>Quick split.</strong> We save the split name, people and expenses without an
        account. Anyone with the link can view and edit them. Your browser remembers recent splits.
      </p>

      <h2 id="api-and-ai">API keys and connected AI apps</h2>
      <p>
        You can create an API key for a script or connect Claude, ChatGPT or another assistant
        through MCP using OAuth or a key. Choose what to allow:
      </p>
      <ul className="mt-3 list-disc space-y-2 pl-6">
        <li>
          <strong>Read only</strong> lets the app look up your profile, friends, groups, balances
          and expenses, and preview splits. Results can include names, email addresses, IDs, expense
          descriptions, dates, amounts, who paid and each person&apos;s share. Expense results
          don&apos;t include receipt files or separate expense notes.
        </li>
        <li>
          <strong>Read and write</strong> also lets it add expenses, record settle-ups and edit or
          delete entries you took part in.
        </li>
      </ul>
      <p>
        If you ask an assistant what you owe a friend, it can send us their name and get back
        matching people and balances. Its provider handles the results under its own privacy policy.
        People you split with can also share expense details this way.
      </p>
      <p>
        We store hashes of keys and OAuth tokens, key prefixes, permissions and the approximate time
        each key or app was last used. We count requests to limit abuse. Expenses show &quot;Added
        via API&quot; or the connected app&apos;s name. To avoid duplicate changes, we may save a
        request fingerprint and result for a 24-hour retry window.
      </p>
      <p>
        Anyone with your key can use it. In <Link href="/account/api">Account › API &amp; AI</Link>{' '}
        on the web, choose Revoke for a key or Disconnect for an app. Access stops immediately. This
        doesn&apos;t erase data already sent.
      </p>

      <h2>Signing in</h2>
      <p>
        We store your email, name and preferred currency. Google and Apple can share an account ID,
        name and email, including an Apple relay address. We also save Google sign-in tokens and
        your Google photo if provided. A browser cookie or app token keeps you signed in.
      </p>
      <p>
        Email sign-in links and codes expire after 10 minutes. On the web, we send your IP address
        and a verification token to Cloudflare Turnstile to check for bots. To limit abuse, we count
        requests by email, IP address and network. IP-based counters expire within 24 hours. We
        clear expired records as new requests come in.
      </p>

      <h2>Email and notifications</h2>
      <p>
        Unsend delivers sign-in emails, account deletion codes and confirmations, feedback and
        replies, and invitations when enabled. We save feedback with your name, email, platform and
        app version when available so we can reply.
      </p>
      <p>
        If you turn on notifications, we save your browser&apos;s push subscription (address and
        keys) or your Expo push token, platform and device name if available. Expo delivers mobile
        alerts through Apple (APNs) or Google (FCM). Alerts about expenses, settle-ups and groups
        can include names, emails, descriptions and amounts. You can turn them off in Account.
      </p>

      <h2>Hosting and usage</h2>
      <p>
        Railway hosts SplitPro. Cloudflare handles web traffic. Expo also delivers app updates.
        Server logs can include errors, receipt upload links, imported group and member details, and
        participant records when deleting expenses. Discord receives alerts about email failures and
        usage limits that can include error details, feedback IDs or user IDs.
      </p>
      <p>
        The public site and docs use Umami to count visits without cookies. It respects Do Not Track
        and receives page URLs (including Quick split links), titles, referrers, IP addresses and
        browser details. Signed-in pages don&apos;t load Umami, but it can keep counting page views
        if you enter the app from the public site without a full reload.
      </p>
      <p>
        To count active accounts, we record your user ID, day and platform (web, iOS or Android)
        when you use the app while signed in.
      </p>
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
        In Account, choose Download SplitPro data for a JSON file with friends, groups, memberships
        and balances. For individual expenses, use Export on a friend&apos;s page on the web.
      </p>
      <p>
        We keep your profile until you choose <Link href="/delete-account">Delete account</Link> in
        Account and confirm by email. We remove your name, email, photo, sign-ins, sessions, push
        registrations, friends list, feedback records, platform activity, API keys and app
        connections.
      </p>
      <p>
        Expenses, notes and balances stay under &quot;Deleted user&quot; so others can still settle
        up. Deleting an expense marks it as deleted in the history. Deleted data can remain in
        backups until they expire.
      </p>

      <h2>Contact us</h2>
      <p>
        For questions, corrections or deletion requests, email{' '}
        <a href={'mailto:' + feedbackEmail}>{feedbackEmail}</a>. SplitPro isn&apos;t for children
        under 13. Please tell us if a child has shared personal information. We post policy updates
        here.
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
