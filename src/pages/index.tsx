import {
  Bell,
  Check,
  Coins,
  Copy,
  Divide,
  FileUp,
  Globe2,
  Import,
  Repeat,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  ANDROID_PLAY_STORE_URL,
  DOCS_CONNECT_PATH,
  DOCS_PATH,
  GITHUB_URL,
  IOS_APP_STORE_URL,
  MCP_URL,
  QUICK_SPLIT_PATH,
  SITE_URL,
} from '~/components/Site/constants';
import { AndroidLogo, AppleLogo } from '~/components/AppDownload';
import {
  CtaBand,
  Faq,
  type FaqItem,
  PrimaryLink,
  SecondaryLink,
  SectionHeading,
} from '~/components/Site/blocks';
import { Seo, faqJsonLd } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';

const FAQS: FaqItem[] = [
  {
    question: 'Is SplitPro free?',
    answer:
      'Yes. Signing up, adding expenses, creating groups, recurring bills, receipt photos, and settling up are all free. There is no daily limit on expenses.',
  },
  {
    question: 'Do I need to download an app?',
    answer:
      'No. SplitPro has apps on the App Store and Google Play, and your account also works in any browser at splitpro.app.',
  },
  {
    question: 'Do my friends need an account?',
    answer:
      'Not before you start. Add a friend by email and log expenses right away. When they sign in with that email, their balances are waiting for them.',
  },
  {
    question: 'Can I move my data from Splitwise?',
    answer:
      'Yes. Upload a Splitwise JSON backup to import your friends with their current balances, along with your groups and members. Individual past expenses are not imported. See the blog for step-by-step instructions.',
  },
  {
    question: 'Can SplitPro repeat expenses like rent automatically?',
    answer:
      'Yes. Set an expense to repeat daily, weekly, monthly, on the last day of the month, or yearly. Each repeat posts like a normal expense and sends the same notification. Anyone in the expense can pause or stop it (in a group, as long as they are still a member).',
  },
  {
    question: 'Which currencies are supported?',
    answer:
      '119 currencies. Every expense keeps the currency it was paid in, and balances stay separate per currency.',
  },
  {
    question: 'Does SplitPro have an API?',
    answer:
      'Yes. SplitPro has a free REST API and an MCP server. Create a read-only or read and write API key in Account > API & AI on the web. You can read balances, groups, friends, and expenses, add, edit, or delete expenses, and record settle-ups. SplitPro never moves money. See the API docs at splitpro.app/docs.',
    content: (
      <>
        Yes. SplitPro has a free REST API and an MCP server. Create a read-only or read and write
        API key in Account &gt; API &amp; AI on the web. You can read balances, groups, friends, and
        expenses, add, edit, or delete expenses, and record settle-ups. SplitPro never moves money.
        See the{' '}
        <a href={DOCS_PATH} className="text-primary hover:underline">
          API docs
        </a>
        .
      </>
    ),
  },
  {
    question: 'Can I use SplitPro with Claude or ChatGPT?',
    answer:
      "Yes. Add SplitPro's MCP server at https://mcp.splitpro.app/mcp. It works with Claude (Claude.ai, desktop, and Claude Code), Cursor, VS Code, Codex, Gemini CLI, and other MCP clients, and in ChatGPT where custom MCP connectors are available. It asks you to sign in and choose read only or read and write access. Free, same as the app. See Connect an AI assistant at splitpro.app/docs/connect.",
    content: (
      <>
        Yes. Add SplitPro&apos;s MCP server at{' '}
        <code className="font-mono text-gray-200">{MCP_URL}</code>. It works with Claude (Claude.ai,
        desktop, and Claude Code), Cursor, VS Code, Codex, Gemini CLI, and other MCP clients, and in
        ChatGPT where custom MCP connectors are available. It asks you to sign in and choose read
        only or read and write access. Free, same as the app. See{' '}
        <a href={DOCS_CONNECT_PATH} className="text-primary hover:underline">
          Connect an AI assistant
        </a>
        .
      </>
    ),
  },
  {
    question: 'Is SplitPro open source?',
    answer:
      'Yes, under the MIT license. You can read the code on GitHub or host your own copy on your own server.',
  },
];

