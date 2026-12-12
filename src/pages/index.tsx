import { type GetStaticProps } from 'next';
import { formatChangelogDate } from '~/components/Changelog/parts';
import { CopyButton, ExpensePhone, PhoneFrame } from '~/components/Site/AssistantDemo';
import { QuickSplitReceipt } from '~/components/Site/QuickSplitReceipt';
import { Seo, faqJsonLd } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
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
  SITE_URL,
} from '~/components/Site/constants';
import { HOME_FAQS } from '~/components/Site/faqs';
import { getChangelog } from '~/lib/changelog';
import { cn } from '~/lib/utils';

interface NewsItem {
  slug: string;
  title: string;
  summary: string;
  date: string;
}

const DESCRIPTION =
  'Track who paid and who owes with friends and groups. Free and open source, with unlimited expenses and no daily limit, on iPhone, Android and the web.';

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
      <Assistant />
      <Features />
      <SplitBill />
      <OpenSource />
      <Apps />
      <News news={news} />
      <section className={cn(WRAP, 'grid gap-[30px] border-t border-ink/15', NEWS_GRID)}>
        <div>
          <h2 className={cn(H2_CLASS, 'mb-3.5 md:mb-6')}>Common questions</h2>
          <SiteLink href="/faq" className={ACTION_CLASS}>
            Read the full FAQ
          </SiteLink>
        </div>
        <Faq items={HOME_FAQS} />
      </section>
      <CtaBand
        title="Start tracking shared bills"
        description="Free on iPhone, Android and the web, with no daily expense limit. Or try a quick split right away."
      />
    </SiteLayout>
  );
}

