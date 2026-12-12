import { type FaqItem } from './blocks';
import { DOCS_CONNECT_PATH, DOCS_PATH, MCP_URL } from './constants';

/** The site's FAQ: all of it on /faq, a selection on the homepage. */
export const FAQS = {
  free: {
    question: 'Is SplitPro free?',
    answer:
      'Yes. Accounts, groups, unlimited expenses, recurring bills, receipt photos, and Splitwise import are all free. SplitPro is open source under the MIT license, so you can also host your own copy.',
  },
  limits: {
    question: 'Are there any limits?',
    answer:
      'There is no daily cap on expenses and no limit on groups or friends. Technical limits: a single expense or balance can be up to 21,474,836.47 in its currency, receipt images can be up to 5 MB, and a no-account quick split holds up to 20 people and 300 expenses.',
  },
  offline: {
    question: 'Does SplitPro work offline?',
    answer:
      'No. The iPhone, Android, and web apps all require an internet connection to add, edit, or settle expenses. Changes are not queued locally. If you are offline, note the expense and add it with its original date once you reconnect.',
  },
  currencies: {
    question: 'Which currencies does SplitPro support?',
    answer:
      '119 currencies. Every expense stays in the currency you paid in, and each group can have a default currency. Balances are kept separately per currency, so a friend can owe you in euros and dollars at the same time. SplitPro does not convert between currencies. A quick split uses one currency.',
  },
  simplify: {
    question: 'Does SplitPro simplify debts in groups?',
    answer:
      'Not in groups yet. Inside a group you settle up per person, or you can clear your full balance with a friend across groups. Quick split (no account needed) does calculate the fewest payments to settle a group.',
  },
  friends: {
    question: 'Do my friends need an account?',
    answer:
      'Not before you start. Add a friend by email and log expenses right away. When they sign in with that email, their balances are waiting for them.',
  },
  export: {
    question: 'Can I export my data?',
    answer:
      "Yes. On a friend's page, Export downloads a CSV of every expense between you and that friend, including expenses in shared groups. On the Account page, Download splitpro data saves a JSON file with your friends, groups, and current balances. Group-level CSV export is not available yet.",
  },
  api: {
    question: 'Does SplitPro have an API?',
    answer:
      'Yes. SplitPro has a free REST API and an MCP server. Create a read-only or read and write API key in Account > API & AI on the web. You can read balances, groups, friends, and expenses, add, edit, or delete expenses, and record settle-ups. SplitPro never moves money. See the API docs at splitpro.app/docs.',
    content: (
      <>
        Yes. SplitPro has a free REST API and an MCP server. Create a read-only or read and write
        API key in Account &gt; API &amp; AI on the web. You can read balances, groups, friends, and
        expenses, add, edit, or delete expenses, and record settle-ups. SplitPro never moves money.
        See the{' '}
        <a href={DOCS_PATH} className="text-tone underline underline-offset-4">
          API docs
        </a>
        .
      </>
    ),
  },
  assistants: {
    question: 'Can I use SplitPro with Claude or ChatGPT?',
    answer:
      "Yes. Add SplitPro's MCP server at https://mcp.splitpro.app. It works with Claude (Claude.ai, desktop, and Claude Code), Cursor, VS Code, Codex, Gemini CLI, and other MCP clients, and in ChatGPT where custom MCP connectors are available. It asks you to sign in and choose read only or read and write access. Free, same as the app. See Connect an AI assistant at splitpro.app/docs/connect.",
    content: (
      <>
        Yes. Add SplitPro&apos;s MCP server at{' '}
        <code className="font-receipt text-ink">{MCP_URL}</code>. It works with Claude (Claude.ai,
        desktop, and Claude Code), Cursor, VS Code, Codex, Gemini CLI, and other MCP clients, and in
        ChatGPT where custom MCP connectors are available. It asks you to sign in and choose read
        only or read and write access. Free, same as the app. See{' '}
        <a href={DOCS_CONNECT_PATH} className="text-tone underline underline-offset-4">
          Connect an AI assistant
        </a>
        .
      </>
    ),
  },
  splitwise: {
    question: 'Can I move my data from Splitwise?',
    answer:
      'Yes. Upload a Splitwise JSON backup to import your friends with their current balances, along with your groups and members. Individual past expenses are not imported. See the blog for step-by-step instructions.',
  },
  recurring: {
    question: 'Can SplitPro repeat expenses like rent automatically?',
    answer:
      'Yes. Set an expense to repeat daily, weekly, monthly, on the last day of the month, or yearly. Each repeat posts like a normal expense and sends the same notification. Anyone in the expense can pause or stop it (in a group, as long as they are still a member).',
  },
  deleteAccount: {
    question: 'How do I delete my account?',
    answer:
      'Open the Account page and choose Delete account. Your name, email, profile photo, sessions, and push tokens are removed. Shared expenses and balances stay under "Deleted user" so other people keep an accurate record.',
  },
  openSource: {
    question: 'Is SplitPro open source?',
    answer:
      'Yes, under the MIT license. You can read the code on GitHub or host your own copy on your own server.',
  },
} satisfies Record<string, FaqItem>;

export const ALL_FAQS: FaqItem[] = Object.values(FAQS);

const HOME_FREE_FAQ: FaqItem = {
  question: FAQS.free.question,
  answer:
    'Yes. Accounts, groups, unlimited expenses, repeating bills and receipt photos are all free, with no daily expense limit. SplitPro is open source under the MIT license, so you can also host your own copy.',
};

const HOME_LIMITS_FAQ: FaqItem = {
  question: FAQS.limits.question,
  answer:
    'There is no daily expense limit and no cap on groups or friends. Add as many expenses as you like.',
};

export const HOME_FAQS: FaqItem[] = [
  HOME_FREE_FAQ,
  HOME_LIMITS_FAQ,
  FAQS.friends,
  FAQS.currencies,
  FAQS.recurring,
  FAQS.simplify,
  FAQS.offline,
  FAQS.export,
];
