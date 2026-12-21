// What the flows must have saved on the server, checked after they pass: the UI can look right
// while the wrong numbers were stored. Amounts are in cents; a participant's amount is what they
// paid minus their share.
import path from 'node:path';

import { SMOKE } from './config.mjs';
import { run } from './util.mjs';

const ME = SMOKE.email;
const FRIEND = SMOKE.friendEmail;

/** name -> { amount, splitType, deleted?, payer?, shares: { email: amount } } */
export const EXPECTED_EXPENSES = {
  'Smoke equal': { amount: 3000, splitType: 'EQUAL', shares: { [ME]: 1500, [FRIEND]: -1500 } },
  'Smoke exact': { amount: 5000, splitType: 'EXACT', shares: { [ME]: 4000, [FRIEND]: -4000 } },
  'Smoke percent': {
    amount: 8000,
    splitType: 'PERCENTAGE',
    shares: { [ME]: 6000, [FRIEND]: -6000 },
  },
  'Smoke shares': { amount: 4200, splitType: 'SHARE', shares: { [ME]: 2800, [FRIEND]: -2800 } },
  'Smoke adjust': {
    amount: 4000,
    splitType: 'ADJUSTMENT',
    shares: { [ME]: 2500, [FRIEND]: -2500 },
  },
  // Paid 60.00 by me and 30.00 by the friend, split equally; renamed by flow 06.
  'Smoke two payers edited': {
    amount: 9000,
    splitType: 'EQUAL',
    shares: { [ME]: 1500, [FRIEND]: -1500 },
    paid: { [ME]: 6000, [FRIEND]: 3000 },
  },
  'Smoke to delete': {
    amount: 1200,
    splitType: 'EQUAL',
    deleted: true,
    shares: { [ME]: 600, [FRIEND]: -600 },
  },
  // Flow 07: the friend pays back everything above.
  'Settle up': {
    amount: 18300,
    splitType: 'SETTLEMENT',
    payer: FRIEND,
    shares: { [FRIEND]: 18300, [ME]: -18300 },
  },
};

export const EXPECTED_GROUPS = {
  [SMOKE.groupName]: [ME, FRIEND],
  'Smoke Party': [ME, SMOKE.otherEmail],
  [SMOKE.inviteGroupName]: [FRIEND, ME],
};

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Compares the server's state (seed.mjs check) with the expectations. Returns problems. */
export const compareState = (state) => {
  const problems = [];
  const expenses = state.expenses ?? [];
  Object.entries(EXPECTED_EXPENSES).forEach(([name, want]) => {
    const found = expenses.filter((e) => name === e.name);
    if (1 !== found.length) {
      problems.push(`expected one expense "${name}", found ${found.length}`);
      return;
    }
    const [e] = found;
    const shares = Object.fromEntries(e.expenseParticipants.map((p) => [p.user.email, p.amount]));
    const paid = Object.fromEntries(
      e.expenseParticipants.filter((p) => null !== p.paid).map((p) => [p.user.email, p.paid]),
    );
    const checks = [
      ['amount', e.amount, want.amount],
      ['split type', e.splitType, want.splitType],
      ['deleted', !!e.deletedAt, !!want.deleted],
      ['paid by', e.paidByUser?.email, want.payer ?? (want.paid ? e.paidByUser?.email : ME)],
      [
        'shares',
        JSON.stringify(shares, Object.keys(want.shares).sort()),
        JSON.stringify(want.shares, Object.keys(want.shares).sort()),
      ],
      [
        'payers',
        JSON.stringify(paid, Object.keys(want.paid ?? {}).sort()),
        JSON.stringify(want.paid ?? {}, Object.keys(want.paid ?? {}).sort()),
      ],
    ];
    checks
      .filter(([, got, expected]) => got !== expected)
      .forEach(([what, got, expected]) =>
        problems.push(`"${name}": ${what} is ${got}, expected ${expected}`),
      );
  });
  const extra = expenses.filter((e) => !(e.name in EXPECTED_EXPENSES)).map((e) => e.name);
  if (extra.length) {
    problems.push(`unexpected expenses: ${extra.join(', ')}`);
  }
  Object.entries(EXPECTED_GROUPS).forEach(([name, members]) => {
    const group = (state.groups ?? []).find((g) => name === g.name);
    const got = group?.groupUsers.map((u) => u.user.email) ?? [];
    if (!group || !sameSet(got, members)) {
      problems.push(
        `group "${name}" has ${got.join(', ') || 'no one'}, expected ${members.join(', ')}`,
      );
    }
  });
  // Flow 10 changes the default currency and sets it back.
  if ('USD' !== state.me?.currency) {
    problems.push(`the default currency is ${state.me?.currency}, expected USD`);
  }
  // Flow 10 turns the monthly summary email off.
  const monthlyEmail = state.me?.notificationPreferences?.find(
    (row) => 'MONTHLY_SUMMARY' === row.kind && 'EMAIL' === row.channel,
  );
  if (false !== monthlyEmail?.enabled) {
    problems.push('the monthly summary email is still on, expected off');
  }
  return problems;
};

export const verifyServerState = (repoRoot, databaseUrl) => {
  const out = run(
    process.execPath,
    [path.join(repoRoot, 'mobile/scripts/smoke/seed.mjs'), 'check'],
    {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      quiet: true,
    },
  );
  return compareState(JSON.parse(out));
};
