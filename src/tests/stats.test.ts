import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  AXIS_GAP,
  MIN_AXIS_WIDTH,
  type StatsBucket,
  type StatsRow,
  addDays,
  allTimeBuckets,
  buildStatsView,
  chartLayout,
  labelWidth,
  statsRange,
} from '~/utils/stats';
import {
  allTimeLabels,
  statsAxisMoney,
  statsBucketRange,
  statsSpanLabel,
} from '~/utils/statsFormat';

const row = (day: string, category: string, amount: bigint, count = 1): StatsRow => ({
  day,
  category,
  amount,
  count,
});

void test('All covers every local day of a trip, including quiet days and New Year', () => {
  const start = '2026-12-28';
  const end = '2027-01-04';
  const view = buildStatsView({
    period: 'all',
    range: { start, end, today: '2027-01-03', current: false, compare: null },
    firstDay: start,
    rows: [row(start, 'taxi', 3500n), row('2027-01-03', 'food', 3504n)],
  });
  assert.deepEqual(
    view.buckets.map(({ total }) => total),
    [3500n, 0n, 0n, 0n, 0n, 0n, 3504n],
  );
  assert.equal(view.average, 1001n);
  assert.equal(view.change, null);
  assert.equal(statsSpanLabel(start, end, 'en-GB'), '28 Dec 2026 – 3 Jan 2027');
  assert.equal(statsSpanLabel(start, '2026-12-29'), null);
});

void test('All switches after 31 days and 18 calendar months and uses whole bars for detail', () => {
  assert.deepEqual(allTimeBuckets('2026-01-01', '2026-01-01'), []);
  assert.equal(allTimeBuckets('2026-01-01', '2026-02-01').length, 31);
  assert.deepEqual(allTimeBuckets('2026-01-01', '2026-02-02'), ['2026-01', '2026-02']);
  assert.equal(allTimeBuckets('2026-01-01', '2027-07-01').length, 18);
  assert.deepEqual(allTimeBuckets('2026-01-01', '2027-07-02'), ['2026', '2027']);
  assert.deepEqual(statsBucketRange('2028-02'), { from: '2028-02-01', to: '2028-03-01' });
  assert.deepEqual(statsBucketRange('2028'), { from: '2028-01-01', to: '2029-01-01' });
});

void test('All keeps extreme dates sparse, including the last representable expense day', () => {
  const start = '0202-04-01';
  const last = '9999-12-31';
  const end = addDays(last, 1);
  assert.equal(end, '10000-01-01');
  assert.equal(addDays(end, -1), last);
  assert.deepEqual(allTimeBuckets(last, end), [last]);
  assert.deepEqual(allTimeBuckets('9999-11-01', end), ['9999-11', '9999-12']);
  assert.deepEqual(statsBucketRange('0202'), { from: '0202-01-01', to: '0203-01-01' });
  assert.deepEqual(statsBucketRange('9999'), { from: '9999-01-01', to: end });
  assert.deepEqual(statsBucketRange('9999-12'), { from: '9999-12-01', to: end });
  assert.deepEqual(statsBucketRange(last), { from: last, to: end });
  const view = (rows: StatsRow[]) =>
    buildStatsView({
      period: 'all',
      range: { start, end, today: '2027-01-03', current: false, compare: null },
      firstDay: start,
      rows,
    });
  const edges = [row(start, 'food', 100n), row(last, 'food', 200n)];
  const sparse = view([...edges, row('2026-12-31', 'food', 300n)]);
  assert.deepEqual(
    sparse.buckets.map(({ key }) => key),
    ['0202', '2026', '9999'],
  );
  assert.equal(sparse.total, 600n);
  assert.equal(sparse.average, 0n);
  const long = view([
    ...edges,
    ...Array.from({ length: 61 }, (_, i) => row(`${1960 + i}-01-01`, 'food', 1n)),
  ]);
  assert.ok(long.buckets.length <= 30);
  assert.equal(long.total, 361n);
  assert.equal(long.count, 63);
  assert.equal(long.average, null);
  assert.deepEqual(statsBucketRange(long.buckets[0]!.key), {
    from: '0202-01-01',
    to: '1962-01-01',
  });
});

