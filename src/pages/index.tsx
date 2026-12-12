import { type GetStaticProps } from 'next';
import { formatChangelogDate } from '~/components/Changelog/parts';
import {
  ACTION_CLASS,
  BODY_CLASS,
  CtaBand,
  Faq,
  H2_CLASS,
  KEY_CLASS,
  SiteLink,
  ThemedImage,
  WRAP,
} from '~/components/Site/blocks';
import {
  ANDROID_PLAY_STORE_URL,
  API_REFERENCE_PATH,
  DOCS_CONNECT_PATH,
  GITHUB_URL,
  IOS_APP_STORE_URL,
  MCP_REGISTRY_URL,
  MCP_URL,
  QUICK_SPLIT_PATH,
  SITE_URL,
} from '~/components/Site/constants';
import { HOME_FAQS } from '~/components/Site/faqs';
import { ReceiptSplitter } from '~/components/Site/ReceiptSplitter';
import { Seo, faqJsonLd } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { getChangelog } from '~/lib/changelog';
import { cn } from '~/lib/utils';

interface NewsItem {
  slug: string;
  title: string;
  summary: string;
  date: string;
}

const DESCRIPTION =
  'Keep track of who paid and who owes what with friends and groups. Free and open source, on iPhone, Android and the web.';

const JSON_LD = [
  {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'SplitPro',
    url: SITE_URL,
    description: DESCRIPTION,
    applicationCategory: 'FinanceApplication',
    operatingSystem: 'Any',
    isAccessibleForFree: true,
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  },
  ...[
    { operatingSystem: 'iOS', url: IOS_APP_STORE_URL },
    { operatingSystem: 'Android', url: ANDROID_PLAY_STORE_URL },
  ].map((app) => ({
    '@context': 'https://schema.org',
    '@type': 'MobileApplication',
    name: 'SplitPro: Split Expenses',
    ...app,
    applicationCategory: 'FinanceApplication',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  })),
  faqJsonLd(HOME_FAQS),
];

const H3_CLASS =
  'text-balance text-[clamp(28px,3.3vw,46px)] font-medium leading-[1.06] tracking-[-0.04em]';
const SMALL_H3_CLASS = 'text-2xl font-medium tracking-[-0.03em] md:text-[28px]';
const SECTION_Y = 'py-[68px] md:py-[118px]';
const TWO_COLUMNS = 'grid items-center gap-[30px] md:grid-cols-2 md:gap-11 lg:gap-[76px]';
const MONO_CLASS = 'font-receipt text-sm tracking-[-0.02em] text-ink-soft';

export default function Home({ news }: { news: NewsItem[] }) {
  return (
    <SiteLayout>
      <Seo
        title="SplitPro: split expenses with friends for free"
        description={DESCRIPTION}
        path="/"
        jsonLd={JSON_LD}
      />
      <Hero />
      <Dinner />
      <Features />
      <Assistant />
      <OpenSource />
      <LastCent />
      <Apps />
      <QuickSplit />
      <News news={news} />
      <section className={cn(WRAP, 'grid gap-[30px] border-t border-ink/15', NEWS_GRID)}>
        <div>
          <h2 className={cn(H2_CLASS, 'mb-3.5 md:mb-6')}>Questions</h2>
          <SiteLink href="/faq" className={ACTION_CLASS}>
            Read the full FAQ
          </SiteLink>
        </div>
        <Faq items={HOME_FAQS} />
      </section>
      <CtaBand />
    </SiteLayout>
  );
}

/** The current iPhone app in a simple frame. */
const Phone = () => (
  <div className="relative w-[min(92%,302px)] justify-self-center rounded-[16%/7.8%] bg-[#121313] p-[9px] shadow-[inset_0_0_0_1px_#565857,inset_0_0_0_2px_#fbfcfa,inset_0_0_0_4px_#888b88,inset_0_0_0_5px_#383938,0_2px_5px_#20222130,0_16px_22px_-16px_#20222155] os-dark:shadow-[inset_0_0_0_3px_#6b706d] md:w-[min(100%,352px)] md:p-[11px]">
    <ThemedImage
      name="balances"
      alt="Balances for Leo, Jamie and four more friends"
      width={720}
      height={1565}
      priority
      className="rounded-[14%/6.5%]"
    />
    <span
      aria-hidden
      className="absolute left-[36%] top-[2.7%] h-[4%] w-[28%] rounded-full bg-black"
    />
  </div>
);

