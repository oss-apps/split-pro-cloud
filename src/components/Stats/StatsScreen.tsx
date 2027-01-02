import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Home,
  Leaf,
  type LucideIcon,
  Luggage,
  Package,
  Receipt,
  ScrollText,
  Star,
  Ticket,
  Utensils,
  X,
  Zap,
} from 'lucide-react';
import Router from 'next/router';
import { type ReactNode, useMemo, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { EmptyState } from '~/components/EmptyState';
import { GroupAvatar, UserAvatar } from '~/components/ui/avatar';
import { CategoryIcon } from '~/components/ui/categoryIcons';
import { LoadingSpinner } from '~/components/ui/spinner';
import { cn } from '~/lib/utils';
import type { GroupStats, PersonalStats, StatsExpense } from '~/server/api/services/stats';
import { api } from '~/utils/api';
import { dateLocale, formatNames } from '~/utils/i18nMessages';
import {
  STATS_PERIODS,
  type StatsPeriod,
  type StatsSection,
  shiftDay,
  statsLayout,
} from '~/utils/stats';
import {
  bucketUnit,
  statsBucketRange,
  statsBucketShort,
  statsBucketShortTitle,
  statsBucketTitle,
  statsMonthName,
  statsMonthShort,
  statsMoney,
  statsPercent,
  statsPeriodLabel,
  statsPeriodName,
  statsShortDate,
  statsSpanLabel,
  statsWidth,
} from '~/utils/statsFormat';

import { StatsChart, sectionFill, useWidth } from './StatsChart';

export const SECTION_ICONS: Record<StatsSection, LucideIcon> = {
  food: Utensils,
  travel: Luggage,
  home: Home,
  utilities: Zap,
  entertainment: Ticket,
  life: Leaf,
  general: Banknote,
};

type Mode = 'spent' | 'share';
type Selection =
  | { kind: 'bucket'; key: string }
  | { kind: 'section'; section: StatsSection }
  | null;
type Stats = GroupStats | PersonalStats;
type View = NonNullable<Stats['share']>;
type Person = { id: number; name?: string | null; email?: string | null };
type Money = (amount: bigint) => string;
type T = ReturnType<typeof useTranslation>['t'];
const ALL_TIME = 'empty.spending_all_time';

const isGroupStats = (stats: Stats): stats is GroupStats => 'members' in stats;
const firstName = (person: Person) =>
  (person.name ?? person.email ?? '').trim().split(/\s+/)[0] ?? '';

const Segmented = <V extends string>({
  options,
  value,
  onChange,
  small,
  label,
  className,
}: {
  options: { value: V; label: string }[];
  value: V;
  onChange: (value: V) => void;
  small?: boolean;
  label: string;
  className?: string;
}) => (
  <div
    role="radiogroup"
    aria-label={label}
    className={cn(
      'flex rounded-full bg-muted p-0.5',
      small ? 'inline-flex h-7' : 'h-8 w-full',
      className,
    )}
  >
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        role="radio"
        aria-checked={value === option.value}
        onClick={() => onChange(option.value)}
        className={cn(
          'rounded-full transition-colors',
          small ? 'px-3 text-[13px]' : 'flex-1 whitespace-nowrap px-1 text-[15px]',
          value === option.value
            ? 'bg-popover font-semibold text-foreground shadow-sm dark:bg-foreground/20'
            : 'text-foreground hover:bg-popover/50',
        )}
      >
        {option.label}
      </button>
    ))}
  </div>
);

const Card = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn('overflow-hidden rounded-[22px] bg-popover', className)}>{children}</div>
);

const SectionTitle = ({
  children,
  action,
  sub,
}: {
  children: ReactNode;
  action?: ReactNode;
  sub?: string;
}) => (
  <div className="flex items-baseline justify-between px-1 pb-2 pt-[22px]">
    <div className="min-w-0">
      <h2 className="text-xl font-semibold tracking-tight">{children}</h2>
      {sub ? <p className="text-[13px] text-muted-foreground">{sub}</p> : null}
    </div>
    {action}
  </div>
);

const Footnote = ({ children }: { children: ReactNode }) => (
  <p className="px-4 pt-2 text-[13px] leading-[18px] text-muted-foreground">{children}</p>
);

const Row = ({
  children,
  inset,
  first,
  onClick,
  className,
  selected,
}: {
  children: ReactNode;
  /** Where the hairline above the row starts, so it lines up with the text. */
  inset: number;
  first: boolean;
  onClick?: () => void;
  className?: string;
  selected?: boolean;
}) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      aria-pressed={onClick && undefined !== selected ? selected : undefined}
      className={cn(
        'relative flex w-full items-center gap-3 px-4 text-left',
        onClick && 'transition-colors hover:bg-accent/60',
        selected && 'bg-accent/60',
        className,
      )}
    >
      {first ? null : (
        <span className="absolute right-0 top-0 h-px bg-border" style={{ left: inset }} />
      )}
      {children}
    </Tag>
  );
};

const SectionTile = ({ section }: { section: StatsSection }) => {
  const Icon = SECTION_ICONS[section];
  return (
    <span
      className="relative grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-[10px]"
      style={{ color: sectionFill(section) }}
    >
      <span
        className="absolute inset-0 opacity-[.16]"
        style={{ background: sectionFill(section) }}
      />
      <Icon className="relative h-[19px] w-[19px]" strokeWidth={1.9} />
    </span>
  );
};

/**
 * Stats v2 on the web. The same cards as the app, in one column on phones and in two panes when
 * the page is wide; the arrangement follows the measured width (`statsLayout`).
 */