void test('All axis labels fit narrow charts without losing either endpoint', () => {
  for (const end of ['2027-01-04', '2027-01-28', '2028-06-01', '2050-01-01']) {
    const keys = allTimeBuckets('2026-12-28', end);
    const buckets = bars(keys.map(() => 1n)).map((bar, i) => ({ ...bar, key: keys[i]! }));
    const layout = chartLayout({ buckets, width: 238, height: 168, average: null });
    for (const locale of ['en-GB', 'de', 'fr']) {
      const labels = allTimeLabels(layout, locale);
      assert.ok(labels.has(keys[0]!) && labels.has(keys.at(-1)!));
      let right = 0;
      for (const { text, x } of labels.values()) {
        const half = labelWidth(text, 11, true) / 2;
        assert.ok(x - half >= right && x + half <= layout.plotWidth, text);
        right = x + half + 5;
      }
    }
  }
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

const bars = (peaks: bigint[]): StatsBucket[] =>
  peaks.map((amount, i) => ({
    key: `2026-${String(i + 1).padStart(2, '0')}`,
    total: amount,
    count: 1,
    sections: [{ section: 'food', amount }],
    state: 'past',
  }));

/** The chart in a phone-wide card, as each app draws it. */
const axis = (currency: string, peak: bigint, average: bigint | null = null) => {
  const axisLabel = (value: bigint) => statsAxisMoney(value, currency);
  const layout = chartLayout({
    buckets: bars([peak / 3n, peak]),
    average,
    width: 362,
    height: 168,
    axisLabel,
    averageLabel: 'avg',
  });
  const labels = layout.ticks.map(({ value }) => axisLabel(value));
  return { layout, labels };
};

void test('every axis label fits right of the plot, whatever the currency and size', () => {
  const cases: [string, bigint, string][] = [
    ['AUD', 54_000n, 'AU$600'],
    ['USD', 1_234_500n, 'US$15k'],
    ['USD', 740_000n, 'US$7.5k'],
    // ₹1,45,000 and ₹1.45 crore
    ['INR', 14_500_000n, '₹150k'],
    ['INR', 1_450_000_000n, '₹15M'],
    ['JPY', 12_000_000n, '¥150k'],
    ['EUR', 4_990n, '€60'],
  ];
  for (const [currency, peak, widest] of cases) {
    const { layout, labels } = axis(currency, peak);
    assert.equal(labels.at(-1), widest, currency);
    for (const text of labels) {
      assert.ok(
        layout.labelX + labelWidth(text, 11) <= 362,
        `${text} needs ${labelWidth(text, 11)}pt from ${layout.labelX}`,
      );
    }
    assert.equal(layout.labelX, layout.plotWidth + AXIS_GAP);
  }
});

void test('short axis labels keep the narrow axis; long ones widen it only as much as they need', () => {
  assert.equal(axis('EUR', 4_990n).layout.plotWidth, 362 - MIN_AXIS_WIDTH);
  const aud = axis('AUD', 54_000n).layout;
  const usd = axis('USD', 740_000n).layout;
  assert.ok(362 - aud.plotWidth > MIN_AXIS_WIDTH);
  assert.ok(362 - usd.plotWidth < 64);
  assert.ok(usd.plotWidth < aud.plotWidth);
});

void test('the average label is part of the axis column too', () => {
  const plain = axis('EUR', 4_990n).layout;
  const longAvg = chartLayout({
    buckets: bars([1_000n, 4_990n]),
    average: 3_000n,
    width: 362,
    height: 168,
    axisLabel: (value) => statsAxisMoney(value, 'EUR'),
    averageLabel: 'Durchschnitt',
  });
  assert.ok(longAvg.plotWidth < plain.plotWidth);
  assert.ok(longAvg.labelX + labelWidth('Durchschnitt', 11, true) <= 362);
});