const JSON_LD = [
  {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'SplitPro',
    url: SITE_URL,
    description:
      'Track shared expenses with friends and groups, see who owes whom, and settle up. Free, open source, and no daily limit on expenses.',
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
  faqJsonLd(FAQS),
];

export default function Home() {
  return (
    <SiteLayout>
      <Seo
        title="SplitPro: split expenses with friends for free"
        description="Track shared expenses for trips and shared homes. Split uneven bills, add unlimited expenses, and use the API or AI assistants. Free and open source."
        path="/"
        jsonLd={JSON_LD}
      />
      <Hero />
      <Features />
      <Showcase />
      <AiAndApi />
      <QuickSplitPromo />
      <Why />
      <section className="mx-auto mt-24 max-w-3xl px-5 lg:px-8">
        <SectionHeading title="Common questions" />
        <div className="mt-8">
          <Faq items={FAQS} />
        </div>
      </section>
      <div className="mt-24">
        <CtaBand />
      </div>
    </SiteLayout>
  );
}

const Hero = () => (
  <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pt-14 sm:pt-20 lg:grid-cols-[1.2fr_1fr] lg:px-8">
    <div className="text-center lg:text-left">
      <h1 className="text-balance text-4xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">
        Split expenses with friends, for free
      </h1>
      <p className="mx-auto mt-5 max-w-xl text-pretty text-lg leading-relaxed text-gray-400 lg:mx-0">
        Log shared costs for a trip or a shared apartment. SplitPro tracks who paid what and who
        owes whom, with no daily limit on expenses.
      </p>
      <div className="mt-8 flex flex-col items-center gap-3 sm:flex-row sm:justify-center lg:justify-start">
        <PrimaryLink href="/auth/signin" className="w-44 whitespace-nowrap">
          Get started
        </PrimaryLink>
        <SecondaryLink href={IOS_APP_STORE_URL} external className="w-44 gap-2 whitespace-nowrap">
          <AppleLogo className="h-4 w-4 -translate-y-px" />
          App Store
        </SecondaryLink>
        <SecondaryLink
          href={ANDROID_PLAY_STORE_URL}
          external
          className="w-44 gap-2 whitespace-nowrap"
        >
          <AndroidLogo className="h-4 w-4" />
          Google Play
        </SecondaryLink>
      </div>
      <p className="mt-6 text-sm text-gray-500">
        Free and open source. Available on iPhone, Android, and the web.
      </p>
    </div>
    <div className="mx-auto w-full max-w-[300px]">
      <div className="overflow-hidden rounded-[2rem] border border-white/10">
        <Image
          src="/hero.webp"
          alt="SplitPro balances screen showing what each friend owes"
          width={1125}
          height={2436}
          priority
          sizes="300px"
          className="h-auto w-full"
        />
      </div>
    </div>
  </section>
);

const FEATURES = [
  {
    icon: Divide,
    title: 'Split any way',
    description:
      'Equal, percentage, shares, exact amounts, or adjustments. Every split adds up to the cent.',
  },
  {
    icon: Users,
    title: 'Groups and friends',
    description: 'Create a group for a trip or shared home, or split directly with one friend.',
  },
  {
    icon: Repeat,
    title: 'Recurring expenses',
    description: 'Repeat rent and regular bills daily, weekly, monthly, month-end, or yearly.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Default split per group',
    description:
      'Set an equal, percentage, or shares split for a group so new expenses start prefilled.',
  },
  {
    icon: Coins,
    title: 'Settle up',
    description:
      'Record a payment in one group, or clear your full balance with a friend in one currency.',
  },
  {
    icon: Globe2,
    title: '119 currencies',
    description:
      'Record each expense in the currency you paid. Balances stay separate per currency.',
  },
  {
    icon: Bell,
    title: 'iPhone and Android apps',
    description: 'Get push notifications when someone adds, edits, or settles an expense.',
  },
  {
    icon: Import,
    title: 'Import from Splitwise',
    description: 'Bring over your friends, their balances, and your groups from a JSON backup.',
  },
  {
    icon: FileUp,
    title: 'Receipt photos',
    description: 'Attach a receipt image up to 5 MB to any expense.',
  },
] as const;

const Features = () => (
  <section className="mx-auto mt-24 max-w-6xl px-5 lg:px-8">
    <SectionHeading title="What SplitPro does" />
    <div className="mt-12 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
      {FEATURES.map((feature) => (
        <div key={feature.title}>
          <feature.icon className="h-5 w-5 text-primary" />
          <h3 className="mt-3 font-medium text-white">{feature.title}</h3>
          <p className="mt-1 text-pretty text-sm leading-relaxed text-gray-400">
            {feature.description}
          </p>
        </div>
      ))}
    </div>
  </section>
);

const Showcase = () => (
  <section className="mx-auto mt-24 max-w-6xl px-5 lg:px-8">
    <SectionHeading
      title="Phone and browser, always in sync"
      description="Log a bill from your phone or check monthly totals on your laptop. Same account everywhere."
    />
    <div className="mt-10 overflow-hidden rounded-xl border border-white/10">
      <Image
        src="/Desktop.webp"
        alt="SplitPro on a desktop browser"
        width={2910}
        height={1920}
        sizes="(min-width: 1152px) 1088px, 100vw"
        className="h-auto w-full"
      />
    </div>
  </section>
);

const AiAndApi = () => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = () => {
    if (!navigator.clipboard) {
      return;
    }
    navigator.clipboard
      .writeText(MCP_URL)
      .then(() => {
        setCopied(true);
        if (timerRef.current) {
          clearTimeout(timerRef.current);
        }
        timerRef.current = setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {
        // Ignore clipboard errors in restricted contexts.
      });
  };

  return (
    <section className="mx-auto mt-24 grid max-w-6xl items-center gap-10 px-5 lg:grid-cols-2 lg:px-8">
      <div>
        <SectionHeading
          align="left"
          title="Use SplitPro from an AI assistant or code"
          description="Connect SplitPro to Claude, Cursor, VS Code, Codex, Gemini CLI, or other MCP clients, or call the REST API with a key from Account > API & AI."
        />
        <p className="mt-4 text-pretty leading-relaxed text-gray-400">
          Read balances, groups, friends, and expenses. Add, edit, or delete expenses and record
          settle-ups. When you sign in, you choose read only or read and write access. Free, same as
          the app. SplitPro never moves money.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <SecondaryLink href={DOCS_CONNECT_PATH}>Connect an AI assistant</SecondaryLink>
          <a href={DOCS_PATH} className="text-sm font-medium text-primary hover:underline">
            API docs
          </a>
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border border-white/10 text-sm">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3 text-xs text-gray-400">
          <span className="font-medium text-gray-300">Example</span>
          <span className="font-mono text-gray-500">MCP</span>
        </div>
        <div className="space-y-4 p-5">
          <div>
            <p className="text-xs text-gray-500">You</p>
            <p className="mt-1.5 rounded-lg bg-white/5 px-3.5 py-2.5 text-gray-100">
              Add dinner, 84.60, split with Alex and Sam
            </p>
          </div>
          <div>
            <p className="text-xs text-gray-500">Assistant</p>
            <p className="mt-1.5 leading-relaxed text-gray-300">
              Added Dinner ($84.60), split equally between you, Alex, and Sam. Alex and Sam each owe
              you $28.20.
            </p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-5 py-3">
          <div className="min-w-0">
            <p className="text-xs text-gray-500">MCP server</p>
            <code className="mt-0.5 block truncate font-mono text-xs text-gray-200">{MCP_URL}</code>
          </div>
          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? 'Copied MCP server URL' : 'Copy MCP server URL'}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1.5 text-xs text-gray-300 transition-colors hover:bg-white/5 hover:text-white"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-primary" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </section>
  );
};