/** The current iPhone app in a simple frame. */
const Phone = () => (
  <PhoneFrame>
    <ThemedImage
      name="balances"
      alt="Balances for Leo, Jamie and four more friends"
      width={720}
      height={1565}
      priority
      className="rounded-[14%/6.5%]"
    />
  </PhoneFrame>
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
      <p className="my-5 max-w-[38ch] text-pretty text-lg leading-[1.4] tracking-[-0.015em] md:mb-[30px] md:mt-[25px] md:text-[19px] lg:text-[22px]">
        Keep track of who paid and who owes what, on iPhone, Android and the web. Free and open
        source, with unlimited expenses and no daily limit.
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

const FEATURES = [
  {
    title: 'Several people paid',
    body: [
      'When two or three people pitch in on dinner, groceries or a booking, enter what each person paid on the same expense.',
      'SplitPro works out the balances from there, so everyone sees who paid and what they owe.',
    ],
    image: {
      name: 'payers',
      alt: 'Dinner for AUD 100.00 paid by Alex Lane, Finn Cole and Mia Park',
      width: 860,
      height: 763,
    },
  },
  {
    title: 'Groups, friends and settle up',
    body: [
      'Split one-to-one with a friend or start a group for a trip, dinner or shared home. Add friends by email, even before they sign up.',
      'Check running balances anytime. Record a payment inside a group, or settle your full balance with a friend in one currency.',
    ],
    image: {
      name: 'group',
      alt: 'Group controls to add an expense, settle up or invite, above balances for Bob, Dan and Carla',
      width: 860,
      height: 677,
    },
  },
  {
    title: 'Five ways to split, with receipts',
    body: [
      'Split equally, by percentage, by shares, by exact amounts or with adjustments. Save a group default for equal, percentage or share splits.',
      'Attach a receipt photo to any expense so everyone can check the bill.',
    ],
    image: {
      name: 'form',
      alt: 'Museum tickets paid by two people, split equally, with the option to add a receipt',
      width: 860,
      height: 881,
    },
  },
] as const;

const MORE_FEATURES = [
  {
    title: 'Push notifications',
    body: 'Get notified on iPhone and Android when a friend adds, edits or settles an expense.',
  },
  {
    title: '119 currencies, kept separate',
    body: 'Log bills in 119 currencies. Balances stay separate per currency, and each group can set a default.',
  },
  {
    title: 'Repeating bills',
    body: 'Set rent, utilities or shared subscriptions to repeat daily, weekly, monthly, at month-end or yearly.',
  },
  {
    title: 'Exact cents',
    body: 'Every split is worked out in whole cents with integer math, so shares always add up to the bill.',
  },
] as const;

const Features = () => (
  <section className={cn(WRAP, SECTION_Y)}>
    <h2 className={cn(H2_CLASS, 'mb-9 md:mb-[65px]')}>Built for shared bills</h2>
    {FEATURES.map((feature, index) => (
      <article
        key={feature.title}
        className={cn(TWO_COLUMNS, 'border-t border-ink/15 py-[42px] md:py-[60px]')}
      >
        <div>
          <h3 className={H3_CLASS}>{feature.title}</h3>
          {feature.body.map((text) => (
            <p key={text} className={cn(BODY_CLASS, 'mb-3 mt-[18px] md:my-[18px]')}>
              {text}
            </p>
          ))}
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
    <div className="grid gap-8 border-t border-ink/15 pt-[42px] md:grid-cols-2 md:gap-x-11 md:gap-y-10 md:pt-[60px] lg:gap-x-[76px]">
      {MORE_FEATURES.map((item) => (
        <div key={item.title}>
          <h3 className={SMALL_H3_CLASS}>{item.title}</h3>
          <p className={cn(BODY_CLASS, 'mt-2.5 md:mt-3')}>{item.body}</p>
        </div>
      ))}
    </div>
  </section>
);

const CHAT = [
  { from: 'you', text: 'Add dinner at Café Lua, 84.60, split equally with Maya and Tom' },
  { from: 'tool', text: 'create_expense' },
  {
    from: 'assistant',
    text: 'Added Dinner at Café Lua (USD 84.60), paid by you and split equally between you, Maya Chen and Tom Becker. Maya and Tom each owe you USD 28.20.',
  },
  { from: 'you', text: 'How much does Tom owe me now?' },
  { from: 'tool', text: 'get_balances' },
  { from: 'assistant', text: 'Tom Becker owes you USD 28.20, all from tonight’s dinner.' },
] as const;

const CLIENTS = ['Claude', 'Claude Code', 'ChatGPT', 'Cursor'] as const;

const Assistant = () => (
  <section
    id="assistant"
    aria-labelledby="assistant-title"
    className="scroll-mt-4 bg-sheet py-[68px] os-dark:border-y os-dark:border-ink/15 os-dark:bg-band md:py-[118px]"
  >
    <div className={WRAP}>
      <h2
        id="assistant-title"
        className="text-balance text-[clamp(44px,12.5vw,72px)] font-medium leading-[0.99] tracking-[-0.05em] md:text-[min(6.58vw,94px)]"
      >
        Add bills by asking
      </h2>
      <p className="mt-5 max-w-[40ch] text-pretty text-lg leading-[1.4] tracking-[-0.015em] text-ink-soft md:text-[22px]">
        Connect SplitPro to your AI assistant over MCP. Add an expense or check who owes you by
        asking, with read-only or read and write access.
      </p>
      <div className="mt-10 grid items-center gap-10 md:mt-14 md:grid-cols-[1fr_auto] md:gap-12 lg:gap-20">
        <figure className="rounded-[28px] bg-paper p-5 os-dark:bg-[#1d201f] md:p-8 lg:p-10">
          <figcaption className={cn(MONO_CLASS, 'mb-6')}>Example conversation</figcaption>
          <ol className="grid gap-4 text-[17px] leading-[1.42] md:text-xl">
            {CHAT.map((turn, index) =>
              'tool' === turn.from ? (
                <li key={index} className={cn(MONO_CLASS, 'flex items-center gap-2')}>
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-signal" />
                  <span className="sr-only">The assistant calls </span>SplitPro · {turn.text}
                </li>
              ) : 'you' === turn.from ? (
                <li
                  key={index}
                  className="ml-auto max-w-[34ch] rounded-[22px_22px_4px_22px] bg-sheet px-5 py-3.5 os-dark:bg-[#323534]"
                >
                  <span className="sr-only">You: </span>
                  {turn.text}
                </li>
              ) : (
                <li key={index} className="max-w-[40ch]">
                  <span className="sr-only">Assistant: </span>
                  {turn.text}
                </li>
              ),
            )}
          </ol>
        </figure>
        <ExpensePhone />
      </div>
      <div className="mt-12 grid gap-10 border-t border-ink/15 pt-10 md:mt-16 md:grid-cols-2 md:gap-11 lg:gap-[76px]">
        <div>
          <h3 className={SMALL_H3_CLASS}>Connect over MCP</h3>
          <div className="mt-4 flex max-w-[460px] items-center gap-2 rounded-xl border border-ink/20 py-1.5 pl-4 pr-1.5">
            <code className="min-w-0 flex-1 truncate font-receipt text-base">{MCP_URL}</code>
            <CopyButton text={MCP_URL} label="Copy the MCP server URL" />
          </div>
          <ul aria-label="Works with" className="mt-5 flex flex-wrap gap-2">
            {CLIENTS.map((client) => (
              <li
                key={client}
                className="rounded-full border border-ink/20 px-3.5 py-1.5 text-[15px]"
              >
                {client}
              </li>
            ))}
          </ul>
          <p className={cn(BODY_CLASS, 'mt-4 text-base md:text-[17px]')}>
            Works with VS Code, Codex, Gemini CLI and other MCP clients too. ChatGPT needs custom
            connectors.
          </p>
        </div>
        <div>
          <h3 className={SMALL_H3_CLASS}>Use the REST API</h3>
          <p className={cn(BODY_CLASS, 'my-3 md:my-[18px]')}>
            Create a key under Account › API &amp; AI to read balances, log expenses or record
            settle-ups from your own scripts. SplitPro only tracks balances and never moves money.
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
            <SiteLink href={DOCS_CONNECT_PATH} className={ACTION_CLASS}>
              Connect an assistant
            </SiteLink>
            <SiteLink href={API_REFERENCE_PATH} className={ACTION_CLASS}>
              API docs
            </SiteLink>
            <SiteLink href={MCP_REGISTRY_URL} className={ACTION_CLASS}>
              MCP Registry
            </SiteLink>
          </div>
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
          Add as many expenses as you like, with no daily limit. Read the code on GitHub, report
          issues, contribute changes or host your own copy under the MIT license.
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

const SplitBill = () => (
  <section id="split-a-bill" className={cn(WRAP, 'scroll-mt-4 py-[72px] md:py-[125px]')}>
    <QuickSplitReceipt
      intro={
        <>
          <h2 className={H2_CLASS}>Split a bill, no account needed</h2>
          <p className={cn(BODY_CLASS, 'mt-5 max-w-[38ch] md:mt-6')}>
            Enter the bill and who was there. Share the link and anyone in the group can check
            balances and add more expenses.
          </p>
        </>
      }
    />
  </section>
);

const Apps = () => (
  <section id="apps" className="scroll-mt-4 bg-tray pt-[68px] md:pt-[118px]">
    <div className={cn(WRAP, TWO_COLUMNS, 'items-end gap-3.5')}>
      <div className="min-w-0">
        <h2 className={cn(H2_CLASS, 'max-w-[16ch]')}>One account, every device</h2>
        <p className={cn(BODY_CLASS, 'mb-0 mt-[18px]')}>
          Use iPhone, Android and the web with the same account. Balances stay in sync across
          devices, in 15 languages, with push notifications when something changes.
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

const NEWS_GRID = 'items-start py-[68px] md:grid-cols-[40fr_60fr] md:gap-11 md:py-24 lg:gap-[76px]';

const News: React.FC<{ news: NewsItem[] }> = ({ news }) => (
  <section className={cn(WRAP, 'grid gap-[30px] border-t border-ink/15', NEWS_GRID)}>
    <div>
      <h2 className={cn(H2_CLASS, 'mb-3.5 md:mb-6')}>Recently shipped</h2>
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
