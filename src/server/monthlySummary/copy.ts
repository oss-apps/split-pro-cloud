/**
 * Every word of the monthly summary email (subject, HTML and text) and its unsubscribe page lives
 * here and only here, so the wording can be changed in one place. English only for now: the email
 * goes out in English whatever the app language.
 *
 * Amounts arrive already formatted (e.g. "USD 182.40"), names already escaped where needed.
 */
export const MONTHLY_SUMMARY_COPY = {
  /** Shown in the subject: "<Month> on SplitPro: ...". */
  subject: {
    owed: (month: string, amount: string) => `${month} on SplitPro: you're owed ${amount}`,
    owe: (month: string, amount: string) => `${month} on SplitPro: you owe ${amount}`,
    mixed: (month: string) => `${month} on SplitPro: your balances`,
    settled: (month: string) => `${month} on SplitPro: you're all settled up`,
  },

  /** The hidden preview line inbox lists show after the subject. */
  preheader: (month: string) => `Your balances at the end of ${month}.`,

  greeting: (name: string | null) => (name ? `Hi ${name},` : 'Hi,'),
  intro: (month: string) => `Here's where you stand at the end of ${month}.`,

  youAreOwed: "You're owed",
  youOwe: 'You owe',
  /** Some balances aren't zero, but per currency they add up to zero. */
  allSquare: "Overall you're settled up.",
  /** No balances at all, but something happened in the month. */
  settledUp: "You're all settled up.",

  people: 'People',
  /** Placed before the amount on a person's line. */
  friendOwesYou: 'owes you',
  youOweFriend: 'you owe',
  andMore: (count: number) => `and ${count} more`,

  /** Only shown when something happened. */
  activity: (month: string, expenses: number, settlements: number) => {
    const parts = [
      expenses ? `${expenses} ${1 === expenses ? 'expense' : 'expenses'} added` : null,
      settlements ? `${settlements} ${1 === settlements ? 'payment' : 'payments'} settled` : null,
    ].filter(Boolean);
    return parts.length ? `In ${month}: ${parts.join(', ')}.` : null;
  },

  button: 'Open SplitPro',

  footer: {
    why: 'You get this once a month because you use SplitPro.',
    unsubscribe: 'Unsubscribe',
    settingsHint: 'You can also turn it off in Account settings.',
    signature: 'SplitPro',
  },

  /** The page the footer link opens (src/pages/unsubscribe.tsx). */
  page: {
    title: 'Monthly summary email',
    confirm: 'Stop getting this email?',
    button: 'Unsubscribe',
    done: "You're unsubscribed.",
    doneHint: 'You can turn it back on in Account settings.',
    invalid: "This link isn't valid. Turn the email off in Account settings.",
    failed: 'Something went wrong. Please try again.',
    openApp: 'Open SplitPro',
  },
} as const;