const QuickSplitPromo = () => (
  <section className="mx-auto mt-24 max-w-6xl px-5 lg:px-8">
    <div className="flex flex-col gap-6 rounded-xl border border-white/10 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8">
      <div className="max-w-xl">
        <h2 className="text-xl font-semibold text-white">Split a single trip without an account</h2>
        <p className="mt-2 text-gray-400">
          Add names and expenses, see the fewest payments to settle up, and share one link. Nobody
          needs to sign up.
        </p>
      </div>
      <SecondaryLink href={QUICK_SPLIT_PATH} className="shrink-0">
        Start a quick split
      </SecondaryLink>
    </div>
  </section>
);

const COMPARISON = [
  { label: 'Expenses you can add per day', splitpro: 'Unlimited', other: '4' },
  { label: 'Open source', splitpro: 'Yes', other: 'No' },
  { label: 'Run it on your own server', splitpro: 'Yes', other: 'No' },
] as const;

const Why = () => (
  <section className="mx-auto mt-24 grid max-w-6xl items-center gap-10 px-5 lg:grid-cols-2 lg:px-8">
    <div>
      <SectionHeading
        align="left"
        title="Open source and free to use"
        description="Add as many expenses as you need. SplitPro is MIT-licensed, so you can read the code or run your own copy."
      />
      <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <Link href="/blog/need-for-splitwise-alternative" className="text-primary hover:underline">
          Read why I built SplitPro
        </Link>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noreferrer"
          className="text-gray-400 hover:text-white"
        >
          View the source on GitHub
        </a>
      </div>
    </div>
    <div className="overflow-hidden rounded-xl border border-white/10 text-sm">
      <div className="grid grid-cols-[1.6fr_1fr_1fr] border-b border-white/10 px-5 py-3 text-gray-400">
        <span />
        <span className="font-medium text-white">SplitPro</span>
        <span>Splitwise free</span>
      </div>
      {COMPARISON.map((row) => (
        <div
          key={row.label}
          className="grid grid-cols-[1.6fr_1fr_1fr] items-center border-b border-white/5 px-5 py-3 last:border-0"
        >
          <span className="pr-4 text-gray-300">{row.label}</span>
          <span className="text-white">{row.splitpro}</span>
          <span className="text-gray-500">{row.other}</span>
        </div>
      ))}
      <p className="border-t border-white/10 px-5 py-3 text-xs text-gray-500">
        Splitwise&apos;s free daily limit is from Splitwise&apos;s help center as of December 2026.
      </p>
    </div>
  </section>
);
