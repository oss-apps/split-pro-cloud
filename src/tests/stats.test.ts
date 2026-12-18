import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type StatsRow, buildStatsView, statsRange } from '~/utils/stats';

const row = (day: string, category: string, amount: bigint, count = 1): StatsRow => ({
  day,
  category,
  amount,
  count,
});

void test('a month so far averages every elapsed day, zero-spend days included', () => {
  const range = statsRange('month', '2026-12-05', '2026-12-18');
  const view = buildStatsView({
    period: 'month',
    range,
    firstDay: '2025-01-01',
    rows: [row('2026-12-01', 'rent', 90_000n), row('2026-12-18', 'groceries', 1_000n)],
  });
  assert.equal(view.total, 91_000n);
  // 18 days, 1 to 18 December: 91,000 / 18 = 5,055.56
  assert.equal(view.average, 5_056n);
  assert.equal(view.buckets.length, 31);
  assert.equal(view.buckets[17]?.state, 'today');
  assert.equal(view.buckets[18]?.state, 'future');
});

void test('a year leaves the month still running out of the average', () => {
  const range = statsRange('year', '2026-12-18', '2026-12-18');
  const view = buildStatsView({
    period: 'year',
    range,
    firstDay: '2026-03-10',
    rows: [
      row('2026-03-10', 'diningOut', 3_000n),
      row('2026-11-30', 'diningOut', 6_000n),
      row('2026-12-02', 'taxi', 500_000n),
    ],
  });
  assert.equal(view.total, 509_000n);
  assert.equal(view.buckets[11]?.state, 'current');
  // March to November (nine months, six of them empty): 9,000 / 9.
  assert.equal(view.average, 1_000n);
  assert.deepEqual(view.averageMonths, { from: '2026-03', to: '2026-11' });
  assert.deepEqual(
    view.sections.map(({ section, amount }) => [section, amount]),
    [
      ['travel', 500_000n],
      ['food', 9_000n],
    ],
  );
});

void test('what changed compares the same elapsed part of the period before', () => {
  const range = statsRange('month', '2026-12-18', '2026-12-18');
  assert.deepEqual(range.compare, { start: '2026-11-01', end: '2026-11-19', partial: true });
  const view = buildStatsView({
    period: 'month',
    range,
    firstDay: '2026-01-01',
    rows: [
      row('2026-11-03', 'groceries', 4_000n),
      row('2026-11-18', 'electricity', 2_000n),
      // After 18 November: not part of the comparison.
      row('2026-11-25', 'rent', 100_000n),
      row('2026-12-02', 'groceries', 9_000n),
      row('2026-12-10', 'electricity', 1_000n),
    ],
  });
  assert.deepEqual(view.change, {
    current: 10_000n,
    previous: 6_000n,
    delta: 4_000n,
    partial: true,
    section: 'food',
  });

  // A past month is compared with the whole month before; the biggest drop drives a decrease.
  const past = buildStatsView({
    period: 'month',
    range: statsRange('month', '2026-11-30', '2026-12-18'),
    firstDay: '2026-01-01',
    rows: [
      row('2026-10-31', 'plane', 50_000n),
      row('2026-10-02', 'groceries', 1_000n),
      row('2026-11-05', 'groceries', 3_000n),
    ],
  });
  assert.equal(past.change?.delta, -48_000n);
  assert.equal(past.change?.partial, false);
  assert.equal(past.change?.section, 'travel');

  // Nothing before the period: nothing to compare with.
  const first = buildStatsView({
    period: 'month',
    range,
    firstDay: '2026-12-02',
    rows: [row('2026-12-02', 'groceries', 9_000n)],
  });
  assert.equal(first.change, null);
  assert.equal(first.average, 529n); // 9,000 over 2–18 December (17 days)
});

void test('what changed waits until the period before is fully covered', () => {
  const range = statsRange('month', '2026-12-18', '2026-12-18');
  const rows = [row('2026-11-17', 'groceries', 1_000n), row('2026-12-05', 'groceries', 10_000n)];
  // First expense on 17 November: 1–18 November isn't fully covered, so no "+900%".
  assert.equal(
    buildStatsView({ period: 'month', range, firstDay: '2026-11-17', rows }).change,
    null,
  );
  // From 1 November it is.
  assert.equal(
    buildStatsView({ period: 'month', range, firstDay: '2026-11-01', rows }).change?.delta,
    9_000n,
  );
});

void test('a week starts on Monday and leap days clamp', () => {
  assert.equal(statsRange('week', '2026-12-20', '2026-12-18').start, '2026-12-14');
  assert.deepEqual(statsRange('year', '2028-02-29', '2028-02-29').compare, {
    start: '2027-01-01',
    end: '2027-03-01',
    partial: true,
  });
  assert.deepEqual(statsRange('month', '2026-03-31', '2026-03-31').compare.end, '2026-03-01');
});