const Hero = () => (
  <section
    className={cn(
      WRAP,
      'grid items-center gap-11 pb-[53px] pt-10 md:grid-cols-[54fr_46fr] md:gap-12 md:pb-[62px] md:pt-2',
    )}
  >
    <div className="md:pb-11">
      <h1 className="-translate-x-[0.03em] text-balance text-[clamp(42px,13.1vw,76px)] font-medium leading-[0.99] tracking-[-0.05em] md:text-[min(6.58vw,94px)]">
        Split expenses
        <br />
        with friends
      </h1>
      <p className="my-5 max-w-[36ch] text-pretty text-lg leading-[1.4] tracking-[-0.015em] md:mb-[30px] md:mt-[25px] md:text-[19px] lg:text-[22px]">
        Keep track of who paid and who owes what.
        <br />
        Free and open source.
      </p>
      <div className="flex flex-wrap items-center gap-5 md:gap-4 lg:gap-6">
        <SiteLink href="/balances" className={KEY_CLASS}>
          Open web app
        </SiteLink>
        <SiteLink
          href={IOS_APP_STORE_URL}
          className="flex min-h-12 items-center underline-offset-4 hover:underline"
        >
          iPhone
        </SiteLink>
        <SiteLink
          href={ANDROID_PLAY_STORE_URL}
          className="flex min-h-12 items-center underline-offset-4 hover:underline"
        >
          Android
        </SiteLink>
      </div>
    </div>
    <Phone />
  </section>
);

