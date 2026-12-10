import Link from 'next/link';
import { CtaBand, Faq, type FaqItem } from '~/components/Site/blocks';
import { DOCS_CONNECT_PATH, DOCS_PATH, MCP_URL } from '~/components/Site/constants';
import { Seo, faqJsonLd } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';

const FAQS: FaqItem[] = [
  {
    question: 'Is SplitPro free?',
    answer:
      'Yes. Accounts, groups, unlimited expenses, recurring bills, receipt photos, and Splitwise import are all free. SplitPro is open source under the MIT license, so you can also host your own copy.',
  },
  {
    question: 'Are there any limits?',
    answer:
      'There is no daily cap on expenses and no limit on groups or friends. Technical limits: a single expense or balance can be up to 21,474,836.47 in its currency, receipt images can be up to 5 MB, and a no-account quick split holds up to 20 people and 300 expenses.',
  },
  {
    question: 'Does SplitPro work offline?',
    answer:
      'No. The iPhone, Android, and web apps all require an internet connection to add, edit, or settle expenses. Changes are not queued locally. If you are offline, note the expense and add it with its original date once you reconnect.',
  },
  {
    question: 'Which currencies does SplitPro support?',
    answer:
      '119 currencies. Every expense stays in the currency you paid in, and each group can have a default currency. Balances are kept separately per currency, so a friend can owe you in euros and dollars at the same time. SplitPro does not convert between currencies. A quick split uses one currency.',
  },
  {
    question: 'Does SplitPro simplify debts in groups?',
    answer:
      'Not in groups yet. Inside a group you settle up per person, or you can clear your full balance with a friend across groups. Quick split (no account needed) does calculate the fewest payments to settle a group.',
  },
  {
    question: 'Can I export my data?',
    answer:
      "Yes. On a friend's page, Export downloads a CSV of every expense between you and that friend, including expenses in shared groups. On the Account page, Download splitpro data saves a JSON file with your friends, groups, and current balances. Group-level CSV export is not available yet.",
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
    question: 'How do I delete my account?',
    answer:
      'Open the Account page and choose Delete account. Your name, email, profile photo, sessions, and push tokens are removed. Shared expenses and balances stay under "Deleted user" so other people keep an accurate record.',
  },
];

export default function FaqPage() {
  return (
    <SiteLayout>
      <Seo
        title="SplitPro FAQ: limits, offline use, currencies, API, and export"
        description="Direct answers about SplitPro: cost, limits, offline support, currencies, debt simplification, API and AI assistants, and data export."
        path="/faq"
        jsonLd={faqJsonLd(FAQS)}
      />
      <section className="mx-auto max-w-3xl px-5 pt-10 sm:pt-14 lg:px-8">
        <h1 className="text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl">
          Frequently asked questions
        </h1>
        <p className="mt-3 text-pretty text-lg leading-relaxed text-gray-400">
          Limits, offline support, currencies, API and AI assistants, and exporting your data.
        </p>
        <div className="mt-10">
          <Faq items={FAQS} />
        </div>
        <p className="mt-8 text-sm text-gray-400">
          Switching from Splitwise: read{' '}
          <Link
            href="/blog/move-from-splitwise-to-splitpro"
            className="text-primary hover:underline"
          >
            how to move from Splitwise to SplitPro
          </Link>
          .
        </p>
      </section>
      <div className="mt-24">
        <CtaBand />
      </div>
    </SiteLayout>
  );
}
