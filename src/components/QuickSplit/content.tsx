import Link from 'next/link';

export const QUICK_SPLIT_DESCRIPTION =
  'Split shared costs for a trip or group event without signing up. Log who paid for what, see the fewest payments to settle up, and share one link.';

export const QUICK_SPLIT_FAQS = [
  {
    question: 'Do my friends need to sign up?',
    answer: 'No. Share the link in your group chat and anyone can view balances and add expenses.',
  },
  {
    question: 'Does the link change when I add expenses?',
    answer:
      'No. Your split is saved on SplitPro, and everyone with the link sees new expenses within a few seconds.',
  },
  {
    question: 'Who can see my split?',
    answer:
      'Anyone with the link can view and edit it, so share it only with your group. Links use long random IDs and are excluded from search engines.',
  },
  {
    question: 'How does it keep the number of payments low?',
    answer:
      'It totals what each person paid minus their share, then matches whoever owes the most with whoever is owed the most until everyone is settled. A group of n people never needs more than n - 1 payments.',
  },
  {
    question: 'How are odd cents handled?',
    answer:
      'All math uses whole minor units (like cents). When a bill does not divide evenly, the leftover cents go to the first people in the split so shares add up to the exact total.',
  },
  {
    question: 'What are the limits?',
    answer: 'A quick split supports up to 20 people, up to 300 expenses, and one currency.',
  },
] as const;

export const QuickSplitGuide = () => (
  <>
    <h2>How to split costs without an account</h2>
    <ol>
      <li>
        <strong>Start a split</strong> with everyone&apos;s name and pick a currency.
      </li>
      <li>
        <strong>Share the link</strong> with your group so anyone can add their own expenses.
      </li>
      <li>
        <strong>Log each expense</strong> with the payer and amount. Expenses split equally by
        default, or you can untick people and enter exact amounts.
      </li>
      <li>
        <strong>Settle up</strong> using the suggested transfers, and tap Mark paid as each payment
        goes through.
      </li>
    </ol>
    <h2>Why there are fewer payments than expenses</h2>
    <p>
      If Priya paid for groceries and Sam paid for dinner, paying each receipt back separately
      creates a pile of small transfers. Quick split nets everyone&apos;s balances first, so someone
      who paid a little and owes a little may not need to send anything.
    </p>
    <p>
      Read the full breakdown in{' '}
      <Link href="/blog/simplify-debts-explained">how simplify debts works</Link>.
    </p>
    <p>
      For ongoing costs with roommates or regular friends, a{' '}
      <Link href="/auth/signin">free SplitPro account</Link> keeps a running balance across groups,
      with recurring bills, receipt photos, and push notifications.
    </p>
  </>
);
