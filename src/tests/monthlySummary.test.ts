import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatMoney, renderMonthlySummaryEmail } from '~/server/monthlySummary/email';
import {
  monthRange,
  monthsBefore,
  previousMonthKey,
  toMonthKey,
} from '~/server/monthlySummary/month';
import {
  type FriendBalanceInput,
  type GroupBalanceInput,
  buildMonthlySummary,
  isEmptySummary,
} from '~/server/monthlySummary/summary';
import {
  signUnsubscribeToken,
  unsubscribeUrls,
  verifyUnsubscribeToken,
} from '~/server/monthlySummary/unsubscribe';

const friend = (
  friendId: number,
  currency: string,
  amount: number,
  extra: Partial<FriendBalanceInput> = {},
): FriendBalanceInput => ({
  friendId,
  friendName: `Friend ${friendId}`,
  friendDeleted: false,
  currency,
  amount,
  ...extra,
});

const group = (
  groupId: number,
  currency: string,
  amount: number,
  groupName: string | null = `Group ${groupId}`,
): GroupBalanceInput => ({ groupId, groupName, currency, amount });

const NO_ACTIVITY = { expenses: 0, settlements: 0 };

void describe('buildMonthlySummary', () => {
  void describe('totals', () => {
    void it('nets each currency on its own and never adds currencies together', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [
          friend(1, 'USD', 12_000),
          friend(2, 'USD', -2_000),
          friend(1, 'EUR', 4_000),
          friend(3, 'INR', -150_000),
        ],
        groupBalances: [],
        activity: NO_ACTIVITY,
      });

      assert.deepEqual(summary.totals, [
        { currency: 'USD', amount: 10_000 },
        { currency: 'EUR', amount: 4_000 },
        { currency: 'INR', amount: -150_000 },
      ]);
      assert.equal(summary.totals.filter((money) => 'USD' === money.currency).length, 1);
    });

    void it('lists the preferred currency first, then the most used, then by code', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'GBP',
        balances: [
          friend(1, 'EUR', 100),
          friend(2, 'EUR', 100),
          friend(3, 'CHF', 100),
          friend(4, 'AUD', 100),
          friend(5, 'GBP', 100),
        ],
        groupBalances: [],
        activity: NO_ACTIVITY,
      });
      assert.deepEqual(
        summary.totals.map((money) => money.currency),
        ['GBP', 'EUR', 'AUD', 'CHF'],
      );
    });

    void it('drops a currency that nets to zero but keeps the people behind it', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [friend(1, 'USD', 500), friend(2, 'USD', -500)],
        groupBalances: [],
        activity: NO_ACTIVITY,
      });
      assert.deepEqual(summary.totals, []);
      assert.equal(summary.hasBalances, true);
      assert.equal(summary.people.length, 2);
      assert.equal(isEmptySummary(summary), false);
    });

    void it('takes totals from friend balances only, so group balances are not counted twice', () => {
      // Friend 1 owes 30 overall: 20 of it in group 7, 10 outside any group.
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [friend(1, 'USD', 3_000)],
        groupBalances: [group(7, 'USD', 2_000)],
        activity: NO_ACTIVITY,
      });
      assert.deepEqual(summary.totals, [{ currency: 'USD', amount: 3_000 }]);
      assert.deepEqual(summary.groups[0]?.amounts, [{ currency: 'USD', amount: 2_000 }]);
    });
  });

  void describe('people and groups', () => {
    void it('puts each friend on one line with one amount per currency', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'EUR',
        balances: [friend(1, 'USD', -700), friend(1, 'EUR', 2_500)],
        groupBalances: [],
        activity: NO_ACTIVITY,
      });
      assert.equal(summary.people.length, 1);
      assert.deepEqual(summary.people[0]?.amounts, [
        { currency: 'EUR', amount: 2_500 },
        { currency: 'USD', amount: -700 },
      ]);
    });

    void it('sums a group over everyone in it, per currency, and leaves out settled groups', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [friend(1, 'USD', 1_000), friend(2, 'USD', -400), friend(2, 'EUR', 300)],
        groupBalances: [
          group(7, 'USD', 1_000),
          group(7, 'USD', -400),
          group(7, 'EUR', 300),
          group(8, 'USD', 200),
          group(8, 'USD', -200),
        ],
        activity: NO_ACTIVITY,
      });
      assert.deepEqual(summary.groups, [
        {
          name: 'Group 7',
          kind: 'group',
          amounts: [
            { currency: 'USD', amount: 600 },
            { currency: 'EUR', amount: 300 },
          ],
        },
      ]);
    });

    void it('shows biggest first within a currency and caps the list with a count of the rest', () => {
      const balances = [1, 2, 3, 4, 5, 6, 7].map((id) =>
        friend(id, 'USD', (id % 2 ? 1 : -1) * id * 100),
      );
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [...balances, friend(8, 'EUR', 999_999)],
        groupBalances: [],
        activity: NO_ACTIVITY,
      });
      assert.deepEqual(
        summary.people.map((line) => line.name),
        ['Friend 7', 'Friend 6', 'Friend 5', 'Friend 4', 'Friend 3'],
      );
      assert.equal(summary.morePeople, 3);
    });

    void it('keeps a deleted friend in the totals without their name', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [
          friend(1, 'USD', 5_000, { friendName: null, friendDeleted: true }),
          friend(2, 'USD', 1_000),
        ],
        groupBalances: [],
        activity: NO_ACTIVITY,
      });
      assert.deepEqual(summary.totals, [{ currency: 'USD', amount: 6_000 }]);
      assert.deepEqual(summary.people[0], {
        name: null,
        kind: 'deleted-person',
        amounts: [{ currency: 'USD', amount: 5_000 }],
      });
    });

    void it('hides the name of a group the reader left', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [friend(1, 'USD', 1_000)],
        groupBalances: [group(9, 'USD', 1_000, null)],
        activity: NO_ACTIVITY,
      });
      assert.equal(summary.groups[0]?.kind, 'left-group');
      assert.equal(summary.groups[0]?.name, null);
    });
  });

  void describe('isEmptySummary', () => {
    void it('is empty when every balance is zero and nothing happened', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [friend(1, 'USD', 0), friend(2, 'EUR', 0)],
        groupBalances: [group(7, 'USD', 0)],
        activity: NO_ACTIVITY,
      });
      assert.equal(isEmptySummary(summary), true);
      assert.deepEqual(summary.people, []);
      assert.deepEqual(summary.groups, []);
    });

    void it('is not empty when settled up but something happened in the month', () => {
      const summary = buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: [],
        groupBalances: [],
        activity: { expenses: 0, settlements: 1 },
      });
      assert.equal(isEmptySummary(summary), false);
    });
  });
});

