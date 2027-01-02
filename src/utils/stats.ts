/**
 * Stats v2: periods, buckets, averages and "what changed", shared by the server (which aggregates)
 * and both apps (which label and navigate periods). Pure: no React, no database.
 *
 * Days are local calendar dates in the viewer's time zone, written `YYYY-MM-DD`; months are
 * `YYYY-MM`. Money is integer cents as bigint, always of one currency.
 */
import { CATEGORIES } from '~/lib/categories';

export const STATS_PERIODS = ['week', 'month', 'year', 'all'] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];
type CalendarPeriod = Exclude<StatsPeriod, 'all'>;

/** One colour each (the category palette), in the order of the add-expense category groups. */
export const STATS_SECTIONS = [
  'food',
  'travel',
  'home',
  'utilities',
  'entertainment',
  'life',
  'general',
] as const;
export type StatsSection = (typeof STATS_SECTIONS)[number];

const SECTION_OF = new Map<string, StatsSection>(
  Object.entries(CATEGORIES).flatMap(([section, items]) => [
    [section, section as StatsSection],
    ...items
      .filter((item) => 'other' !== item)
      .map((item) => [item, section as StatsSection] as [string, StatsSection]),
  ]),
);

/** The category group a stored category belongs to; unknown categories count as general. */
export const categorySection = (category: string): StatsSection =>
  SECTION_OF.get(category) ?? 'general';

/** Every stored category of a section (general: everything that is in no other section). */
export const sectionCategories = (section: StatsSection) =>
  [...SECTION_OF].filter(([, value]) => value === section).map(([key]) => key);

// ---- calendar ----------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
// The exclusive end of 9999-12-31. JS writes that midnight as +010000-01-01.
export const MAX_STATS_END = '10000-01-01';
const toDate = (day: string) =>
  new Date(`${MAX_STATS_END === day ? '+010000-01-01' : day}T00:00:00Z`);
const toDay = (date: Date) =>
  10000 === date.getUTCFullYear() ? MAX_STATS_END : date.toISOString().slice(0, 10);

export const isDayKey = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = toDate(value);
  return Number.isFinite(date.getTime()) && toDay(date) === value;
};

export const addDays = (day: string, days: number) =>
  toDay(new Date(toDate(day).getTime() + days * DAY_MS));

export const daysBetween = (from: string, to: string) =>
  Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS);

const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const parts = (day: string) => {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return { year, month, date };
};

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const makeDay = (year: number, month: number, date: number) =>
  `${pad(year, 4)}-${pad(month)}-${pad(Math.min(date, daysInMonth(year, month)))}`;

/** Today in a time zone, as `YYYY-MM-DD`. */
export const localToday = (timeZone: string, now = new Date()) => {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
};

/** Weeks start on Monday. */
export const periodStart = (period: CalendarPeriod, day: string) => {
  const { year, month } = parts(day);
  if ('year' === period) return makeDay(year, 1, 1);
  if ('month' === period) return makeDay(year, month, 1);
  const weekday = toDate(day).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
};

/** The same day `delta` periods away, clamped to the end of a shorter month (31 Mar → 28 Feb). */
export const shiftDay = (period: CalendarPeriod, day: string, delta: number) => {
  if ('week' === period) return addDays(day, 7 * delta);
  const { year, month, date } = parts(day);
  if ('year' === period) return makeDay(year + delta, month, date);
  const index = year * 12 + (month - 1) + delta;
  return makeDay(Math.floor(index / 12), (index % 12) + 1, date);
};

/** The first day after the period that starts on `start`. */
export const periodEnd = (period: CalendarPeriod, start: string) => shiftDay(period, start, 1);

/** Bucket keys of a period: days for a week or month, months for a year. */
export const periodBuckets = (period: CalendarPeriod, start: string) => {
  const end = periodEnd(period, start);
  if ('year' === period) {
    const { year } = parts(start);
    return Array.from({ length: 12 }, (_, i) => `${pad(year, 4)}-${pad(i + 1)}`);
  }
  return Array.from({ length: daysBetween(start, end) }, (_, i) => addDays(start, i));
};

const MAX_YEAR_BARS = 30;

