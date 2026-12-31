import { type GetServerSideProps } from 'next';
import {
  ANDROID_PLAY_STORE_URL,
  API_REFERENCE_PATH,
  DOCS_CONNECT_PATH,
  DOCS_PATH,
  GITHUB_URL,
  IOS_APP_STORE_URL,
  MCP_URL,
  QUICK_SPLIT_PATH,
  SITE_URL,
} from '~/components/Site/constants';
import { getAllPosts } from '~/lib/blog';

// Follows https://llmstxt.org. Keep the facts in step with the landing page and blog.
const buildLlmsTxt = () =>
  [
    '# SplitPro',
    '',
    '> SplitPro is a free, open source app for splitting expenses with friends, roommates and travel groups. It shows who owes whom, has no daily limit on how many expenses you can add, and is available on iPhone, Android and in any browser.',
    '',
    `SplitPro is hosted at ${SITE_URL}. The code is MIT licensed and published on GitHub (${GITHUB_URL}), so anyone can read it or run their own copy on their own server.`,
    '',
    'What SplitPro does today:',
    '',
    '- Signing up, adding expenses, creating groups and settling up are free, with no daily limit on expenses.',
    '- Groups for trips or homes, and one-to-one balances with friends.',
    '- Split equally, by percentage, by shares, by exact amounts or with adjustments.',
    '- A default split per group (equal, percentage or shares) that new expenses start from.',
    '- Recurring expenses that repeat every day, week, month or year, or on the last day of every month. Anyone in the expense can pause or stop it.',
    '- More than 100 currencies. Each expense has its own currency and balances are kept per currency.',
    '- Several people can pay for one expense. Enter what each of them paid.',
    '- Settle up inside a group, or with a friend in one currency.',
    '- Receipt photos on any expense.',
    '- On the web: notes on an expense, and your own photos for groups and your profile.',
    `- Native apps for iPhone (${IOS_APP_STORE_URL}) and Android (${ANDROID_PLAY_STORE_URL}). The web app works in any browser, so friends do not need to download anything. SplitPro sends a notification when someone adds an expense.`,
    '- Friends are added by email and see their balances when they sign in with that email.',
    '- Built-in Splitwise import: brings over friends with their current balances, and groups with their members, from a Splitwise JSON backup. It does not import past expenses.',
    `- Moving past Splitwise expenses: connect Claude to SplitPro and give it your Splitwise exports (${SITE_URL}/blog/import-splitwise-history-with-claude). This is separate from the built-in import.`,
    `- A free REST API (${SITE_URL}${DOCS_PATH}) and an MCP server (${MCP_URL}) with OAuth sign-in for Claude, ChatGPT and other AI assistants. You choose read only or read and write access. ChatGPT only supports custom MCP servers on some plans.`,
    `- Quick split (${SITE_URL}${QUICK_SPLIT_PATH}): split one trip or dinner without an account. Add names and expenses, see who owes whom in as few payments as possible, and share one link.`,
    '',
    'What SplitPro does not do: simplify debts inside groups (only quick split does this for now), work offline, or convert between currencies.',
    '',
    "Compared with Splitwise: Splitwise's help center says free users can add up to 4 expenses each day (https://kb.splitwise.com/pro/what-is-splitwise-pro, as of January 2027). SplitPro has no such limit and is open source. Splitwise is a mature, popular product, and other options such as Spliit, Kittysplit, Tricount and Settle Up may suit some groups better.",
    '',
    '## Pages',
    '',
    `- [Home](${SITE_URL}/): What SplitPro does, with answers to common questions`,
    `- [Quick split](${SITE_URL}${QUICK_SPLIT_PATH}): Split costs for one trip without signing up`,
    `- [API docs](${SITE_URL}${DOCS_PATH}): Use the REST API, starting with an API key`,
    `- [API reference](${SITE_URL}${API_REFERENCE_PATH}): Every REST endpoint`,
    `- [Connect an AI assistant](${SITE_URL}${DOCS_CONNECT_PATH}): Add SplitPro to Claude, ChatGPT and other MCP clients`,
    `- [Blog](${SITE_URL}/blog): Guides to sharing money fairly`,
    `- [Changelog](${SITE_URL}/changelog): New features, improvements and fixes`,
    '',
    '## Blog',
    '',
    ...getAllPosts().map(
      (post) => `- [${post.title}](${SITE_URL}/blog/${post.slug}): ${post.description}`,
    ),
    '',
    '## Optional',
    '',
    `- [Source code](${GITHUB_URL}): The open source SplitPro project on GitHub`,
    `- [Privacy policy](${SITE_URL}/privacy)`,
    `- [Terms of service](${SITE_URL}/terms)`,
    '',
  ].join('\n');

export const getServerSideProps: GetServerSideProps = async ({ res }) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.write(buildLlmsTxt());
  res.end();

  return { props: {} };
};

export default function LlmsTxt() {
  return null;
}