const Dinner = () => (
  <section id="how-it-works" className="site-band scroll-mt-4 bg-band text-band-ink">
    <div
      className={cn(
        WRAP,
        'grid items-center gap-8 py-[72px] md:grid-cols-[54fr_46fr] md:gap-12 md:py-[85px]',
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/brand/bill.webp"
        alt="Dinner paid by Alex, Finn and Mia. Three shares of AUD 33.33, 33.33 and 33.34."
        width={840}
        height={1541}
        loading="lazy"
        decoding="async"
        className="row-start-2 block h-auto w-full max-w-[420px] justify-self-center md:row-start-auto"
      />
      <div>
        <h2 className={H2_CLASS}>Three people paid</h2>
        <p className="mb-1.5 mt-5 max-w-[34ch] text-pretty text-lg leading-[1.4] tracking-[-0.015em] text-band-soft md:mb-3 md:mt-6 md:text-[19px] lg:text-[22px]">
          You paid $50 of a $100 dinner. Finn paid $40 and Mia paid $10. Your share is $33.33, so
          Mia owes you $16.67.
        </p>
        <a
          href="#the-last-cent"
          className="inline-flex min-h-11 items-center text-band-tone underline-offset-4 hover:underline"
        >
          Try this split
        </a>
      </div>
    </div>
  </section>
);

const FEATURES = [
  {
    title: 'Groups and friends',
    body: [
      'Split directly with one friend or start a group for a trip or shared home. Add friends by email, even before they sign up.',
      'Record a payment in one group, or settle everything with a friend in one currency.',
    ],
    image: {
      name: 'group',
      alt: 'Group controls and balances for Bob, Dan and Carla',
      width: 860,
      height: 677,
    },
  },
  {
    title: 'Five ways to split',
    body: [
      'Choose equal parts, percentages, shares, exact amounts or adjustments. Set a group default for the first three.',
      'Attach a receipt photo up to 5 MB. For regular bills, repeat daily, weekly, monthly, at month-end or yearly.',
    ],
    image: {
      name: 'form',
      alt: 'Museum tickets paid by two people, split equally, with the option to add a receipt',
      width: 860,
      height: 881,
    },
  },
  {
    title: 'Find an old expense',
    body: [
      'Search the web app by name, person, amount or category. Archive settled groups and reopen them later.',
      'Moving from Splitwise? Import friends, balances and groups from your JSON backup. Past expenses stay behind.',
    ],
    link: { href: '/blog/move-from-splitwise-to-splitpro', label: 'Import guide' },
    image: { name: 'archive', alt: 'Current and archived groups', width: 804, height: 712 },
  },
] as const;

const Features = () => (
  <section className={cn(WRAP, SECTION_Y)}>
    <h2 className={cn(H2_CLASS, 'mb-9 md:mb-[65px]')}>Shared expenses, day to day</h2>
    {FEATURES.map((feature, index) => (
      <article
        key={feature.title}
        className={cn(TWO_COLUMNS, 'border-t border-ink/15 py-[42px] last:pb-0 md:py-[60px]')}
      >
        <div>
          <h3 className={H3_CLASS}>{feature.title}</h3>
          {feature.body.map((text) => (
            <p key={text} className={cn(BODY_CLASS, 'mb-3 mt-[18px] md:my-[18px]')}>
              {text}
            </p>
          ))}
          {'link' in feature ? (
            <SiteLink href={feature.link.href} className={ACTION_CLASS}>
              {feature.link.label}
            </SiteLink>
          ) : null}
        </div>
        <div
          className={cn(
            'w-full max-w-[430px] justify-self-center overflow-hidden os-dark:rounded-[22px] os-dark:bg-band os-dark:py-[15px]',
            1 === index && 'md:col-start-1 md:row-start-1',
          )}
        >
          <ThemedImage {...feature.image} />
        </div>
      </article>
    ))}
  </section>
);

const Assistant = () => (
  <section
    className={cn('bg-sheet os-dark:border-y os-dark:border-ink/15 os-dark:bg-band', SECTION_Y)}
  >
    <div className={WRAP}>
      <h2 className={cn(H2_CLASS, 'mb-9 md:mb-[65px]')}>Ask your assistant</h2>
      <div className={TWO_COLUMNS}>
        <figure className="md:rounded-[28px] md:bg-paper md:p-5 os-dark:md:bg-[#1d201f] lg:p-9">
          <figcaption className={cn(MONO_CLASS, 'mb-3')}>Example · Claude</figcaption>
          <p className="mb-6 ml-auto mt-[30px] max-w-[32ch] rounded-[22px_22px_4px_22px] bg-paper px-5 py-4 text-[17px] leading-[1.42] os-dark:bg-[#323534] md:bg-sheet md:text-[19px]">
            How much did I lend for dinner at Taberna on 6 December?
          </p>
          <p className="max-w-[32ch] text-[17px] leading-[1.42] md:text-[19px]">
            You lent €50. You and Bob Silva both paid for dinner.
          </p>
          <p className={cn(MONO_CLASS, 'mb-3 mt-[30px] md:mt-[50px]')}>In SplitPro</p>
          <div className="max-w-[420px] overflow-hidden rounded-[15px] md:max-w-none">
            <ThemedImage
              name="entry"
              alt="Dinner at Taberna, 6 Dec. You lent EUR 50.00."
              width={860}
              height={143}
              className="-ml-[4.5%] !w-[109%] max-w-none"
            />
          </div>
        </figure>
        <div className="pt-3 md:pt-0">
          <h3 className={SMALL_H3_CLASS}>Claude, ChatGPT and Cursor</h3>
          <p className={cn(BODY_CLASS, 'my-3 md:my-[18px]')}>
            Connect over MCP to look up a balance or add an expense. Choose read-only or read and
            write access. ChatGPT needs custom connectors.
          </p>
          <code className={MONO_CLASS}>{MCP_URL}</code>
          <div className="mt-[22px] flex flex-wrap items-center gap-[18px] md:gap-6">
            <SiteLink href={DOCS_CONNECT_PATH} className={ACTION_CLASS}>
              Connect an assistant
            </SiteLink>
            <SiteLink href={MCP_REGISTRY_URL} className={ACTION_CLASS}>
              MCP Registry
            </SiteLink>
          </div>
          <h3 className={cn(SMALL_H3_CLASS, 'mt-[42px]')}>REST API</h3>
          <p className={cn(BODY_CLASS, 'my-3 md:my-[18px]')}>
            Create a key under Account › API &amp; AI. Your scripts use the same rules as the app.
          </p>
          <SiteLink href={API_REFERENCE_PATH} className={ACTION_CLASS}>
            API reference
          </SiteLink>
        </div>
      </div>
    </div>
  </section>
);

const OpenSource = () => (
  <section className="site-band bg-band py-[68px] text-band-ink md:py-[94px]">
    <div className={cn(WRAP, TWO_COLUMNS)}>
      <h2 className={cn(H2_CLASS, 'md:max-w-[10ch]')}>Free and open source</h2>
      <div>
        <p className={cn(BODY_CLASS, 'text-band-soft')}>
          Add as many expenses as you like. Read the code, contribute on GitHub or run your own copy
          under the MIT license.
        </p>
        <div className="mt-[22px] flex flex-wrap items-center gap-[18px] md:gap-6">
          <SiteLink
            href={GITHUB_URL}
            className="inline-flex min-h-11 items-center text-band-tone underline-offset-4 hover:underline"
          >
            View on GitHub
          </SiteLink>
          <SiteLink
            href={`${GITHUB_URL}#readme`}
            className="inline-flex min-h-11 items-center text-band-tone underline-offset-4 hover:underline"
          >
            Self-hosting guide
          </SiteLink>
        </div>
      </div>
    </div>
  </section>
);

const PROOF = [
  {
    title: 'Whole cents',
    body: 'SplitPro works in whole cents, so the shares always add up to the bill.',
  },
  {
    title: 'Multiple payers',
    body: 'Each person’s balance is what they paid minus their share, so everyone’s balances add up to zero.',
  },
  {
    title: 'Balance check',
    body: 'A read-only check recalculates every balance from the expense history and reports any difference.',
  },
] as const;

const LastCent = () => (
  <>
    <section id="the-last-cent" className={cn(WRAP, 'scroll-mt-4 py-[72px] md:py-[125px]')}>
      <ReceiptSplitter
        intro={
          <>
            <h2 className={H2_CLASS}>The last cent</h2>
            <p className={cn(BODY_CLASS, 'mt-5 max-w-[34ch] md:mt-6')}>
              Split $100 three ways and one person pays a cent more. Try a different total or group
              size.
            </p>
          </>
        }
      />
    </section>
    <section
      aria-label="How SplitPro keeps the numbers right"
      className={cn(
        WRAP,
        'grid gap-[22px] border-t border-ink/15 pb-[72px] pt-[42px] md:grid-cols-3 md:gap-10 md:pb-[108px] md:pt-[50px]',
      )}
    >
      {PROOF.map((item) => (
        <div key={item.title}>
          <h3 className={SMALL_H3_CLASS}>{item.title}</h3>
          <p className={cn(BODY_CLASS, 'mt-[9px] md:mt-[18px] md:text-lg')}>{item.body}</p>
        </div>
      ))}
    </section>
  </>
);

const Apps = () => (
  <section id="apps" className="scroll-mt-4 bg-tray pt-[68px] md:pt-[118px]">
    <div className={cn(WRAP, TWO_COLUMNS, 'items-end gap-3.5')}>
      <div className="min-w-0">
        <h2 className={cn(H2_CLASS, 'max-w-[16ch]')}>The same account everywhere</h2>
        <p className={cn(BODY_CLASS, 'mb-0 mt-[18px]')}>
          Use iPhone, Android or the web in 15 languages. Track 119 currencies separately. Get push
          notifications when expenses change or someone settles up.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 md:justify-start md:pb-5 lg:justify-end">
        <SiteLink href={IOS_APP_STORE_URL} className="block rounded-lg">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/brand/app-store.svg"
            alt="Download on the App Store"
            width={138}
            height={46}
            className="block h-10 w-auto lg:h-[46px]"
          />
        </SiteLink>
        <SiteLink href={ANDROID_PLAY_STORE_URL} className="block rounded-lg">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/brand/google-play.webp"
            alt="Get it on Google Play"
            width={154}
            height={46}
            className="block h-10 w-auto lg:h-[46px]"
          />
        </SiteLink>
        <SiteLink href="/balances" className={cn(ACTION_CLASS, 'ml-1.5')}>
          Use the web app
        </SiteLink>
      </div>
    </div>
    <div className="mx-auto mt-3 w-full max-w-[1320px] md:mt-6">
      <ThemedImage
        name="devices"
        alt="Matching balances on a laptop and iPhone"
        width={2640}
        height={1560}
      />
    </div>
  </section>
);

const QuickSplit = () => (
  <section className={cn(WRAP, TWO_COLUMNS, 'py-[68px] md:py-[86px]')}>
    <h2 className={H2_CLASS}>Just one trip?</h2>
    <div>
      <p className={cn(BODY_CLASS, 'mt-0')}>
        Add names and bills, see the fewest payments needed to settle up, then share a link. Nobody
        needs an account.
      </p>
      <SiteLink href={QUICK_SPLIT_PATH} className={cn(ACTION_CLASS, 'mt-2')}>
        Start a quick split
      </SiteLink>
    </div>
  </section>
);

const NEWS_GRID = 'items-start py-[68px] md:grid-cols-[40fr_60fr] md:gap-11 md:py-24 lg:gap-[76px]';

const News: React.FC<{ news: NewsItem[] }> = ({ news }) => (
  <section className={cn(WRAP, 'grid gap-[30px] border-t border-ink/15', NEWS_GRID)}>
    <div>
      <h2 className={cn(H2_CLASS, 'mb-3.5 md:mb-6')}>What’s new</h2>
      <SiteLink href="/changelog" className={ACTION_CLASS}>
        Full changelog
      </SiteLink>
    </div>
    <ul>
      {news.map((item) => (
        <li
          key={item.slug}
          className="border-ink/15 [&+&]:mt-[26px] [&+&]:border-t [&+&]:pt-[26px]"
        >
          <SiteLink
            href={`/changelog#${item.slug}`}
            className="group grid gap-2.5 lg:grid-cols-[125px_1fr] lg:gap-5"
          >
            <time dateTime={item.date} className={cn(MONO_CLASS, 'lg:pt-1.5')}>
              {formatChangelogDate(item.date)}
            </time>
            <span>
              <span
                className={cn(SMALL_H3_CLASS, 'block underline-offset-4 group-hover:underline')}
              >
                {item.title}
              </span>
              <span className="mt-1.5 block max-w-[43ch] text-[17px] leading-[1.43] text-ink-soft md:text-lg">
                {item.summary}
              </span>
            </span>
          </SiteLink>
        </li>
      ))}
    </ul>
  </section>
);

export const getStaticProps: GetStaticProps<{ news: NewsItem[] }> = () => ({
  props: {
    news: getChangelog()
      .slice(0, 3)
      .map(({ slug, title, summary, date }) => ({ slug, title, summary, date })),
  },
});
