import { type NextPage } from 'next';
import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { env } from '~/env';

const Privacy: NextPage<{ feedbackEmail: string; adsEnabled: boolean }> = ({
  feedbackEmail,
  adsEnabled,
}) => {
  return (
    <SiteLayout>
      <Seo
        title="Privacy policy | SplitPro"
        description="What information SplitPro collects, how it is used, and the choices you have."
        path="/privacy"
      />
      <div className="mx-auto max-w-3xl px-5 lg:px-8">
        <h1 className="mt-14 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Privacy Policy
        </h1>
        <p className="text-sm text-gray-400">Last Updated: 06 Mar, 2022</p>

        <p className="mt-4 text-lg text-gray-400">
          SplitPro is committed to protecting your privacy. This Privacy Policy outlines how we
          collect, use, and disclose your information when you use SplitPro.
        </p>

        <p className="mt-16 text-xl font-semibold">Information We Collect</p>
        <p className="mt-4 text-lg text-gray-300">Personal Information</p>
        <p className="mt-0.5 text-lg text-gray-400">
          When you create an account, we collect your email address, name, photo (if you choose to
          continue with Google).
        </p>
        <p className="mt-4 text-lg text-gray-300">Usage Data</p>
        <p className="mt-0.5 text-lg text-gray-400">
          We automatically collect information about how you interact with the Service, such as
          pages visited and features used.
        </p>
        <p className="mt-4 text-lg text-gray-300">Feedback</p>
        <p className="mt-0.5 text-lg text-gray-400">
          When you send us feedback, we store it with your account, name and email address so we can
          reply. It is deleted when you delete your account.
        </p>
        <p className="mt-4 text-lg text-gray-300">Quick splits</p>
        <p className="mt-0.5 text-lg text-gray-400">
          When you use Quick split without an account, we store the split&apos;s name, the names you
          enter and the expenses, so that everyone with the link sees the same split. Anyone with
          the link can view and edit it.
        </p>

        <p className="mt-16 text-xl font-semibold">How We Use Your Information</p>
        <div className="mt-1 text-lg text-gray-400">
          We use your information for the following purposes:
          <ul className="list-inside list-disc">
            <li>To provide and maintain the Service</li>
            <li>To improve and personalize your experience with the Service</li>
            <li>To communicate with you about updates, promotions, and customer support</li>
            <li>To show people your name and photo if they have your email address</li>
          </ul>
        </div>
        <p className="mt-16 text-xl font-semibold">Sharing Your Information</p>
        <p className="mt-1 text-lg text-gray-400">
          We do not sell, rent, or share your personal information with third parties
          {adsEnabled ? ', except as described under Advertising below' : ''}.
        </p>
        {adsEnabled ? (
          <>
            <p id="advertising" className="mt-16 scroll-mt-8 text-xl font-semibold">
              Advertising
            </p>
            <p className="mt-1 text-lg text-gray-400">
              We show ads from Google AdSense on some pages. Google and its partners may use cookies
              and your device&apos;s IP address to serve and measure ads, and, where you have given
              consent, to personalise them. We never share your expenses, balances, name or email
              with advertisers. You can learn how Google uses this data at{' '}
              <a
                href="https://policies.google.com/technologies/partner-sites"
                className="underline"
                target="_blank"
                rel="noreferrer"
              >
                policies.google.com/technologies/partner-sites
              </a>{' '}
              and manage ad personalisation at{' '}
              <a
                href="https://adssettings.google.com"
                className="underline"
                target="_blank"
                rel="noreferrer"
              >
                adssettings.google.com
              </a>
              .
            </p>
          </>
        ) : null}
        <p className="mt-16 text-xl font-semibold">Data Security</p>
        <p className="mt-1 text-lg text-gray-400">
          We take reasonable steps to protect your information from unauthorized access, use, or
          disclosure. However, no method of transmission or storage is completely secure, and we
          cannot guarantee the absolute security of your information.
        </p>

        <p className="mt-16 text-xl font-semibold">5. Data Retention</p>
        <p className="mt-1 text-lg text-gray-400">
          We retain your personal information for as long as necessary to provide the Service,
          comply with legal obligations, resolve disputes, and enforce our agreements.
        </p>

        <p className="mt-16 text-xl font-semibold">6. Your Rights</p>
        <p className="mt-1 text-lg text-gray-400">
          You may access, update, or request the deletion of your personal information by contacting
          us at{' '}
          <a className="underline" href={'mailto:' + feedbackEmail}>
            {feedbackEmail ?? ''}
          </a>
          .
        </p>

        <p className="mt-16 text-xl font-semibold">7. Children&apos;s Privacy</p>
        <p className="mt-1 text-lg text-gray-400">
          The Service is not intended for users under 13 years old. We do not knowingly collect
          personal information from children under 13. If you are a parent or guardian and believe
          your child has provided us with personal information, please contact us at{' '}
          <a className="underline" href={'mailto:' + feedbackEmail}>
            {feedbackEmail ?? ''}
          </a>
          .
        </p>
        <p className="mt-16 text-xl font-semibold">8. Changes to This Policy</p>
        <p className="mt-1 text-lg text-gray-400">
          We may update this Policy from time to time. We will notify you of any changes by posting
          the updated Policy on this page. By continuing to use the Service, you agree to be bound
          by the updated Policy.
        </p>
        <p className="mt-16 text-xl font-semibold">9. Contact</p>
        <p className="mt-1 text-lg text-gray-400">
          If you have any questions or concerns regarding this Privacy Policy, please contact us at{' '}
          <a className="underline" href={'mailto:' + feedbackEmail}>
            {feedbackEmail ?? ''}
          </a>
          .
        </p>
      </div>
    </SiteLayout>
  );
};

export default Privacy;

export async function getServerSideProps() {
  return {
    props: {
      feedbackEmail: env.FEEDBACK_EMAIL ?? '',
      adsEnabled: !!(env.ADSENSE_CLIENT && env.ADSENSE_FEED_SLOT && env.ADSENSE_FEED_LAYOUT_KEY),
    },
  };
}