/** The span is inclusive of both expense days; `end` is the midnight after the last. */
export const allTimeBuckets = (start: string, end: string, rows: StatsRow[] = []) => {
  const days = daysBetween(start, end);
  if (!Number.isFinite(days) || days <= 0) return [];
  if (days <= 31) return Array.from({ length: days }, (_, i) => addDays(start, i));
  const first = parts(start);
  const last = parts(addDays(end, -1));
  const years = last.year - first.year;
  const months = years * 12 + last.month - first.month + 1;
  // An 18-month span can touch 19 calendar months when it starts mid-month.
  if (
    months <= 18 ||
    (19 === months && last.date < Math.min(first.date, daysInMonth(last.year, last.month)))
  ) {
    return Array.from({ length: months }, (_, i) => shiftDay('month', start, i).slice(0, 7));
  }
  if (years < MAX_YEAR_BARS) {
    return Array.from({ length: years + 1 }, (_, i) => pad(first.year + i, 4));
  }
  // A mistyped year must not allocate centuries of empty bars. Keep every populated
  // year, combining adjacent entries only if even those would overflow the chart.
  const active = new Set([start.slice(0, 4), pad(last.year, 4)]);
  rows.forEach(({ day }) => active.add(day.slice(0, 4)));
  const keys = [...active].sort();
  if (keys.length <= MAX_YEAR_BARS) return keys;
  const size = Math.ceil(keys.length / MAX_YEAR_BARS);
  return Array.from({ length: Math.ceil(keys.length / size) }, (_, i) => {
    const from = keys[i * size]!;
    const to = keys[Math.min((i + 1) * size, keys.length) - 1]!;
    return from === to ? from : `${from}–${to}`;
  });
};

export type StatsRange = {
  start: string;
  /** Exclusive. */
  end: string;
  today: string;
  /** Today is inside the period: it is only "so far". */
  current: boolean;
  /** What the period is compared with: the same elapsed part of the period before. */
  compare: { start: string; end: string; partial: boolean } | null;
};

export const statsRange = (period: CalendarPeriod, day: string, today: string) => {
  const start = periodStart(period, day);
  const end = periodEnd(period, start);
  const current = start <= today && today < end;
  const previous = shiftDay(period, start, -1);
  return {
    start,
    end,
    today,
    current,
    compare: {
      start: previous,
      end: current ? addDays(shiftDay(period, today, -1), 1) : start,
      partial: current,
    },
  };
};

// ---- aggregation -------------------------------------------------------------------------------

/** One aggregated row: a measure (spent or your share) of one category on one local day. */
export type StatsRow = { day: string; category: string; amount: bigint; count: number };

export type SectionTotal = { section: StatsSection; amount: bigint; count: number };

export type StatsBucket = {
  key: string;
  total: bigint;
  count: number;
  /** Totals by section, in the period's section order (largest first). */
  sections: { section: StatsSection; amount: bigint }[];
  /** `current`: today's month in a year ("so far"), kept out of the average. */
  state: 'past' | 'today' | 'current' | 'future';
};

export type StatsChange = {
  current: bigint;
  previous: bigint;
  /** current − previous. */
  delta: bigint;
  /** Compared with only the elapsed part of the previous period. */
  partial: boolean;
  /** The section that moved most in the direction of the change. */
  section: StatsSection | null;
};

export type StatsView = {
  total: bigint;
  count: number;
  buckets: StatsBucket[];
  sections: SectionTotal[];
  /** Per bucket. Calendar years exclude the month still running. */
  average: bigint | null;
  /** Year: the first and last month in the average. */
  averageMonths: { from: string; to: string } | null;
  change: StatsChange | null;
};

/** Rounds half away from zero. */
export const divRound = (value: bigint, by: bigint) => {
  if (0n === by) return 0n;
  const negative = value < 0n !== by < 0n;
  const a = value < 0n ? -value : value;
  const b = by < 0n ? -by : by;
  const q = (2n * a + b) / (2n * b);
  return negative ? -q : q;
};

const sumBy = <T>(items: T[], value: (item: T) => bigint) =>
  items.reduce((total, item) => total + value(item), 0n);

const bySection = (rows: StatsRow[]) => {
  const totals = new Map<StatsSection, { amount: bigint; count: number }>();
  rows.forEach(({ category, amount, count }) => {
    const section = categorySection(category);
    const entry = totals.get(section) ?? { amount: 0n, count: 0 };
    totals.set(section, { amount: entry.amount + amount, count: entry.count + count });
  });
  return totals;
};