void describe('renderMonthlySummaryEmail', () => {
  const links = {
    open: 'https://splitpro.app/balances',
    unsubscribePage: 'https://splitpro.app/unsubscribe?u=1&t=x',
    unsubscribeOneClick: 'https://splitpro.app/api/email/unsubscribe?u=1&t=x',
    logo: 'https://splitpro.app/images/email/logo.png',
  };
  const render = (
    balances: FriendBalanceInput[],
    recipient: { name: string | null; invited: boolean; addedBy?: string | null } = {
      name: 'Priya',
      invited: false,
    },
    activity = NO_ACTIVITY,
  ) =>
    renderMonthlySummaryEmail({
      summary: buildMonthlySummary({
        preferredCurrency: 'USD',
        balances,
        groupBalances: [],
        activity,
      }),
      month: '2026-12',
      recipient,
      links,
    });

  void it('formats money like the app, unsigned, in cents', () => {
    assert.equal(formatMoney({ currency: 'usd', amount: -123_456 }), 'USD 1,234.56');
    assert.equal(formatMoney({ currency: 'JPY', amount: 5 }), 'JPY 0.05');
  });

  void it('says the one total in the subject, or stays general for several currencies', () => {
    assert.equal(
      render([friend(1, 'USD', 18_240)]).subject,
      "December on SplitPro: you're owed USD 182.40",
    );
    assert.equal(
      render([friend(1, 'EUR', -500)]).subject,
      'December on SplitPro: you owe EUR 5.00',
    );
    assert.equal(
      render([friend(1, 'EUR', -500), friend(2, 'USD', 500)]).subject,
      "December on SplitPro: here's where you stand",
    );
    assert.equal(
      render([], undefined, { expenses: 2, settlements: 1 }).subject,
      "December on SplitPro: you're all settled up",
    );
  });

  void it('colours money owed to you green and money you owe red', () => {
    const { html } = render([friend(1, 'USD', 1_000), friend(2, 'EUR', -1_000)]);
    assert.match(html, /color:#226746;[^>]*>USD 10\.00</);
    assert.match(html, /color:#b03411;[^>]*>EUR 10\.00</);
  });

  void it('adds the one-click unsubscribe headers and links', () => {
    const email = render([friend(1, 'USD', 1_000)]);
    assert.deepEqual(email.headers, {
      'List-Unsubscribe': `<${links.unsubscribeOneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    assert.ok(email.html.includes(links.unsubscribePage.replace(/&/g, '&amp;')));
    assert.ok(email.text.includes(`Unsubscribe: ${links.unsubscribePage}`));
    assert.ok(email.text.includes(`Open SplitPro: ${links.open}`));
  });

  void it('escapes names', () => {
    const { html, text } = render([
      friend(1, 'USD', 1_000, { friendName: '<img src=x onerror=alert(1)>' }),
    ]);
    assert.ok(!html.includes('<img src=x'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(text.includes('<img src=x onerror=alert(1)>'));
  });

  void it('introduces SplitPro to someone a friend added', () => {
    const { html, text } = render([friend(1, 'USD', -1_000)], {
      name: null,
      invited: true,
      addedBy: 'Alex',
    });
    assert.ok(text.startsWith('Hi,\n\nAlex added you to SplitPro'));
    assert.ok(html.includes('because Alex added this email address to SplitPro'));
  });

  void it('mentions the month only when something happened', () => {
    assert.ok(!render([friend(1, 'USD', 100)]).text.includes('In December:'));
    assert.ok(
      render([friend(1, 'USD', 100)], undefined, { expenses: 3, settlements: 1 }).text.includes(
        'In December: 3 expenses added, 1 payment settled.',
      ),
    );
  });
});

void describe('unsubscribe links', () => {
  const secret = 'test-secret';

  void it('accepts the link it signed, for that user only', () => {
    const token = signUnsubscribeToken(42, secret);
    assert.equal(verifyUnsubscribeToken('42', token, secret), 42);
    assert.equal(verifyUnsubscribeToken('43', token, secret), null);
    assert.equal(verifyUnsubscribeToken('42', token, 'other-secret'), null);
    assert.equal(verifyUnsubscribeToken('42', token, undefined), null);
    assert.equal(verifyUnsubscribeToken('42', `${token.slice(0, -1)}A`, secret), null);
    assert.equal(verifyUnsubscribeToken('042', token, secret), null);
    assert.equal(verifyUnsubscribeToken(['42'], token, secret), null);
  });

  void it('builds the page and one-click URLs', () => {
    const urls = unsubscribeUrls('https://splitpro.app/', 7, secret);
    assert.equal(
      urls.page,
      `https://splitpro.app/unsubscribe?u=7&t=${signUnsubscribeToken(7, secret)}`,
    );
    assert.ok(urls.oneClick.startsWith('https://splitpro.app/api/email/unsubscribe?u=7&t='));
  });
});

void describe('months', () => {
  void it('summarises the month before, across a year end', () => {
    assert.equal(previousMonthKey(new Date('2027-01-02T10:00:00Z')), '2026-12');
    assert.equal(toMonthKey(new Date('2026-12-31T23:59:59Z')), '2026-12');
    assert.deepEqual(monthRange('2026-12'), {
      start: new Date('2026-12-01T00:00:00Z'),
      end: new Date('2027-01-01T00:00:00Z'),
    });
  });

  void it('counts back whole months, clamping the day', () => {
    assert.equal(
      monthsBefore(new Date('2026-08-31T10:00:00Z'), 6).toISOString(),
      '2026-02-28T10:00:00.000Z',
    );
  });
});
