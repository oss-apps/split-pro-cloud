// What the flows must have saved on the server, checked after they pass: the UI can look right
// while the wrong numbers were stored. Amounts are in cents; a participant's amount is what they
// paid minus their share.
import path from 'node:path';

import { FLOWS, SMOKE } from './config.mjs';
import { run } from './util.mjs';

const ME = SMOKE.email;
const FRIEND = SMOKE.friendEmail;

/** name -> { flow that saves it, amount, splitType, deleted?, payer?, shares: { email: amount } } */
export const EXPECTED_EXPENSES = {
  'Smoke equal': { flow: '04-split-types', amount: 3000, splitType: 'EQUAL', shares: { [ME]: 1500, [FRIEND]: -1500 } },
  'Smoke exact': { flow: '04-split-types', amount: 5000, splitType: 'EXACT', shares: { [ME]: 4000, [FRIEND]: -4000 } },
  'Smoke percent': {
    flow: '04-split-types',
    amount: 8000,
    splitType: 'PERCENTAGE',
    shares: { [ME]: 6000, [FRIEND]: -6000 },
  },
  'Smoke shares': { flow: '04-split-types', amount: 4200, splitType: 'SHARE', shares: { [ME]: 2800, [FRIEND]: -2800 } },
  'Smoke adjust': {
    flow: '04-split-types',
    amount: 4000,
    splitType: 'ADJUSTMENT',
    shares: { [ME]: 2500, [FRIEND]: -2500 },
  },
  // Paid 60.00 by me and 30.00 by the friend, split equally; renamed by flow 06.
  'Smoke two payers edited': {
    flow: '05-multiple-payers',
    amount: 9000,
    splitType: 'EQUAL',
    shares: { [ME]: 1500, [FRIEND]: -1500 },
    paid: { [ME]: 6000, [FRIEND]: 3000 },
  },
  'Smoke to delete': {
    flow: '06-edit-delete',
    amount: 1200,
    splitType: 'EQUAL',
    deleted: true,
    shares: { [ME]: 600, [FRIEND]: -600 },
  },
  // Flow 07: the friend pays back everything above.
  'Settle up': {
    flow: '07-friend-settle-up',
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

/**
 * What the server must have after `flows` (one part of them: PARTS in config.mjs), and `owed`: what
 * the friend owes me for them, in cents, which flow 07 checks and settles in full.
 */
export const expectedAfter = (flows = FLOWS) => {
  const expenses = Object.fromEntries(
    Object.entries(EXPECTED_EXPENSES).filter(([, e]) => flows.includes(e.flow)),
  );
  const { 'Settle up': settleUp, ...others } = expenses;
  const owed = Object.values(others)
    .filter((e) => !e.deleted)
    .reduce((sum, e) => sum + e.shares[ME], 0);
  if (settleUp) {
    expenses['Settle up'] = {
      ...settleUp,
      amount: owed,
      shares: { [FRIEND]: owed, [ME]: -owed },
    };
  }
  const { 'Smoke Party': party, ...groups } = EXPECTED_GROUPS;
  if (flows.includes('03-groups')) groups['Smoke Party'] = party;
  if (!flows.includes('11-invite-link')) groups[SMOKE.inviteGroupName] = [FRIEND];
  return { owed, expenses, groups };
};

/** Every [email, cents] pair in a fixed order, so comparing two shows anyone missing or extra. */
const listed = (pairs) => JSON.stringify([...pairs].sort(([a], [b]) => (a < b ? -1 : 1)));

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Compares the server's state (seed.mjs check) with the expectations. Returns problems. */
export const compareState = (state, flows = FLOWS) => {
  const after = expectedAfter(flows);
  const problems = [];
  const expenses = state.expenses ?? [];
  Object.entries(after.expenses).forEach(([name, want]) => {
    const found = expenses.filter((e) => name === e.name);
    if (1 !== found.length) {
      problems.push(`expected one expense "${name}", found ${found.length}`);
      return;
    }
    const [e] = found;
    const shares = e.expenseParticipants.map((p) => [p.user.email, p.amount]);
    const paid = e.expenseParticipants
      .filter((p) => null !== p.paid)
      .map((p) => [p.user.email, p.paid]);
    const checks = [
      ['amount', e.amount, want.amount],
      ['split type', e.splitType, want.splitType],
      ['deleted', !!e.deletedAt, !!want.deleted],
      ['paid by', e.paidByUser?.email, want.payer ?? (want.paid ? e.paidByUser?.email : ME)],
      ['shares', listed(shares), listed(Object.entries(want.shares))],
      ['payers', listed(paid), listed(Object.entries(want.paid ?? {}))],
    ];
    checks
      .filter(([, got, expected]) => got !== expected)
      .forEach(([what, got, expected]) =>
        problems.push(`"${name}": ${what} is ${got}, expected ${expected}`),
      );
  });
  const extra = expenses.filter((e) => !(e.name in after.expenses)).map((e) => e.name);
  if (extra.length) {
    problems.push(`unexpected expenses: ${extra.join(', ')}`);
  }
  Object.entries(after.groups).forEach(([name, members]) => {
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
  return problems;
};

export const verifyServerState = (repoRoot, databaseUrl, flows) => {
  const out = run(
    process.execPath,
    [path.join(repoRoot, 'mobile/scripts/smoke/seed.mjs'), 'check'],
    {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      quiet: true,
    },
  );
  return compareState(JSON.parse(out), flows);
};