const sortSections = (totals: Map<StatsSection, { amount: bigint; count: number }>) =>
  [...totals]
    .map(([section, { amount, count }]) => ({ section, amount, count }))
    .filter(({ amount, count }) => 0n !== amount || 0 < count)
    .sort((a, b) =>
      a.amount === b.amount
        ? STATS_SECTIONS.indexOf(a.section) - STATS_SECTIONS.indexOf(b.section)
        : a.amount < b.amount
          ? 1
          : -1,
    );

/** Totals by section, largest first. */
export const sectionTotals = (rows: StatsRow[]) => sortSections(bySection(rows));

/**
 * Turns aggregated rows (covering the period and the range it is compared with) into what the
 * stats screens show. `firstDay` is the first expense in this scope and currency: days before it
 * don't count towards the average, every day after it does, with or without spending.
 */
export const buildStatsView = ({
  period,
  range,
  rows,
  firstDay,
}: {
  period: StatsPeriod;
  range: StatsRange;
  rows: StatsRow[];
  firstDay: string | null;
}): StatsView => {
  const { start, end, today } = range;
  const inPeriod = 'all' === period ? rows : rows.filter(({ day }) => start <= day && day < end);
  const sections = sortSections(bySection(inPeriod));
  const order = sections.map(({ section }) => section);
  const keys = 'all' === period ? allTimeBuckets(start, end, rows) : periodBuckets(period, start);
  const groupedYears = keys[0]?.includes('–');
  const bucketOf = (day: string) =>
    groupedYears
      ? keys.find((key) => day.slice(0, 4) <= key.slice(-4))!
      : day.slice(0, keys[0]?.length);
  const todayBucket = 'all' === period ? '' : bucketOf(today);
  const grouped = new Map<string, StatsRow[]>();
  inPeriod.forEach((row) => {
    const key = bucketOf(row.day);
    const group = grouped.get(key);
    if (group) group.push(row);
    else grouped.set(key, [row]);
  });

  const buckets = keys.map((key): StatsBucket => {
    const own = grouped.get(key) ?? [];
    const totals = bySection(own);
    const state: StatsBucket['state'] =
      'all' === period
        ? 'past'
        : key > todayBucket
          ? 'future'
          : key < todayBucket
            ? 'past'
            : 'year' === period
              ? 'current'
              : 'today';
    return {
      key,
      total: sumBy(own, ({ amount }) => amount),
      count: own.reduce((n, { count }) => n + count, 0),
      sections: order
        .map((section) => ({ section, amount: totals.get(section)?.amount ?? 0n }))
        .filter(({ amount }) => 0n !== amount),
      state,
    };
  });

  const total = sumBy(buckets, ({ total }) => total);
  const count = buckets.reduce((n, bucket) => n + bucket.count, 0);
  const { compare } = range;
  if (!compare) {
    // Missing years still count towards the annual average, even on a sparse chart.
    // A bar spanning multiple years has no comparable single-year average line.
    const units = 4 === keys[0]?.length ? Number(keys.at(-1)) - Number(keys[0]) + 1 : keys.length;
    const average = !groupedYears && 1 < units ? divRound(total, BigInt(units)) : null;
    return { total, count, buckets, sections, average, averageMonths: null, change: null };
  }

  // Buckets that count towards the average: not in the future, not the month still running, and
  // not before the first expense. Zero-spend ones count.
  const firstBucket = firstDay ? bucketOf(firstDay) : null;
  const averaged = buckets.filter(
    ({ key, state }) =>
      null !== firstBucket && key >= firstBucket && ('past' === state || 'today' === state),
  );
  const average = averaged.length
    ? divRound(
        sumBy(averaged, ({ total }) => total),
        BigInt(averaged.length),
      )
    : null;
  const averageMonths =
    'year' === period && averaged.length
      ? { from: averaged[0]!.key, to: averaged[averaged.length - 1]!.key }
      : null;

  // What changed: this period so far against the same elapsed part of the one before.
  const upToToday = inPeriod.filter(({ day }) => day <= today);
  const before = rows.filter(({ day }) => compare.start <= day && day < compare.end);
  // Only against a whole comparison: a first expense inside it would make any change look huge.
  const hadHistory = null !== firstDay && firstDay <= compare.start;
  let change: StatsChange | null = null;
  if (hadHistory && (upToToday.length || before.length)) {
    const current = sumBy(upToToday, ({ amount }) => amount);
    const previous = sumBy(before, ({ amount }) => amount);
    const delta = current - previous;
    const now = bySection(upToToday);
    const then = bySection(before);
    const moves = STATS_SECTIONS.map((section) => ({
      section,
      move: (now.get(section)?.amount ?? 0n) - (then.get(section)?.amount ?? 0n),
    })).filter(({ move }) => (0n < delta ? 0n < move : 0n > delta ? 0n > move : false));
    const driver = moves.reduce<(typeof moves)[number] | null>((best, entry) => {
      const size = (move: bigint) => (move < 0n ? -move : move);
      return !best || size(entry.move) > size(best.move) ? entry : best;
    }, null);
    change = {
      current,
      previous,
      delta,
      partial: compare.partial,
      section: driver?.section ?? null,
    };
  }

  return { total, count, buckets, sections, average, averageMonths, change };
};

