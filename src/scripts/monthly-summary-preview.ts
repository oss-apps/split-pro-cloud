/**
 * Renders the monthly summary email for a few made-up people, without a database or mail server,
 * to review the design and the draft copy (src/server/monthlySummary/copy.ts).
 *
 *   pnpm monthly-summary:preview [--out <dir>] [--logo <url>]
 *
 * Writes <case>.html, <case>.txt and <case>.json (subject and headers) per case.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { renderMonthlySummaryEmail } from '~/server/monthlySummary/email';
import { type FriendBalanceInput, buildMonthlySummary } from '~/server/monthlySummary/summary';

const APP_URL = 'https://splitpro.app';
const MONTH = '2026-12';

const person = (friendId: number, friendName: string | null, currency: string, amount: number) =>
  ({
    friendId,
    friendName,
    friendDeleted: null === friendName,
    currency,
    amount,
  }) satisfies FriendBalanceInput;

export const PREVIEW_CASES = [
  {
    id: '1-owes-one-currency',
    recipient: { name: 'Sam' },
    summary: buildMonthlySummary({
      preferredCurrency: 'GBP',
      balances: [
        person(1, 'Priya Shah', 'GBP', -4_250),
        person(2, 'Tom Becker', 'GBP', -1_800),
        person(3, 'Jess', 'GBP', 600),
      ],
      activity: { expenses: 6, settlements: 0 },
    }),
  },
  {
    id: '2-owed-two-currencies',
    recipient: { name: 'Priya' },
    summary: buildMonthlySummary({
      preferredCurrency: 'USD',
      balances: [
        person(1, 'Alex Chen', 'USD', 12_000),
        person(1, 'Alex Chen', 'EUR', 4_000),
        person(2, 'Maya Lopez', 'USD', 6_240),
        person(3, 'Jordan', 'USD', -2_500),
        // A deleted account: counted in the totals, not listed.
        person(4, null, 'USD', 1_500),
        person(5, 'Sam Okafor', 'EUR', 5_500),
        person(6, 'Lena', 'USD', 900),
        person(7, 'Omar', 'EUR', -1_000),
        person(8, 'Kai', 'USD', 450),
      ],
      activity: { expenses: 9, settlements: 2 },
    }),
  },
  {
    id: '3-new-user-owes',
    recipient: { name: 'Nina' },
    summary: buildMonthlySummary({
      preferredCurrency: 'EUR',
      balances: [person(1, 'Lucas Martin', 'EUR', -3_650)],
      activity: { expenses: 2, settlements: 0 },
    }),
  },
];

const parseArgs = (argv: string[]) => {
  const options = {
    out: resolve('monthly-summary-preview'),
    logo: `${APP_URL}/images/email/logo.png`,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const value = argv[i + 1];
    if ('--out' === argv[i] && value) {
      options.out = resolve(value);
    } else if ('--logo' === argv[i] && value) {
      options.logo = value;
    } else {
      throw new Error(`Unknown or invalid argument: ${argv[i]}`);
    }
  }
  return options;
};

const main = () => {
  const { out, logo } = parseArgs(process.argv.slice(2));
  mkdirSync(out, { recursive: true });
  PREVIEW_CASES.forEach(({ id, recipient, summary }) => {
    const email = renderMonthlySummaryEmail({
      summary,
      month: MONTH,
      recipient,
      links: {
        open: `${APP_URL}/balances`,
        unsubscribePage: `${APP_URL}/unsubscribe?u=1&t=preview`,
        unsubscribeOneClick: `${APP_URL}/api/email/unsubscribe?u=1&t=preview`,
        logo,
      },
    });
    writeFileSync(join(out, `${id}.html`), email.html);
    writeFileSync(join(out, `${id}.txt`), `Subject: ${email.subject}\n\n${email.text}\n`);
    writeFileSync(
      join(out, `${id}.json`),
      `${JSON.stringify({ subject: email.subject, headers: email.headers }, null, 2)}\n`,
    );
    console.info(`${id}: ${email.subject}`);
  });
  console.info(`Wrote ${PREVIEW_CASES.length} previews to ${out}`);
};

main();