export const StatsScreen = ({
  groupId,
  userId,
  archived,
}: {
  groupId?: number;
  userId: number;
  /** Archived groups are read-only: no Add expense on an empty screen. */
  archived?: boolean;
}) => {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const [ref, width] = useWidth();
  const [period, setPeriodState] = useState<StatsPeriod>('month');
  const [date, setDateState] = useState<string>();
  const [currency, setCurrencyState] = useState<string>();
  const [mode, setModeState] = useState<Mode>('spent');
  const [selection, setSelection] = useState<Selection>(null);
  // A new period, currency or measure starts without a selection.
  const fresh =
    <V,>(set: (value: V) => void) =>
    (value: V) => {
      setSelection(null);
      set(value);
    };
  const setPeriod = fresh(setPeriodState);
  const setDate = fresh(setDateState);
  const setCurrency = fresh(setCurrencyState);
  const setMode = fresh(setModeState);
  const [allMembers, setAllMembers] = useState(false);

  const input = { timeZone, period, date: 'all' === period ? undefined : date, currency };
  const groupQuery = api.group.getStats.useQuery(
    { groupId: groupId ?? 0, ...input },
    { enabled: undefined !== groupId, keepPreviousData: true },
  );
  const personalQuery = api.user.getStats.useQuery(input, {
    enabled: undefined === groupId,
    keepPreviousData: true,
  });
  const query = undefined === groupId ? personalQuery : groupQuery;
  const stats: Stats | undefined = query.data;
  const shown: Mode = undefined === groupId ? 'share' : mode;
  const view: View | null | undefined = stats
    ? isGroupStats(stats)
      ? stats[shown]
      : stats.share
    : undefined;

  const listRange =
    stats && selection
      ? 'bucket' === selection.kind
        ? statsBucketRange(selection.key)
        : { from: stats.start, to: stats.end }
      : null;
  const listInput = {
    timeZone,
    currency: stats?.currency ?? '',
    from: listRange?.from ?? '',
    to: listRange?.to ?? '',
    all: 'all' === stats?.period ? (true as const) : undefined,
    section: 'section' === selection?.kind ? selection.section : undefined,
    mode: shown,
  };
  const groupList = api.group.getStatsExpenses.useQuery(
    { groupId: groupId ?? 0, ...listInput },
    { enabled: undefined !== groupId && !!listRange && !!stats?.currency },
  );
  const personalList = api.user.getStatsExpenses.useQuery(listInput, {
    enabled: undefined === groupId && !!listRange && !!stats?.currency,
  });
  const list = undefined === groupId ? personalList : groupList;

  const layout = statsLayout(width || 400);
  const arrangement = layout.kind;
  const periodControl = (
    <Segmented
      label={t('stats.period')}
      options={STATS_PERIODS.map((value) => ({
        value,
        label: 'all' === value ? t('split.all') : t(`stats.${value}`),
      }))}
      value={stats?.period ?? period}
      onChange={(next) => {
        setPeriod(next);
        if (stats && 'all' !== stats.period && 'all' !== next)
          setDate(stats.current ? undefined : stats.start);
      }}
      className={
        'wide' === arrangement ? 'w-[330px]' : 'regular' === arrangement ? 'w-[270px]' : undefined
      }
    />
  );

  const body = (() => {
    if (!stats && (query.isError || query.isPaused)) {
      return (
        <EmptyState
          id={query.isPaused ? 'offline' : 'spending-error'}
          onAction={() => void query.refetch()}
        />
      );
    }
    if (!stats) return <LoadingSpinner className="mx-auto mt-10 text-primary" />;
    if (!stats.currency || !view) {
      return (
        <div className="flex flex-col items-center px-5">
          {periodControl}
          {'all' === stats.period ? (
            <h2 className="mt-3 text-xl font-semibold">{t(ALL_TIME)}</h2>
          ) : null}
          <EmptyState
            id="spending-new"
            onAction={
              archived
                ? undefined
                : () => void Router.push(groupId ? `/add?groupId=${groupId}` : '/add')
            }
          />
        </div>
      );
    }
    return renderStats(stats, view);
  })();

  return (
    <div ref={ref} className="pb-6">
      {body}
    </div>
  );

  function renderStats(stats: Stats, view: View) {
    // While the next period loads, the previous one stays on screen: draw it as what it is.
    const period = stats.period;
    const stale = query.isPreviousData;
    const money: Money = (amount) => statsMoney(amount, stats.currency!, locale);
    const sectionLabel = (section: StatsSection) => t(`categories.${section}`);
    const canGoBack = null !== stats.firstDay && stats.firstDay < stats.start;
    const go = (delta: number) => {
      if ('all' !== period) setDate(shiftDay(period, stats.start, delta));
    };
    const group = isGroupStats(stats) ? stats : null;
    const shareView = group ? group.share : null;
    // Two panes, with what was tapped in the right one.
    const wide = 'split' === arrangement || 'wide' === arrangement;
    const roomy = 'compact' !== arrangement;
    // The year on a wide page: the summary beside a wide chart, across both panes.
    const yearAcross = 'wide' === arrangement && 'year' === period;
    const periodName =
      'all' === period ? t(ALL_TIME) : statsPeriodName(period, stats.start, stats.today, locale);
    const selectedBucket =
      'bucket' === selection?.kind ? view.buckets.find(({ key }) => key === selection.key) : null;
    const selectedSection =
      'section' === selection?.kind
        ? view.sections.find(({ section }) => section === selection.section)
        : null;
    const selectedCount = selectedBucket?.count ?? selectedSection?.count ?? 0;
    const selectedAmount = selectedBucket?.total ?? selectedSection?.amount ?? 0n;
    const selectedShare = selectedBucket
      ? shareView?.buckets.find(({ key }) => key === selectedBucket.key)?.total
      : shareView?.sections.find(({ section }) => section === selectedSection?.section)?.amount;
    const selectedTitle = selectedBucket
      ? statsBucketTitle(selectedBucket.key, locale)
      : selectedSection
        ? sectionLabel(selectedSection.section)
        : '';
    const toggleBucket = (key: string) => {
      if (stale) return;
      setSelection((current) =>
        'bucket' === current?.kind && current.key === key ? null : { kind: 'bucket', key },
      );
    };
    const toggleSection = (section: StatsSection) => {
      if (stale) return;
      setSelection((current) =>
        'section' === current?.kind && current.section === section
          ? null
          : { kind: 'section', section },
      );
    };
    const openExpense = (expense: StatsExpense) =>
      void Router.push(
        null !== expense.groupId
          ? `/groups/${expense.groupId}/expenses/${expense.id}`
          : `/expenses/${expense.id}`,
      );
    const countWithShare = (count: number, share: bigint | undefined) =>
      'spent' === shown && shareView
        ? t('stats.count_your_share', { count, amount: money(share ?? 0n) })
        : t('stats.expense_count', { count });

    const currencyPicker =
      1 < stats.currencies.length ? (
        <label className="relative flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-muted pl-3 pr-2.5 text-[15px] font-semibold focus-within:ring-2 focus-within:ring-ring">
          {stats.currency}
          <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
          <select
            aria-label={t('stats.currency')}
            className="absolute inset-0 cursor-pointer opacity-0"
            value={stats.currency!}
            onChange={(event) => setCurrency(event.target.value)}
          >
            {stats.currencies.map(({ currency: code }) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
      ) : null;

    const stepper =
      'all' === period ? (
        <h2
          className={cn(
            'flex min-h-11 items-center text-center font-semibold tracking-tight',
            roomy && 'split' !== arrangement ? 'pl-3 text-xl' : 'justify-center text-lg',
          )}
          aria-live="polite"
        >
          {statsSpanLabel(stats.start, stats.end, locale) ?? periodName}
        </h2>
      ) : (
        <div className={cn('flex h-11 items-center', roomy ? 'gap-1' : 'justify-between')}>
          <button
            type="button"
            aria-label={t('stats.previous')}
            disabled={!canGoBack}
            onClick={() => go(-1)}
            className="grid h-11 w-11 place-items-center rounded-full text-brand hover:bg-accent/60 disabled:text-muted-foreground disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={2.6} />
          </button>
          <h2
            className={cn(
              'font-semibold tracking-tight',
              roomy ? 'text-[22px] font-bold' : 'text-xl',
            )}
            aria-live="polite"
          >
            {statsPeriodLabel(period, stats.start, stats.today, locale)}
          </h2>
          <button
            type="button"
            aria-label={t('stats.next')}
            disabled={!stats.hasNext}
            onClick={() => go(1)}
            className="grid h-11 w-11 place-items-center rounded-full text-brand hover:bg-accent/60 disabled:text-muted-foreground disabled:opacity-50 disabled:hover:bg-transparent"
          >
            <ChevronRight className="h-5 w-5" strokeWidth={2.6} />
          </button>
        </div>
      );
    const controls =
      roomy && 'split' !== arrangement ? (
        <div className="-ml-3 mb-3 flex items-center justify-between gap-4">
          {stepper}
          <div className="flex items-center gap-3">
            {group ? null : currencyPicker}
            {periodControl}
          </div>
        </div>
      ) : (
        <>
          {periodControl}
          <div className="-mx-2 mt-1.5">{stepper}</div>
        </>
      );

    const modeToggle = group ? (
      <div className="flex items-center justify-between gap-3">
        <Segmented
          small
          label={t('stats.measure')}
          options={[
            { value: 'spent' as const, label: t('stats.group_spent') },
            { value: 'share' as const, label: t('stats.your_share') },
          ]}
          value={mode}
          onChange={setMode}
        />
        {currencyPicker}
      </div>
    ) : null;

    const averageNote =
      'year' === period &&
      (stats.current ||
        (view.averageMonths && view.averageMonths.from > `${stats.start.slice(0, 4)}-01`))
        ? [
            view.averageMonths
              ? view.averageMonths.from === view.averageMonths.to
                ? t('stats.average_of_month', {
                    month: statsMonthShort(view.averageMonths.from, locale),
                  })
                : t('stats.average_of_months', {
                    from: statsMonthShort(view.averageMonths.from, locale),
                    to: statsMonthShort(view.averageMonths.to, locale),
                  })
              : null,
            stats.current
              ? t('stats.month_so_far', {
                  month: statsMonthName(stats.today.slice(0, 7), locale),
                  date: statsShortDate(stats.today, locale),
                })
              : null,
          ]
            .filter(Boolean)
            .join(' ')
        : null;

    const unit = bucketUnit(view.buckets[0]?.key ?? '');
    const averageKey = 'month' === unit ? 'stats.per_month' : 'stats.per_day';
    // Your share's currency sits by the total on phones and in the left pane of two equal ones.
    const headlinePicker = !group && ('compact' === arrangement || 'split' === arrangement);
    // Phones show what was tapped in the headline; wide pages show it in the right pane.
    const inlineSelection = !wide && !!(selectedBucket ?? selectedSection);
    const headline = inlineSelection ? (
      <>
        <div className="mt-3.5 flex items-center justify-between gap-3">
          <p className="text-[15px] font-semibold text-muted-foreground">{selectedTitle}</p>
          {group ? null : currencyPicker}
        </div>
        <p className="text-[34px] font-bold tabular-nums leading-[41px] tracking-[0.4px]">
          {money(selectedAmount)}
        </p>
        <p className="mt-0.5 text-[15px] text-muted-foreground">
          {countWithShare(selectedCount, selectedShare)}
        </p>
      </>
    ) : (
      <>
        <div className={cn('flex items-center justify-between gap-3', group && 'mt-3.5')}>
          <p className="text-[34px] font-bold tabular-nums leading-[41px] tracking-[0.4px]">
            {money(view.total)}
          </p>
          {headlinePicker ? currencyPicker : null}
        </div>
        {null !== view.average ? (
          <p className="mt-0.5 text-[15px] text-muted-foreground">
            {'year' === unit
              ? `${money(view.average)} / ${t('stats.year').toLocaleLowerCase(locale)}`
              : t(averageKey, {
                  amount: money(view.average),
                })}
            {roomy ? ` · ${t('stats.expense_count', { count: view.count })}` : ''}
          </p>
        ) : null}
      </>
    );

    const chartHeight =
      'wide' === arrangement
        ? 'year' === period
          ? 268
          : 236
        : roomy
          ? 'week' === period
            ? 200
            : 220
          : 'week' === period
            ? 140
            : 'year' === period
              ? 160
              : 168;
    const chart = (
      <div className="mt-3.5">
        <StatsChart
          period={period}
          buckets={view.buckets}
          average={view.average}
          currency={stats.currency!}
          locale={locale}
          height={chartHeight}
          selected={'bucket' === selection?.kind ? selection.key : null}
          section={'section' === selection?.kind ? selection.section : null}
          onSelect={toggleBucket}
          sectionLabel={sectionLabel}
        />
        {averageNote && !inlineSelection ? (
          <p className="mt-1.5 text-[13px] leading-[18px] text-muted-foreground">{averageNote}</p>
        ) : null}
      </div>
    );

    const legendSections = roomy ? view.sections : view.sections.slice(0, 3);
    // As many columns as fit amounts like ₹24,165.00 (about 112px each), three to five.
    const cardWidth = (wide ? layout.left : width - 2 * layout.margin) - 32;
    const legendColumns = roomy
      ? Math.min(Math.max(Math.floor(cardWidth / 112), 3), 5, Math.max(legendSections.length, 3))
      : 3;
    const legend = (
      <div
        className="mb-[15px] mt-3 grid gap-x-2 gap-y-2.5"
        style={{
          gridTemplateColumns: `repeat(${legendColumns}, minmax(0, 1fr))`,
        }}
      >
        {legendSections.map(({ section, amount }) => (
          <button
            key={section}
            type="button"
            aria-pressed={'section' === selection?.kind && section === selection.section}
            onClick={() => toggleSection(section)}
            className="min-w-0 rounded-md text-left hover:bg-accent/40"
          >
            <span className="flex items-center gap-1.5 text-[13px] leading-[18px] text-muted-foreground">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: sectionFill(section) }}
              />
              <span className="truncate">{sectionLabel(section)}</span>
            </span>
            <span
              className={cn(
                'mt-px block truncate font-semibold tabular-nums',
                roomy ? 'text-base' : 'text-[15px]',
              )}
            >
              {money(amount)}
            </span>
          </button>
        ))}
      </div>
    );

    const change = view.change;
    const changeLine =
      change && stats.compare && !inlineSelection ? (
        <div className="relative flex items-start gap-3 border-t border-border px-4 pb-[15px] pt-3.5">
          <span className="mt-px grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
            {0n < change.delta ? (
              <ArrowUpRight className="h-4 w-4" strokeWidth={2.3} />
            ) : 0n > change.delta ? (
              <ArrowDownRight className="h-4 w-4" strokeWidth={2.3} />
            ) : (
              <ArrowRight className="h-4 w-4" strokeWidth={2.3} />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-[15px] leading-5">
              <Trans
                i18nKey={
                  0n < change.delta
                    ? 'stats.change_more'
                    : 0n > change.delta
                      ? 'stats.change_less'
                      : 'stats.change_same'
                }
                values={{
                  amount: money(0n > change.delta ? -change.delta : change.delta),
                  than: compareLabel(t, period, stats, locale),
                }}
                components={{ strong: <strong className="font-semibold tabular-nums" /> }}
              />
            </p>
            {change.section ? (
              <p className="mt-px text-[13px] leading-[18px] text-muted-foreground">
                {driverLine(
                  t,
                  period,
                  change,
                  view.driver,
                  undefined === groupId,
                  { current: stats.current, compareStart: stats.compare.start },
                  locale,
                )}
              </p>
            ) : null}
          </div>
        </div>
      ) : null;

    const pulse = yearAcross ? (
      <Card className={cn(query.isPreviousData && 'opacity-70')}>
        <div className="flex gap-7 px-5 pb-4">
          <div className="w-[272px] shrink-0 pt-[18px]">
            {modeToggle}
            {headline}
            <div className="mt-[22px] grid gap-3">
              {view.sections.map(({ section, amount }) => (
                <button
                  key={section}
                  type="button"
                  onClick={() => toggleSection(section)}
                  className="flex items-baseline justify-between gap-2 rounded-md text-left hover:bg-accent/40"
                >
                  <span className="flex items-center gap-2 text-[15px] text-muted-foreground">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ background: sectionFill(section) }}
                    />
                    {sectionLabel(section)}
                  </span>
                  <span className="text-base font-semibold tabular-nums">{money(amount)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="min-w-0 flex-1">{chart}</div>
        </div>
        {changeLine}
      </Card>
    ) : (
      <Card className={cn(query.isPreviousData && 'opacity-70')}>
        <div className={cn('px-4', group ? 'pt-4' : 'pt-3.5')}>
          {modeToggle}
          {headline}
          {chart}
          {legend}
        </div>
        {changeLine}
      </Card>
    );

    const expenseRows = list.data?.expenses.map((expense, index) => (
      <Row
        key={expense.id}
        first={0 === index}
        inset={wide ? 20 : 56}
        onClick={() => openExpense(expense)}
        className={wide ? 'px-5 py-3' : 'py-[11px]'}
      >
        <span
          className={cn(
            'grid shrink-0 place-items-center text-muted-foreground',
            wide ? 'h-10 w-10 rounded-[10px] bg-muted' : 'w-7',
          )}
        >
          <CategoryIcon category={expense.category} className="h-5 w-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[17px]">{expense.name}</span>
            {expense.hasReceipt ? (
              <ScrollText
                className="h-[15px] w-[15px] shrink-0 text-muted-foreground"
                aria-label={t('stats.has_receipt')}
              />
            ) : null}
          </span>
          <span className="block text-[15px] leading-5 text-muted-foreground">
            {paidLine(t, expense, userId, money)}
            {undefined === groupId && expense.groupName ? ` · ${expense.groupName}` : ''}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[13px] text-muted-foreground">{t('stats.your_share')}</span>
          <span className="block text-[17px] font-semibold tabular-nums">
            {money(expense.share)}
          </span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-60" />
      </Row>
    ));
    const equalSplit = list.data?.equalSplit
      ? t('stats.split_equally', {
          names: formatNames(
            list.data.equalSplit.map((person) =>
              person.id === userId ? t('stats.you_lower') : firstName(person),
            ),
            i18n.language,
          ),
        })
      : null;
    const listState =
      list.isError && !list.data ? (
        <div className="flex items-center gap-3 px-4 pt-2 text-[13px] text-muted-foreground">
          {t('stats.list_failed')}
          <button type="button" className="text-brand" onClick={() => void list.refetch()}>
            {t('stats.try_again')}
          </button>
        </div>
      ) : !list.data ? (
        <LoadingSpinner className="mx-auto my-4 text-primary" />
      ) : !list.data.expenses.length ? (
        <Footnote>{t('stats.nothing_here')}</Footnote>
      ) : null;

    const inlineList = (
      <>
        <SectionTitle
          action={
            <button
              type="button"
              className="text-[17px] text-brand"
              onClick={() => setSelection(null)}
            >
              {t('stats.clear')}
            </button>
          }
        >
          {selectedBucket
            ? statsBucketShort(period, selectedBucket.key, locale)
            : selectedSection
              ? sectionLabel(selectedSection.section)
              : null}
        </SectionTitle>
        {listState ?? (
          <>
            <Card>{expenseRows}</Card>
            {equalSplit ? <Footnote>{equalSplit}</Footnote> : null}
            {list.data?.truncated ? <Footnote>{t('stats.list_truncated')}</Footnote> : null}
          </>
        )}
      </>
    );

    const selectionPane = (
      <>
        <Card>
          <div className="flex items-start gap-3 px-5 pb-1.5 pt-[18px]">
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-xl font-semibold tracking-tight">{selectedTitle}</h3>
              <p className="text-[13px] text-muted-foreground">
                {selectedBucket ? t('stats.tapped_bar') : t('stats.tapped_category')}
              </p>
            </div>
            <button
              type="button"
              aria-label={t('stats.clear')}
              onClick={() => setSelection(null)}
              className="grid h-8 w-8 place-items-center rounded-full bg-muted text-muted-foreground hover:bg-accent"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2.6} />
            </button>
          </div>
          <div className="px-5 pb-4 pt-1">
            <p className="text-[28px] font-bold tabular-nums leading-[34px]">
              {money(selectedAmount)}
            </p>
            <p className="text-[15px] text-muted-foreground">
              {countWithShare(selectedCount, selectedShare)} ·{' '}
              {t('stats.percent_of', {
                percent: statsPercent(selectedAmount, view.total),
                period: periodName,
              })}
            </p>
            <div className="mt-3 flex h-1.5 gap-[1.5px] overflow-hidden rounded-full bg-muted">
              {(
                selectedBucket?.sections ??
                (selectedSection
                  ? [{ section: selectedSection.section, amount: selectedSection.amount }]
                  : [])
              ).map(({ section, amount }) => (
                <span
                  key={section}
                  className="block h-full"
                  style={{
                    width: statsWidth(amount, selectedAmount),
                    background: sectionFill(section),
                  }}
                />
              ))}
            </div>
          </div>
          {listState ?? (
            <>
              <div className="border-t border-border">{expenseRows}</div>
              {equalSplit ?? list.data?.truncated ? (
                <p className="border-t border-border px-5 pb-4 pt-3 text-[13px] text-muted-foreground">
                  {[equalSplit, list.data?.truncated ? t('stats.list_truncated') : null]
                    .filter(Boolean)
                    .join(' ')}
                </p>
              ) : null}
            </>
          )}
        </Card>
        <Card className="mt-5">
          <div className="flex items-center gap-3 py-2 pl-5 pr-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] text-muted-foreground">
                {t('stats.rest_of', { period: periodName })}
              </p>
              <p className="text-[17px] font-semibold tabular-nums">
                {money(view.total - selectedAmount)}
              </p>
            </div>
            <button
              type="button"
              className="rounded-full px-3 py-2 text-[15px] text-brand hover:bg-accent/60"
              onClick={() => setSelection(null)}
            >
              {'all' === period ? t('stats.clear') : t('stats.show_all', { period: periodName })}
            </button>
          </div>
        </Card>
      </>
    );

    const categories = view.sections.length ? (
      <>
        <SectionTitle
          sub={
            roomy ? `${periodName} · ${t('stats.expense_count', { count: view.count })}` : undefined
          }
        >
          {t('stats.by_category')}
        </SectionTitle>
        <Card>
          {view.sections.map(({ section, amount, count }, index) => (
            <Row
              key={section}
              first={0 === index}
              inset={64}
              onClick={() => toggleSection(section)}
              selected={'section' === selection?.kind && section === selection.section}
              className="py-[11px]"
            >
              <SectionTile section={section} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[17px]">{sectionLabel(section)}</span>
                  <span className="text-[17px] tabular-nums">{money(amount)}</span>
                </span>
                <span className="mt-1.5 flex items-center gap-2.5">
                  <span className="h-1 flex-1 overflow-hidden rounded-sm bg-muted">
                    <span
                      className="block h-full rounded-sm"
                      style={{
                        width: statsWidth(amount, view.total, 1),
                        background: sectionFill(section),
                      }}
                    />
                  </span>
                  <span className="w-32 whitespace-nowrap text-right text-[13px] tabular-nums text-muted-foreground">
                    {t('stats.count_percent', {
                      count,
                      percent: statsPercent(amount, view.total),
                    })}
                  </span>
                </span>
              </span>
            </Row>
          ))}
        </Card>
      </>
    ) : (
      <Footnote>{t('stats.nothing_spent')}</Footnote>
    );

    const alsoSpentKey = 'all' === period ? 'empty.spending_also_overall' : 'stats.also_spent';
    const otherCurrencies = view.otherCurrencies.length ? (
      <Footnote>
        {t(alsoSpentKey, {
          who: undefined === groupId || 'share' === shown ? 'you' : 'group',
          amounts: formatNames(
            view.otherCurrencies.map(({ currency: code, amount }) =>
              statsMoney(amount, code, locale),
            ),
            i18n.language,
          ),
          period: periodName,
        })}
      </Footnote>
    ) : null;

    const highlights =
      view.highlights && view.count && ('all' === period || 'year' === period || roomy) ? (
        <Highlights
          highlights={view.highlights}
          mode={shown}
          period={period}
          title={t('stats.highlights', {
            period: 'all' === period ? periodName.toLocaleLowerCase(locale) : periodName,
          })}
          money={money}
          locale={locale}
          inCard={roomy}
        />
      ) : null;
    const whoPaid = group?.members.length ? (
      <WhoPaid
        members={group.members}
        userId={userId}
        money={money}
        all={allMembers}
        onShowAll={() => setAllMembers(true)}
        variant={'compact' === arrangement ? 'hero' : 'wide' === arrangement ? 'card' : 'section'}
        periodName={periodName}
      />
    ) : null;
    const bills = group?.bills.length ? (
      <>
        <SectionTitle>{t('stats.biggest_bills')}</SectionTitle>
        <Card>
          {group.bills.map((expense, index) => (
            <Row
              key={expense.id}
              first={0 === index}
              inset={68}
              onClick={() => openExpense(expense)}
              className="py-2.5"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-muted text-muted-foreground">
                <CategoryIcon category={expense.category} className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[17px]">{expense.name}</span>
                <span className="block truncate text-[15px] text-muted-foreground">
                  {t('stats.paid_on', {
                    name: expense.payer
                      ? expense.payer.id === userId
                        ? t('stats.you')
                        : expense.payer.name ?? expense.payer.email ?? ''
                      : t('stats.several_people'),
                    date: statsShortDate(expense.day, locale),
                  })}
                </span>
              </span>
              <span className="text-[17px] tabular-nums">{money(expense.amount)}</span>
            </Row>
          ))}
        </Card>
      </>
    ) : null;
    const circles =
      !isGroupStats(stats) && stats.circles.length ? (
        <Circles
          circles={stats.circles}
          total={view.total}
          money={money}
          grid={'regular' === arrangement}
        />
      ) : null;

    const sides = { paddingLeft: layout.margin, paddingRight: layout.margin };

    const column = (columnWidth: number, children: ReactNode, className?: string) => (
      <div className={cn('min-w-0', className)} style={{ width: columnWidth }}>
        {children}
      </div>
    );

    if ('wide' === arrangement) {
      // The pulse and categories on the left; who paid and highlights, or what was tapped, on the
      // right. A year's pulse runs across both.
      const right = selection ? (
        selectionPane
      ) : group ? (
        'year' === period ? (
          <>
            {highlights}
            <div className="mt-5">{whoPaid}</div>
          </>
        ) : (
          <>
            {whoPaid}
            <div className="mt-5">{highlights}</div>
          </>
        )
      ) : (
        circles
      );
      return (
        <div style={sides}>
          {controls}
          {yearAcross ? <div className="mb-1">{pulse}</div> : null}
          <div className="flex items-start" style={{ gap: layout.gap }}>
            {column(
              layout.left,
              <>
                {yearAcross ? null : pulse}
                {categories}
                {otherCurrencies}
              </>,
            )}
            {column(
              layout.right,
              <>
                {right}
                {selection ? null : bills}
              </>,
              yearAcross ? 'pt-[22px]' : undefined,
            )}
          </div>
        </div>
      );
    }

    if ('split' === arrangement) {
      // Two equal panes and nothing across them, so a fold down the middle falls between them.
      return (
        <div className="flex items-start" style={{ ...sides, gap: layout.gap }}>
          {column(
            layout.left,
            <>
              {controls}
              <div className="mt-1">{pulse}</div>
            </>,
          )}
          {column(
            layout.right,
            selection ? (
              <div className="pt-2">{selectionPane}</div>
            ) : (
              <>
                {circles}
                {circles ? otherCurrencies : null}
                {categories}
                {circles ? null : otherCurrencies}
                {whoPaid}
                {highlights ? <div className="mt-5">{highlights}</div> : null}
                {bills}
              </>
            ),
          )}
        </div>
      );
    }

    if ('regular' === arrangement && !selection && group) {
      // The pulse across, then categories beside who paid.
      return (
        <div style={sides}>
          {controls}
          <div className="mt-1">{pulse}</div>
          <div className="flex items-start" style={{ gap: layout.gap }}>
            {column(
              layout.left,
              <>
                {categories}
                {otherCurrencies}
              </>,
            )}
            {column(
              layout.right,
              <>
                {whoPaid}
                {highlights ? <div className="mt-5">{highlights}</div> : null}
              </>,
            )}
          </div>
          {bills}
        </div>
      );
    }

    return (
      <div style={sides}>
        {controls}
        <div className="mt-1">{pulse}</div>
        {selection ? (
          inlineList
        ) : (
          <>
            {circles}
            {circles ? otherCurrencies : null}
            {categories}
            {circles ? null : otherCurrencies}
            {highlights ? <div className="mt-5">{highlights}</div> : null}
            {whoPaid}
            {bills}
          </>
        )}
      </div>
    );
  }
};

/** "October", "last week so far", "2025 so far". */
const compareLabel = (t: T, period: StatsPeriod, stats: Stats, locale?: string) => {
  if (!stats.compare) return '';
  if ('week' === period) {
    return t(stats.compare.partial ? 'stats.than_week_so_far' : 'stats.than_week_before');
  }
  const name =
    'month' === period
      ? statsMonthName(stats.compare.start, locale)
      : stats.compare.start.slice(0, 4);
  return t(stats.compare.partial ? 'stats.than_named_so_far' : 'stats.than_named', { name });
};

const driverLine = (
  t: T,
  period: StatsPeriod,
  change: NonNullable<View['change']>,
  driver: View['driver'],
  personal: boolean,
  { current, compareStart }: { current: boolean; compareStart: string },
  locale?: string,
) => {
  const section = t(`stats.section_lower.${change.section!}`);
  if (!driver) return t('stats.driver_section', { section });
  const name = personal && driver.groupName ? driver.groupName : driver.name;
  if (0n < change.delta) {
    return 'year' === period
      ? t('stats.driver_up_month', {
          section,
          name,
          month: statsMonthName(driver.day.slice(0, 7), locale),
        })
      : t('stats.driver_up_day', { section, name, date: statsShortDate(driver.day, locale) });
  }
  if ('week' === period) {
    return t('stats.driver_down_week', { section, name, current: current ? 'yes' : 'no' });
  }
  return t('stats.driver_down_named', {
    section,
    name,
    when: 'month' === period ? statsMonthName(compareStart, locale) : compareStart.slice(0, 4),
  });
};

const paidLine = (t: T, expense: StatsExpense, userId: number, money: Money) =>
  expense.payer
    ? expense.payer.id === userId
      ? t('stats.you_paid', { amount: money(expense.amount) })
      : t('stats.person_paid', {
          name: expense.payer.name ?? expense.payer.email ?? '',
          amount: money(expense.amount),
        })
    : t('stats.several_paid', { amount: money(expense.amount) });

const Highlights = ({
  highlights,
  mode,
  period,
  title,
  money,
  locale,
  inCard,
}: {
  highlights: NonNullable<View['highlights']>;
  mode: Mode;
  period: StatsPeriod;
  title: string;
  money: Money;
  locale?: string;
  inCard: boolean;
}) => {
  const { t } = useTranslation();
  const { busiest, biggest, mostCommon } = highlights;
  const year = 'year' === period;
  const busiestMonthKey = 'stats.busiest_month';
  const busiestDayKey = 'stats.busiest_day';
  const cells: [LucideIcon, string, string, string][] = [
    [
      CalendarDays,
      t(year ? busiestMonthKey : busiestDayKey),
      busiest
        ? year
          ? statsMonthName(busiest.key, locale)
          : statsBucketShortTitle(busiest.key, locale)
        : '—',
      busiest
        ? year
          ? t('stats.expense_count', { count: busiest.count })
          : `${t('stats.expense_count', { count: busiest.count })} · ${money(busiest.total)}`
        : '',
    ],
    [
      Package,
      t('stats.biggest_expense'),
      biggest ? money('share' === mode ? biggest.share : biggest.amount) : '—',
      biggest
        ? t('stats.name_date', { name: biggest.name, date: statsShortDate(biggest.day, locale) })
        : '',
    ],
    [
      mostCommon ? SECTION_ICONS[mostCommon.section] : Banknote,
      t('stats.most_common'),
      mostCommon ? t(`categories.${mostCommon.section}`) : '—',
      mostCommon
        ? t('stats.count_of_total', { count: mostCommon.count, total: highlights.count })
        : '',
    ],
    year
      ? [
          Receipt,
          t('stats.expenses'),
          String(highlights.count),
          null === highlights.perMonth
            ? ''
            : t('stats.per_month_count', { count: highlights.perMonth }),
        ]
      : [
          Receipt,
          t('stats.with_receipts'),
          String(highlights.withReceipts),
          t('stats.of_expenses', { count: highlights.count }),
        ],
  ];
  const grid = (
    <div className="grid grid-cols-2">
      {cells.map(([Icon, label, value, sub], index) => (
        <div
          key={label}
          className={cn(
            'relative min-w-0 px-4 pb-3.5 pt-[13px]',
            0 === index % 2 &&
              'after:absolute after:bottom-3 after:right-0 after:top-3 after:w-px after:bg-border',
            1 < index && 'before:absolute before:top-0 before:h-px before:bg-border',
            2 === index && 'before:left-4 before:right-0',
            3 === index && 'before:left-0 before:right-4',
          )}
        >
          <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <Icon className="h-[15px] w-[15px] shrink-0" strokeWidth={1.9} />
            <span className="truncate">{label}</span>
          </p>
          <p className="mt-1 truncate text-[17px] font-semibold tabular-nums">{value}</p>
          <p className="truncate text-[13px] text-muted-foreground">{sub}</p>
        </div>
      ))}
    </div>
  );
  if (inCard) {
    return (
      <Card>
        <h3 className="px-5 pb-1.5 pt-[18px] text-xl font-semibold tracking-tight">{title}</h3>
        <div className="px-1 pb-1">{grid}</div>
      </Card>
    );
  }
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <Card>{grid}</Card>
    </>
  );
};

const WhoPaid = ({
  members,
  userId,
  money,
  all,
  onShowAll,
  variant,
  periodName,
}: {
  members: GroupStats['members'];
  userId: number;
  money: Money;
  all: boolean;
  onShowAll: () => void;
  /** hero: phones; card: a wide page's right pane; section: beside the categories. */
  variant: 'hero' | 'card' | 'section';
  periodName: string;
}) => {
  const { t } = useTranslation();
  const inCard = 'card' === variant;
  // Beside the categories the column is narrow: "₹6,233.00 more".
  const short = 'section' === variant;
  const max = members.reduce(
    (largest, { paid, share }) => [paid, share, largest].reduce((a, b) => (a > b ? a : b)),
    1n,
  );
  const top = members.reduce<(typeof members)[number] | null>(
    (best, member) =>
      member.paid - member.share > 0n &&
      (!best || member.paid - member.share > best.paid - best.share)
        ? member
        : best,
    null,
  );
  const shownMembers = all ? members : members.slice(0, 8);
  const name = (user: Person) =>
    user.id === userId ? t('stats.you') : user.name ?? user.email ?? '';
  const rows = (
    <>
      {shownMembers.map(({ user, paid, share }, index) => {
        const diff = paid - share;
        return (
          <Row
            key={user.id}
            first={0 === index && !inCard}
            inset={inCard ? 72 : 68}
            className={cn('items-start', inCard ? 'px-5 py-3' : 'py-[13px]')}
          >
            <UserAvatar user={user} size={40} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-[17px]">{name(user)}</span>
                <span className="text-[17px] font-semibold tabular-nums">{money(paid)}</span>
              </span>
              <span className="mt-2 grid gap-1">
                <span className="block h-[5px]">
                  <span
                    className="block h-full rounded-full bg-foreground"
                    style={{ width: statsWidth(paid, max) }}
                  />
                </span>
                <span className="block h-[5px]">
                  <span
                    className="block h-full rounded-full bg-muted-foreground opacity-50"
                    style={{ width: statsWidth(share, max) }}
                  />
                </span>
              </span>
              <span className="mt-1.5 flex justify-between gap-2 text-[13px] tabular-nums text-muted-foreground">
                <span>{t('stats.share_amount', { amount: money(share) })}</span>
                <span>
                  {0n < diff
                    ? t(short ? 'stats.more_short' : 'stats.paid_more', { amount: money(diff) })
                    : 0n > diff
                      ? t(short ? 'stats.less_short' : 'stats.paid_less', { amount: money(-diff) })
                      : t('stats.paid_even')}
                </span>
              </span>
            </span>
          </Row>
        );
      })}
      {!all && members.length > shownMembers.length ? (
        <Row
          first={false}
          inset={16}
          onClick={onShowAll}
          className={cn('min-h-11 text-brand', inCard && 'px-5')}
        >
          {t('stats.show_everyone', { count: members.length })}
        </Row>
      ) : null}
    </>
  );
  const key = (
    <>
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-3.5 rounded-full bg-foreground" />
        {t('stats.paid')}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-3.5 rounded-full bg-muted-foreground opacity-50" />
        {t('stats.share')}
      </span>
    </>
  );

  if (inCard) {
    return (
      <Card>
        <div className="px-5 pb-1.5 pt-[18px]">
          <h3 className="text-xl font-semibold tracking-tight">{t('stats.who_paid')}</h3>
          <p className="text-[13px] text-muted-foreground">
            {t('stats.who_paid_period', { period: periodName })}
          </p>
        </div>
        {top ? (
          <div className="mx-5 mb-1.5 mt-2.5 flex items-center gap-3.5 rounded-2xl bg-muted/70 px-3.5 py-3">
            <UserAvatar user={top.user} size={40} />
            <p className="text-[15px]">
              <Trans
                i18nKey={top.user.id === userId ? 'stats.you_fronted_for' : 'stats.fronted_for'}
                values={{ name: firstName(top.user), amount: money(top.paid - top.share) }}
                components={{ strong: <strong className="font-semibold" /> }}
              />
            </p>
          </div>
        ) : null}
        {rows}
        <div className="flex gap-4 px-5 pb-4 pt-1 text-[13px] text-muted-foreground">
          {key}
          <span className="ml-auto">{t('stats.who_paid_short')}</span>
        </div>
      </Card>
    );
  }

  if ('section' === variant) {
    return (
      <>
        <SectionTitle
          sub={
            top
              ? top.user.id === userId
                ? t('stats.you_fronted_short', { amount: money(top.paid - top.share) })
                : t('stats.fronted_short', {
                    name: firstName(top.user),
                    amount: money(top.paid - top.share),
                  })
              : undefined
          }
        >
          {t('stats.who_paid')}
        </SectionTitle>
        <Card>{rows}</Card>
        <Footnote>{t('stats.who_paid_short')}</Footnote>
      </>
    );
  }

  return (
    <>
      <div className="px-1 pb-1 pt-[26px]">
        <h2 className="text-[22px] font-bold leading-7 tracking-tight">{t('stats.who_paid')}</h2>
      </div>
      <p className="px-1 text-[15px] leading-5 text-muted-foreground">{t('stats.who_paid_sub')}</p>
      {top ? (
        <Card className="mt-4">
          <div className="flex items-center gap-3.5 p-4">
            <span className="relative shrink-0">
              <UserAvatar user={top.user} size={56} />
              <span className="absolute -bottom-[3px] -right-[3px] grid h-[22px] w-[22px] place-items-center rounded-full bg-popover">
                <span className="grid h-[18px] w-[18px] place-items-center rounded-full bg-primary text-primary-foreground">
                  <Star className="h-[11px] w-[11px] fill-current" strokeWidth={0} />
                </span>
              </span>
            </span>
            <span className="min-w-0">
              <span className="block text-[17px] font-semibold">
                {top.user.id === userId
                  ? t('stats.you_fronted')
                  : t('stats.fronted', { name: firstName(top.user) })}
              </span>
              <span className="mt-0.5 block text-[22px] font-bold tabular-nums leading-7">
                {money(top.paid - top.share)}
              </span>
              <span className="block text-[15px] text-muted-foreground">
                {t('stats.fronted_sub')}
              </span>
            </span>
          </div>
        </Card>
      ) : null}
      <div className="flex gap-4 px-4 pb-2 pt-[18px] text-[13px] text-muted-foreground">{key}</div>
      <Card>{rows}</Card>
      <Footnote>{t('stats.who_paid_footnote')}</Footnote>
    </>
  );
};

const Circles = ({
  circles,
  total,
  money,
  grid,
}: {
  circles: PersonalStats['circles'];
  total: bigint;
  money: Money;
  /** Two tiles a row, ranked (wider pages). */
  grid: boolean;
}) => {
  const { t } = useTranslation();
  const max = circles[0]?.amount ?? 0n;
  const open = (circle: (typeof circles)[number]) =>
    circle.group
      ? () => void Router.push(`/groups/${circle.group!.id}`)
      : circle.friend
        ? () => void Router.push(`/balances/${circle.friend!.id}`)
        : undefined;
  const content = (circle: (typeof circles)[number], size: number) => (
    <>
      {circle.group ? (
        <GroupAvatar group={circle.group} size={size} />
      ) : (
        <UserAvatar user={circle.friend ?? { id: 0 }} size={size} />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[17px]">
            {circle.group?.name ??
              circle.friend?.name ??
              circle.friend?.email ??
              t('stats.several_friends')}
          </span>
          <span className={cn('text-[17px] tabular-nums', grid && 'font-semibold')}>
            {money(circle.amount)}
          </span>
        </span>
        <span className="mt-px flex justify-between text-[13px] text-muted-foreground">
          <span>
            {t(
              circle.group
                ? 'stats.circle_group'
                : circle.friend
                  ? 'stats.circle_friend'
                  : 'stats.circle_others',
              { count: circle.count },
            )}
          </span>
          {grid ? (
            <span className="tabular-nums">{statsPercent(circle.amount, total)}%</span>
          ) : null}
        </span>
        <span className="mt-[7px] flex h-1 gap-[1.5px]">
          {circle.sections.map(({ section, amount }) => (
            <span
              key={section}
              className="block h-full rounded-sm"
              style={{ width: statsWidth(amount, max, 0.8), background: sectionFill(section) }}
            />
          ))}
        </span>
      </span>
    </>
  );

  if (grid) {
    return (
      <>
        <SectionTitle>{t('stats.my_circles')}</SectionTitle>
        <div className="grid grid-cols-2 gap-3.5">
          {circles.map((circle, index) => {
            const onClick = open(circle);
            const Tag = onClick ? 'button' : 'div';
            return (
              <Tag
                key={circle.key}
                type={onClick ? 'button' : undefined}
                onClick={onClick}
                className={cn(
                  'flex items-center gap-3.5 rounded-[22px] bg-popover px-[18px] py-4 text-left',
                  onClick && 'transition-colors hover:bg-accent/60',
                )}
              >
                <span className="w-3.5 text-center text-[13px] tabular-nums text-muted-foreground opacity-60">
                  {index + 1}
                </span>
                {content(circle, 44)}
              </Tag>
            );
          })}
        </div>
      </>
    );
  }

  return (
    <>
      <SectionTitle>{t('stats.my_circles')}</SectionTitle>
      <Card>
        {circles.map((circle, index) => (
          <Row
            key={circle.key}
            first={0 === index}
            inset={68}
            className="py-[11px]"
            onClick={open(circle)}
          >
            {content(circle, 40)}
          </Row>
        ))}
      </Card>
    </>
  );
};