// ---- chart -------------------------------------------------------------------------------------

/** Gridline values for a bar chart: two or three even steps of 1, 2, 2.5 or 5 × 10ⁿ. */
export const chartTicks = (max: bigint) => {
  if (max <= 0n) return [0n, 100n];
  const value = Number(max);
  const rough = value / 3;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  // At least a cent, so ticks stay distinct for tiny amounts.
  const step = Math.max(
    1,
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? rough,
  );
  const steps = Math.max(1, Math.ceil(value / step - 1e-9));
  return Array.from({ length: steps + 1 }, (_, i) => BigInt(Math.round(i * step)));
};

/** Short axis amounts in major units: 0, 500, 5k, 2.5k, 1.2M. */
export const compactAxis = (cents: bigint) => {
  const value = Number(cents) / 100;
  if (0 === value) return '0';
  const scaled = (n: number, suffix: string) =>
    `${Number.isInteger(n) ? n : Number(n.toFixed(1))}${suffix}`;
  if (1_000_000 <= value) return scaled(value / 1_000_000, 'M');
  if (1_000 <= value) return scaled(value / 1_000, 'k');
  if (1 > value) return value.toFixed(2);
  return scaled(value, '');
};

/** Space between the plot and its axis labels. */
export const AXIS_GAP = 7;
/** The narrowest axis column: room for short labels like `€50` or `₹5k`. */
export const MIN_AXIS_WIDTH = 36;

// Advance widths in em of the system UI fonts (SF Pro, Roboto, Segoe UI) at small sizes, rounded up
// so an estimate never falls short.
const NARROW = new Set(['.', ',', ' ', ' ', "'", '’', 'i', 'l', 'j', '!', '|', ':', ';']);
const SMALL = new Set(['f', 'r', 't', '(', ')', '-', '/']);
const WIDE = new Set(['M', 'W', 'm', 'w', '@', '%']);
const charWidth = (char: string) => {
  if (NARROW.has(char)) return 0.3;
  if (SMALL.has(char)) return 0.42;
  if (WIDE.has(char)) return 0.9;
  if (/[0-9]/.test(char)) return 0.62;
  if (/[a-z]/.test(char)) return 0.58;
  // Capitals, currency signs and other scripts.
  return 0.72;
};

/** About how wide a label is drawn, in points, without measuring it. */
export const labelWidth = (text: string, fontSize: number, bold = false) =>
  Array.from(text).reduce((sum, char) => sum + charWidth(char), 0) * fontSize * (bold ? 1.08 : 1);

/**
 * The axis column right of the plot: wide enough for the widest label drawn there, so `AU$600`,
 * `₹150k` and `¥120k` aren't cut off.
 */
export const axisWidthFor = (labels: { text: string; bold?: boolean }[], fontSize: number) =>
  Math.max(
    MIN_AXIS_WIDTH,
    Math.ceil(
      AXIS_GAP +
        2 +
        Math.max(0, ...labels.map(({ text, bold }) => labelWidth(text, fontSize, bold))),
    ),
  );

export type ChartBar = {
  key: string;
  x: number;
  width: number;
  /** Top of the bar (0 when empty). */
  y: number;
  radius: number;
  segments: { section: StatsSection; y: number; height: number }[];
  state: StatsBucket['state'];
};

export type ChartLayout = {
  /** Where the axis labels start. */
  labelX: number;
  plotWidth: number;
  plotHeight: number;
  top: number;
  bars: ChartBar[];
  ticks: { value: bigint; y: number }[];
  averageY: number | null;
  slot: number;
};

/** Geometry for the stacked bar chart, drawn by both apps (SVG on web, react-native-svg in the app). */
export const chartLayout = ({
  buckets,
  average,
  width,
  height,
  axisLabel,
  averageLabel,
  fontSize = 11,
  labelHeight = 20,
  top = 18,
}: {
  buckets: StatsBucket[];
  average: bigint | null;
  width: number;
  height: number;
  /** The text drawn beside each gridline, which sizes the axis column. */
  axisLabel?: (value: bigint) => string;
  /** The bold label at the end of the average line. */
  averageLabel?: string;
  fontSize?: number;
  labelHeight?: number;
  top?: number;
}): ChartLayout => {
  // Bars stack what was spent; a refund (a negative section) lowers the total, not the bar.
  const stacked = (bucket: StatsBucket) =>
    bucket.sections.reduce((sum, { amount }) => (0n < amount ? sum + amount : sum), 0n);
  const peak = buckets.reduce((max, bucket) => {
    const h = stacked(bucket);
    return h > max ? h : max;
  }, average ?? 0n);
  const ticks = chartTicks(peak);
  const axisWidth = axisWidthFor(
    [
      ...(axisLabel ? ticks.map((value) => ({ text: axisLabel(value) })) : []),
      ...(averageLabel && null !== average && 0n < average
        ? [{ text: averageLabel, bold: true }]
        : []),
    ],
    fontSize,
  );
  const plotWidth = width - axisWidth;
  const plotHeight = height - labelHeight - top;
  const max = Number(ticks[ticks.length - 1] ?? 1n) || 1;
  const y = (value: number) => top + plotHeight - (value / max) * plotHeight;
  const slot = plotWidth / Math.max(1, buckets.length);
  const barWidth = Math.min(34, Math.max(3, slot * 0.63));
  const radius = Math.min(6, barWidth * 0.22);

  const bars = buckets.map((bucket, i): ChartBar => {
    const x = i * slot + (slot - barWidth) / 2;
    let acc = 0;
    const segments = bucket.sections
      .filter(({ amount }) => 0n < amount)
      .map(({ section, amount }) => {
        const from = y(acc);
        acc += Number(amount);
        const to = y(acc);
        return { section, y: to, height: from - to };
      });
    return {
      key: bucket.key,
      x,
      width: barWidth,
      y: segments.length ? y(Number(stacked(bucket))) : top + plotHeight,
      radius,
      segments,
      state: bucket.state,
    };
  });

  return {
    labelX: plotWidth + AXIS_GAP,
    plotWidth,
    plotHeight,
    top,
    bars,
    slot,
    ticks: ticks.map((value) => ({ value, y: y(Number(value)) })),
    averageY: null === average || 0n >= average ? null : y(Number(average)),
  };
};

/** Rounded-top bar outline for clipping the stacked segments. */
export const barPath = (bar: ChartBar, bottom: number) => {
  const r = Math.min(bar.radius, (bottom - bar.y) / 2, bar.width / 2);
  const { x, y, width } = bar;
  return `M${x} ${bottom}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + width - r}Q${x + width} ${y} ${
    x + width
  } ${y + r}V${bottom}Z`;
};

// ---- layout ------------------------------------------------------------------------------------

export type StatsLayout = {
  /**
   * compact: one column (phones, the iPhone Duo's outer display, narrow Split View).
   * regular: the pulse across, two columns under it (the Duo's inner display in portrait).
   * split: two equal panes and nothing across them, so a fold down the middle falls between them
   * (the Duo's inner display in landscape, iPad in portrait).
   * wide: a larger left pane (iPad in landscape, wide browser windows).
   */
  kind: 'compact' | 'regular' | 'split' | 'wide';
  margin: number;
  gap: number;
  left: number;
  right: number;
};

/**
 * How the stats screens arrange themselves in the width they have after the side safe areas,
 * never by device or orientation, so folding, rotating or resizing only re-flows the same state.
 */
export const statsLayout = (width: number): StatsLayout => {
  const kind = width < 600 ? 'compact' : width < 860 ? 'regular' : width < 1150 ? 'split' : 'wide';
  const margin = 'compact' === kind ? 20 : 24;
  const gap = 'regular' === kind ? 14 : 20;
  const inner = Math.max(0, width - 2 * margin - gap);
  const left = 'wide' === kind ? Math.min(808, Math.round(inner * 0.62)) : Math.floor(inner / 2);
  return { kind, margin, gap, left, right: inner - left };
};
