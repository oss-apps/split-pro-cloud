import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { router } from 'expo-router';
import React, { useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { GroupStats, PersonalStats, StatsExpense } from '~/server/api/services/stats';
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

import { getDeviceTimeZone } from '@/components/add-expense/timeZone';
import { CategoryIcon } from '@/components/expense/categoryIcons';
import { useCurrentUser } from '@/components/expense/useCurrentUser';
import {
  Avatar,
  Button,
  EmptyState,
  Icon,
  type IconName,
  PopUpButton,
  Spinner,
  Text,
  icons,
} from '@/components/ui';
import { useSideInsets } from '@/components/ui/ScreenInsets';
import { getDeviceLocale } from '@/i18n';
import { api } from '@/lib/api';
import { haptics } from '@/lib/haptics';
import {
  categoryColors,
  colors,
  layout as tokens,
  radii,
  spacing,
  useCategoryPalette,
} from '@/theme/tokens';

import { ScrollEdge } from './ScrollEdge';
import { StatsChart } from './StatsChart';

/** One symbol per category group, as on the web. */
export const SECTION_ICONS: Record<StatsSection, IconName> = {
  food: { ios: 'fork.knife', android: 'restaurant' },
  travel: { ios: 'suitcase', android: 'luggage' },
  home: { ios: 'house', android: 'home' },
  utilities: { ios: 'bolt', android: 'bolt' },
  entertainment: { ios: 'ticket', android: 'local_activity' },
  life: { ios: 'leaf', android: 'eco' },
  general: { ios: 'banknote', android: 'payments' },
};

type Mode = 'spent' | 'share';
type Selection =
  { kind: 'bucket'; key: string } | { kind: 'section'; section: StatsSection } | null;
type Stats = GroupStats | PersonalStats;
type StatsView = NonNullable<Stats['share']>;
type Person = { id: number; name?: string | null; email?: string | null };
type Money = (amount: bigint) => string;

const isGroupStats = (stats: Stats): stats is GroupStats => 'members' in stats;
const firstName = (person: Person) =>
  (person.name ?? person.email ?? '').trim().split(/\s+/)[0] ?? '';
const joinNames = (names: string[], and: string) =>
  2 > names.length
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;

/**
 * Stats v2: a group's spending (`groupId`), or your share across groups and friends. One column on
 * phones; on iPad, the iPhone Duo's inner display and wide windows the cards sit in two panes. The
 * arrangement follows the width the screen has, so folding, rotating or resizing re-flows the
 * same state (period, currency, tapped bar).
 */
export const StatsScreen: React.FC<{
  groupId?: number;
  /** Archived groups are read-only: no Add expense on an empty screen. */
  archived?: boolean;
}> = ({ groupId, archived }) => {
  const { t } = useTranslation();
  const locale = getDeviceLocale();
  const timeZone = getDeviceTimeZone();
  const user = useCurrentUser();
  const palette = useCategoryPalette();
  const safeArea = useSafeAreaInsets();
  // Under a stack, `ScreenInsets` already pads the screen by its side insets.
  const insets = useSideInsets().padded ? { left: 0, right: 0 } : safeArea;
  const [frame, setFrame] = useState(0);
  const [period, setPeriodState] = useState<StatsPeriod>('month');
  const [date, setDateState] = useState<string>();
  const [currency, setCurrencyState] = useState<string>();
  const [mode, setModeState] = useState<Mode>('spent');
  const [selection, setSelection] = useState<Selection>(null);
  // A new period, currency or measure starts without a selection.
  const fresh =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setSelection(null);
      set(value);
    };
  const setPeriod = fresh(setPeriodState);
  const setDate = fresh(setDateState);
  const setCurrency = fresh(setCurrencyState);
  const setMode = fresh(setModeState);
  const [allMembers, setAllMembers] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Where the content starts on screen, below the transparent header: the scroll edge ends there.
  // Measured after iOS has applied the header inset; scrolling only moves the marker up, so the
  // largest value is the resting one. A new width (rotation, fold, resize) measures afresh.
  const [edge, setEdge] = useState({ width: 0, top: 0 });
  const marker = useRef<React.ComponentRef<typeof View>>(null);
  const measureOnce = () =>
    marker.current?.measureInWindow((_x: number, y: number) =>
      setEdge((current) =>
        current.width !== frame
          ? { width: frame, top: y }
          : y > current.top + 0.5
            ? { width: frame, top: y }
            : current,
      ),
    );
  // The inset can land a moment after layout (pushing the screen in), so measure again shortly.
  const measureEdge = () => {
    requestAnimationFrame(measureOnce);
    setTimeout(measureOnce, 300);
  };
  const edgeMarker = <View ref={marker} collapsable={false} onLayout={measureEdge} />;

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
  const view: StatsView | null | undefined = stats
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

  // Side bars (iPhone Duo, landscape) and the camera take the side safe areas.
  const width = Math.max(0, frame - insets.left - insets.right);
  const layout = statsLayout(width);
  const arrangement = layout.kind;
  const periodControl = (
    <SegmentedControl
      values={STATS_PERIODS.map((value) => t(`stats.${value}`))}
      style={'android' === Platform.OS && width < 360 ? styles.narrowPeriod : undefined}
      selectedIndex={STATS_PERIODS.indexOf(stats?.period ?? period)}
      tintColor={'android' === Platform.OS ? (colors.tintContainer as string) : undefined}
      onChange={({ nativeEvent }) => {
        const next = STATS_PERIODS[nativeEvent.selectedSegmentIndex];
        if (!next) return;
        setPeriod(next);
        if (stats && 'all' !== stats.period && 'all' !== next)
          setDate(stats.current ? undefined : stats.start);
      }}
    />
  );
  const onLayout = (next: number) => setFrame(Math.round(next));

  const body = (() => {
    if (!stats && query.isError) {
      return (
        <EmptyState id="spending-error" error={query.error} onAction={() => void query.refetch()} />
      );
    }
    if (!stats || !user) {
      return (
        <View style={styles.loading}>
          <Spinner />
        </View>
      );
    }
    if (!stats.currency || !view) {
      return (
        <>
          <View style={{ paddingHorizontal: layout.margin }}>
            {periodControl}
            {'all' === stats.period ? (
              <Text variant="title3" style={styles.allTime}>
                {t('stats.all_time')}
              </Text>
            ) : null}
          </View>
          <EmptyState
            id="spending-new"
            onAction={
              archived
                ? undefined
                : () =>
                    router.push(
                      groupId ? { pathname: '/add', params: { groupId: String(groupId) } } : '/add',
                    )
            }
          />
        </>
      );
    }
    return null;
  })();

  // The scroll view is the screen's root, like the app's other screens, so iOS treats it as the
  // navigation bar's content: content scrolling under the bar fades behind its scroll edge.
  if (!body && stats?.currency && view && user) {
    return (
      <>
        {renderStats(stats, view, user.id)}
        <ScrollEdge height={edge.width === frame ? edge.top : 0} />
      </>
    );
  }

  return (
    <View style={styles.screen} onLayout={({ nativeEvent }) => onLayout(nativeEvent.layout.width)}>
      {body}
    </View>
  );

  function renderStats(stats: Stats, view: StatsView, userId: number) {
    // While the next period loads, the previous one stays on screen: draw it as what it is.
    const period = stats.period;
    const stale = query.isPreviousData;
    const money: Money = (amount) => statsMoney(amount, stats.currency!, locale);
    const sectionLabel = (section: StatsSection) => t(`expense.categories.${section}`);
    const canGoBack = null !== stats.firstDay && stats.firstDay < stats.start;
    const go = (delta: number) => {
      if ('all' !== period) setDate(shiftDay(period, stats.start, delta));
    };
    const shareView = isGroupStats(stats) ? stats.share : null;
    const group = isGroupStats(stats) ? stats : null;
    // Two panes, with what was tapped in the right one.
    const wide = 'split' === arrangement || 'wide' === arrangement;
    const roomy = 'compact' !== arrangement;
    // The year on a wide screen: the summary beside a wide chart, across both panes.
    const yearAcross = 'wide' === arrangement && 'year' === period;
    const periodName =
      'all' === period
        ? t('stats.all_time')
        : statsPeriodName(period, stats.start, stats.today, locale);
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
      haptics.selection();
      setSelection((current) =>
        'section' === current?.kind && current.section === section
          ? null
          : { kind: 'section', section },
      );
    };
    const openExpense = (expense: StatsExpense) =>
      router.push({ pathname: '/expenses/[expenseId]', params: { expenseId: expense.id } });
    const onRefresh = () => {
      setRefreshing(true);
      void Promise.all([query.refetch(), selection ? list.refetch() : null]).finally(() =>
        setRefreshing(false),
      );
    };
    const countWithShare = (count: number, share: bigint | undefined) =>
      'spent' === shown && shareView
        ? t('stats.count_your_share', { count, amount: money(share ?? 0n) })
        : t('stats.expense_count', { count });

    const currencyPicker =
      1 < stats.currencies.length ? (
        <PopUpButton
          title={t('stats.currency')}
          value={
            <Text variant="subheadline" weight="semibold">
              {stats.currency}
            </Text>
          }
          actions={stats.currencies.map(({ currency: code }) => ({
            id: code,
            title: code,
            state: code === stats.currency ? 'on' : 'off',
          }))}
          onSelect={setCurrency}
        />
      ) : null;

    const stepper =
      'all' === period ? (
        <View
          style={[
            styles.stepper,
            styles.shrink,
            roomy && 'split' !== arrangement ? { marginLeft: 12 } : styles.stepperCompact,
          ]}
        >
          <Text
            variant="title3"
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={styles.allTime}
          >
            {statsSpanLabel(stats.start, stats.end, locale) ?? periodName}
          </Text>
        </View>
      ) : (
        <View style={[styles.stepper, roomy ? null : styles.stepperCompact]}>
          <Button
            size="icon"
            variant="plain"
            icon={icons.chevronLeft}
            accessibilityLabel={t('stats.previous')}
            disabled={!canGoBack}
            onPress={() => go(-1)}
          />
          <Text
            variant={roomy ? 'title2' : 'title3'}
            accessibilityRole="header"
            numberOfLines={1}
            style={roomy ? styles.shrink : null}
          >
            {statsPeriodLabel(period, stats.start, stats.today, locale)}
          </Text>
          <Button
            size="icon"
            variant="plain"
            icon={icons.chevronRight}
            accessibilityLabel={t('stats.next')}
            disabled={!stats.hasNext}
            onPress={() => go(1)}
          />
        </View>
      );
    const controls =
      roomy && 'split' !== arrangement ? (
        <View style={styles.controlsRow}>
          {stepper}
          <View style={styles.controlsRight}>
            {group ? null : currencyPicker}
            <View
              style={'wide' === arrangement ? styles.periodControl : styles.periodControlRegular}
            >
              {periodControl}
            </View>
          </View>
        </View>
      ) : (
        <>
          {periodControl}
          {stepper}
        </>
      );

    const modeToggle = group ? (
      <View style={styles.modeRow}>
        <View style={styles.mode}>
          <SegmentedControl
            values={[t('stats.group_spent'), t('stats.your_share')]}
            selectedIndex={'spent' === mode ? 0 : 1}
            tintColor={'android' === Platform.OS ? (colors.tintContainer as string) : undefined}
            onChange={({ nativeEvent }) =>
              setMode(0 === nativeEvent.selectedSegmentIndex ? 'spent' : 'share')
            }
          />
        </View>
        {currencyPicker}
      </View>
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

    // Your share's currency sits by the total on phones and in the left pane of two equal ones.
    const headlinePicker = !group && ('compact' === arrangement || 'split' === arrangement);
    const unit = bucketUnit(view.buckets[0]?.key ?? '');
    // The headline: the period's total, or what was tapped (phones; wide shows it in its pane).
    const inlineSelection = !wide && (selectedBucket ?? selectedSection);
    const headline = inlineSelection ? (
      <>
        <View style={[styles.totalRow, styles.top]}>
          <Text variant="subheadline" weight="semibold" color="secondaryLabel" style={styles.fill}>
            {selectedTitle}
          </Text>
          {group ? null : currencyPicker}
        </View>
        <Text variant="largeTitle" tabular adjustsFontSizeToFit numberOfLines={1}>
          {money(selectedAmount)}
        </Text>
        <Text variant="subheadline" color="secondaryLabel" style={styles.sub}>
          {countWithShare(selectedCount, selectedShare)}
        </Text>
      </>
    ) : (
      <>
        <View style={[styles.totalRow, group ? styles.top : null]}>
          <Text
            variant="largeTitle"
            tabular
            adjustsFontSizeToFit
            numberOfLines={1}
            style={styles.fill}
          >
            {money(view.total)}
          </Text>
          {headlinePicker ? currencyPicker : null}
        </View>
        {null !== view.average ? (
          <Text variant="subheadline" color="secondaryLabel" style={styles.sub}>
            {'year' === unit
              ? `${money(view.average)} / ${t('stats.year').toLocaleLowerCase(locale)}`
              : t('month' === unit ? 'stats.per_month' : 'stats.per_day', {
                  amount: money(view.average),
                })}
            {roomy ? ` · ${t('stats.expense_count', { count: view.count })}` : ''}
          </Text>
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
      <View style={styles.chart}>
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
          sectionLabel={roomy ? sectionLabel : undefined}
        />
        {averageNote && !inlineSelection ? (
          <Text variant="footnote" style={styles.note}>
            {averageNote}
          </Text>
        ) : null}
      </View>
    );

    const legendSections = roomy ? view.sections : view.sections.slice(0, 3);
    // As many columns as fit amounts like ₹24,165.00 (about 112pt each), three to five.
    const cardWidth = (wide ? layout.left : width - 2 * layout.margin) - 32;
    const legendColumns = roomy
      ? Math.min(Math.max(Math.floor(cardWidth / 112), 3), 5, Math.max(legendSections.length, 3))
      : 3;
    const legend = (
      <View style={styles.legend}>
        {legendSections.map(({ section, amount }) => (
          <Pressable
            key={section}
            style={[styles.legendItem, { width: `${100 / legendColumns}%` }]}
            accessibilityRole="button"
            accessibilityState={{
              selected: 'section' === selection?.kind && section === selection.section,
            }}
            onPress={() => toggleSection(section)}
          >
            <View style={styles.legendLabel}>
              <View style={[styles.dot, { backgroundColor: categoryColors[section] }]} />
              <Text variant="footnote" numberOfLines={1} style={styles.shrink}>
                {sectionLabel(section)}
              </Text>
            </View>
            <Text
              variant={roomy ? 'callout' : 'subheadline'}
              weight="semibold"
              tabular
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {money(amount)}
            </Text>
          </Pressable>
        ))}
      </View>
    );

    const change = view.change;
    const changeLine =
      change && !inlineSelection ? (
        <View style={styles.change}>
          <View style={styles.changeIcon}>
            <Icon
              name={
                0n < change.delta
                  ? { ios: 'arrow.up.right', android: 'north_east' }
                  : 0n > change.delta
                    ? { ios: 'arrow.down.right', android: 'south_east' }
                    : icons.arrowRight
              }
              size={14}
              weight="semibold"
              color={colors.secondaryLabel}
            />
          </View>
          <View style={styles.fill}>
            <Text variant="subheadline">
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
                  than: thanLabel(stats),
                }}
                components={{ strong: <Text variant="subheadline" weight="semibold" tabular /> }}
              />
            </Text>
            {change.section ? (
              <Text variant="footnote">{driverLine(stats, view, change.section)}</Text>
            ) : null}
          </View>
        </View>
      ) : null;

    // The year on a wide screen: the summary beside a wide chart.
    const yearSummary = (
      <View style={styles.yearSummary}>
        {modeToggle}
        {headline}
        <View style={styles.yearSections}>
          {view.sections.map(({ section, amount }) => (
            <Pressable
              key={section}
              style={styles.line}
              accessibilityRole="button"
              onPress={() => toggleSection(section)}
            >
              <View style={styles.legendLabel}>
                <View style={[styles.dot, { backgroundColor: categoryColors[section] }]} />
                <Text variant="subheadline" color="secondaryLabel">
                  {sectionLabel(section)}
                </Text>
              </View>
              <Text variant="callout" weight="semibold" tabular>
                {money(amount)}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
    const pulse = yearAcross ? (
      <Card style={query.isPreviousData ? styles.stale : null}>
        <View style={styles.yearPulse}>
          {yearSummary}
          <View style={styles.fill}>{chart}</View>
        </View>
        {changeLine}
      </Card>
    ) : (
      <Card style={query.isPreviousData ? styles.stale : null}>
        <View style={[styles.cardBody, group ? styles.cardBodyGroup : null]}>
          {modeToggle}
          {headline}
          {chart}
          {legend}
        </View>
        {changeLine}
      </Card>
    );

    const expenseRows = list.data?.expenses.map((expense, index) => (
      <Row
        key={expense.id}
        first={0 === index}
        inset={wide ? spacing[5] : 56}
        onPress={() => openExpense(expense)}
        accessory
        padded={wide}
      >
        {wide ? (
          <View style={styles.billIcon}>
            <CategoryIcon category={expense.category} color={colors.secondaryLabel} size={20} />
          </View>
        ) : (
          <View style={styles.plainIcon}>
            <CategoryIcon category={expense.category} color={colors.secondaryLabel} size={20} />
          </View>
        )}
        <View style={styles.fill}>
          <View style={styles.nameRow}>
            <Text numberOfLines={1} style={styles.shrink}>
              {expense.name}
            </Text>
            {expense.hasReceipt ? (
              <Icon
                name={icons.receipt}
                size={13}
                color={colors.secondaryLabel}
                accessibilityLabel={t('stats.has_receipt')}
              />
            ) : null}
          </View>
          <Text variant="subheadline" color="secondaryLabel" numberOfLines={2}>
            {paidLine(expense, userId, money)}
            {undefined === groupId && expense.groupName ? ` · ${expense.groupName}` : ''}
          </Text>
        </View>
        <View style={styles.right}>
          <Text variant="footnote">{t('stats.your_share')}</Text>
          <Text weight="semibold" tabular>
            {money(expense.share)}
          </Text>
        </View>
      </Row>
    ));
    const equalSplit = list.data?.equalSplit
      ? t('stats.split_equally', {
          names: joinNames(
            list.data.equalSplit.map((person) =>
              person.id === userId ? t('stats.you_lower') : firstName(person),
            ),
            t('stats.and'),
          ),
        })
      : null;
    const listState =
      list.isError && !list.data ? (
        <View style={styles.listError}>
          <Text variant="footnote">{t('stats.list_failed')}</Text>
          <Button
            variant="plain"
            title={t('stats.try_again')}
            onPress={() => void list.refetch()}
          />
        </View>
      ) : !list.data ? (
        <View style={styles.listLoading}>
          <Spinner />
        </View>
      ) : !list.data.expenses.length ? (
        <Footnote>{t('stats.nothing_here')}</Footnote>
      ) : null;

    const inlineList = (
      <>
        <View style={styles.titleRow}>
          <Text variant="title3" accessibilityRole="header" style={styles.fill} numberOfLines={1}>
            {selectedBucket
              ? statsBucketShort(period, selectedBucket.key, locale)
              : selectedSection
                ? sectionLabel(selectedSection.section)
                : ''}
          </Text>
          <Button variant="plain" title={t('stats.clear')} onPress={() => setSelection(null)} />
        </View>
        {listState ?? (
          <>
            <Card>{expenseRows}</Card>
            {equalSplit ? <Footnote>{equalSplit}</Footnote> : null}
            {list.data?.truncated ? <Footnote>{t('stats.list_truncated')}</Footnote> : null}
          </>
        )}
      </>
    );

    // Wide: what was tapped, in the right pane.
    const selectionPane = (
      <>
        <Card>
          <View style={styles.paneHeader}>
            <View style={styles.fill}>
              <Text variant="title3" accessibilityRole="header" numberOfLines={1}>
                {selectedTitle}
              </Text>
              <Text variant="footnote">
                {selectedBucket ? t('stats.tapped_bar') : t('stats.tapped_category')}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('stats.clear')}
              onPress={() => setSelection(null)}
              style={styles.close}
            >
              <Icon name={icons.close} size={12} weight="bold" color={colors.secondaryLabel} />
            </Pressable>
          </View>
          <View style={styles.paneBody}>
            <Text variant="title1" tabular>
              {money(selectedAmount)}
            </Text>
            <Text variant="subheadline" color="secondaryLabel">
              {countWithShare(selectedCount, selectedShare)} ·{' '}
              {t('stats.percent_of', {
                percent: statsPercent(selectedAmount, view.total),
                period: periodName,
              })}
            </Text>
            <View style={styles.paneTrack}>
              {(
                selectedBucket?.sections ??
                (selectedSection
                  ? [{ section: selectedSection.section, amount: selectedSection.amount }]
                  : [])
              ).map(({ section, amount }) => (
                <View
                  key={section}
                  style={{
                    width: statsWidth(amount, selectedAmount),
                    backgroundColor: palette[section],
                  }}
                />
              ))}
            </View>
          </View>
          {listState ?? (
            <>
              <View style={styles.paneRows}>{expenseRows}</View>
              {(equalSplit ?? list.data?.truncated) ? (
                <Text variant="footnote" style={styles.paneFootnote}>
                  {[equalSplit, list.data?.truncated ? t('stats.list_truncated') : null]
                    .filter(Boolean)
                    .join(' ')}
                </Text>
              ) : null}
            </>
          )}
        </Card>
        <Card style={styles.paneGap}>
          <View style={styles.rest}>
            <View style={styles.fill}>
              <Text variant="footnote">{t('stats.rest_of', { period: periodName })}</Text>
              <Text variant="headline" tabular>
                {money(view.total - selectedAmount)}
              </Text>
            </View>
            <Button
              variant="plain"
              title={
                'all' === period ? t('stats.clear') : t('stats.show_all', { period: periodName })
              }
              onPress={() => setSelection(null)}
            />
          </View>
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
              onPress={() => toggleSection(section)}
              selected={'section' === selection?.kind && section === selection.section}
            >
              <View style={styles.tile}>
                <View
                  style={[
                    StyleSheet.absoluteFill,
                    { backgroundColor: palette[section], opacity: 0.16 },
                  ]}
                />
                <Icon name={SECTION_ICONS[section]} size={18} color={categoryColors[section]} />
              </View>
              <View style={styles.fill}>
                <View style={styles.line}>
                  <Text numberOfLines={1} style={styles.shrink}>
                    {sectionLabel(section)}
                  </Text>
                  <Text tabular>{money(amount)}</Text>
                </View>
                <View style={styles.barRow}>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.bar,
                        {
                          width: statsWidth(amount, view.total, 1),
                          backgroundColor: categoryColors[section],
                        },
                      ]}
                    />
                  </View>
                  <Text variant="footnote" tabular numberOfLines={1} style={styles.count}>
                    {t('stats.count_percent', {
                      count,
                      percent: statsPercent(amount, view.total),
                    })}
                  </Text>
                </View>
              </View>
            </Row>
          ))}
        </Card>
      </>
    ) : (
      <Footnote>{t('stats.nothing_spent')}</Footnote>
    );

    const alsoSpentKey = 'all' === period ? 'stats.also_spent_overall' : 'stats.also_spent';
    const otherCurrencies = view.otherCurrencies.length ? (
      <Footnote>
        {t(alsoSpentKey, {
          context: undefined === groupId || 'share' === shown ? 'you' : 'group',
          amounts: joinNames(
            view.otherCurrencies.map(({ currency: code, amount }) =>
              statsMoney(amount, code, locale),
            ),
            t('stats.and'),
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
              onPress={() => openExpense(expense)}
            >
              <View style={styles.billIcon}>
                <CategoryIcon category={expense.category} color={colors.secondaryLabel} size={20} />
              </View>
              <View style={styles.fill}>
                <Text numberOfLines={1}>{expense.name}</Text>
                <Text variant="subheadline" color="secondaryLabel" numberOfLines={1}>
                  {t('stats.paid_on', {
                    name: expense.payer
                      ? expense.payer.id === userId
                        ? t('stats.you')
                        : (expense.payer.name ?? expense.payer.email ?? '')
                      : t('stats.several_people'),
                    date: statsShortDate(expense.day, locale),
                  })}
                </Text>
              </View>
              <Text tabular>{money(expense.amount)}</Text>
            </Row>
          ))}
        </Card>
      </>
    ) : null;
    const circles = isGroupStats(stats) ? null : stats.circles.length ? (
      <Circles
        circles={stats.circles}
        total={view.total}
        money={money}
        palette={palette}
        grid={'regular' === arrangement}
      />
    ) : null;

    const scrollProps = {
      style: styles.screen,
      onLayout: ({ nativeEvent }: { nativeEvent: { layout: { width: number } } }) => {
        onLayout(nativeEvent.layout.width);
        measureEdge();
      },
      onContentSizeChange: measureEdge,
      contentInsetAdjustmentBehavior: 'automatic' as const,
      refreshControl: <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />,
    };
    const sides = {
      paddingLeft: insets.left + layout.margin,
      paddingRight: insets.right + layout.margin,
    };

    const column = (width: number, children: React.ReactNode, style?: object | null) => (
      <View style={[{ width }, style]}>{children}</View>
    );

    if ('wide' === arrangement) {
      // iPad in landscape: the pulse and categories on the left; who paid and highlights, or what
      // was tapped, on the right. A year's pulse runs across both.
      const right = selection ? (
        selectionPane
      ) : group ? (
        'year' === period ? (
          <>
            {highlights}
            <View style={styles.paneGap}>{whoPaid}</View>
          </>
        ) : (
          <>
            {whoPaid}
            <View style={styles.paneGap}>{highlights}</View>
          </>
        )
      ) : (
        circles
      );
      return (
        <ScrollView {...scrollProps} contentContainerStyle={[styles.content, sides]}>
          {edgeMarker}
          {controls}
          {yearAcross ? <View style={styles.yearRow}>{pulse}</View> : null}
          <View style={[styles.columns, { gap: layout.gap }]}>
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
              yearAcross ? styles.yearRight : null,
            )}
          </View>
        </ScrollView>
      );
    }

    if ('split' === arrangement) {
      // Two equal panes and nothing across them, so a fold down the middle falls between them.
      return (
        <ScrollView {...scrollProps} contentContainerStyle={[styles.content, sides]}>
          {edgeMarker}
          <View style={[styles.columns, { gap: layout.gap }]}>
            {column(
              layout.left,
              <>
                {controls}
                <View style={styles.pulseGap}>{pulse}</View>
              </>,
            )}
            {column(
              layout.right,
              selection ? (
                <View style={styles.splitRight}>{selectionPane}</View>
              ) : (
                <>
                  {circles}
                  {circles ? otherCurrencies : null}
                  {categories}
                  {circles ? null : otherCurrencies}
                  {whoPaid}
                  {highlights ? <View style={styles.paneGap}>{highlights}</View> : null}
                  {bills}
                </>
              ),
            )}
          </View>
        </ScrollView>
      );
    }

    if ('regular' === arrangement && !selection && group) {
      // The pulse across, then categories beside who paid.
      return (
        <ScrollView {...scrollProps} contentContainerStyle={[styles.content, sides]}>
          {edgeMarker}
          {controls}
          <View style={styles.pulseGap}>{pulse}</View>
          <View style={[styles.columns, { gap: layout.gap }]}>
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
                {highlights ? <View style={styles.paneGap}>{highlights}</View> : null}
              </>,
            )}
          </View>
          {bills}
        </ScrollView>
      );
    }

    return (
      <ScrollView {...scrollProps} contentContainerStyle={[styles.content, sides]}>
        {edgeMarker}
        {controls}
        <View style={styles.pulseGap}>{pulse}</View>
        {selection ? (
          inlineList
        ) : (
          <>
            {circles}
            {circles ? otherCurrencies : null}
            {categories}
            {circles ? null : otherCurrencies}
            {highlights ? <View style={styles.paneGap}>{highlights}</View> : null}
            {whoPaid}
            {bills}
          </>
        )}
      </ScrollView>
    );
  }

  function thanLabel(stats: Stats) {
    if (!stats.compare) return '';
    const { period } = stats;
    if ('week' === period) {
      return t(stats.compare.partial ? 'stats.than_week_so_far' : 'stats.than_week_before');
    }
    const name =
      'month' === period
        ? statsMonthName(stats.compare.start, locale)
        : stats.compare.start.slice(0, 4);
    return t(stats.compare.partial ? 'stats.than_named_so_far' : 'stats.than_named', { name });
  }

  function driverLine(stats: Stats, view: StatsView, sectionKey: StatsSection) {
    if (!stats.compare) return '';
    const { period } = stats;
    const section = t(`stats.section_lower.${sectionKey}`);
    const driver = view.driver;
    const change = view.change!;
    if (!driver) return t('stats.driver_section', { section });
    const name = undefined === groupId && driver.groupName ? driver.groupName : driver.name;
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
      return t(stats.current ? 'stats.driver_down_last_week' : 'stats.driver_down_week_before', {
        section,
        name,
      });
    }
    return t('stats.driver_down_named', {
      section,
      name,
      when:
        'month' === period
          ? statsMonthName(stats.compare.start, locale)
          : stats.compare.start.slice(0, 4),
    });
  }

  function paidLine(expense: StatsExpense, userId: number, money: Money) {
    if (!expense.payer) return t('stats.several_paid', { amount: money(expense.amount) });
    if (expense.payer.id === userId) return t('stats.you_paid', { amount: money(expense.amount) });
    return t('stats.person_paid', {
      name: expense.payer.name ?? expense.payer.email ?? '',
      amount: money(expense.amount),
    });
  }
};

const Card: React.FC<{ children: React.ReactNode; style?: object | null }> = ({
  children,
  style,
}) => <View style={[styles.card, style]}>{children}</View>;

const SectionTitle: React.FC<{ children: string; large?: boolean; sub?: string }> = ({
  children,
  large,
  sub,
}) => (
  <View style={styles.sectionTitle}>
    <Text variant={large ? 'title2' : 'title3'} accessibilityRole="header">
      {children}
    </Text>
    {sub ? <Text variant="footnote">{sub}</Text> : null}
  </View>
);

const Footnote: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Text variant="footnote" style={styles.footnote}>
    {children}
  </Text>
);

/** A row in a card: hairline above (from `inset`), highlight while pressed, chevron if it opens. */
const Row: React.FC<{
  children: React.ReactNode;
  first: boolean;
  inset: number;
  onPress?: () => void;
  accessory?: boolean;
  align?: 'center' | 'flex-start';
  padded?: boolean;
  selected?: boolean;
}> = ({ children, first, inset, onPress, accessory, align = 'center', padded, selected }) => (
  <Pressable
    disabled={!onPress}
    onPress={onPress}
    accessibilityRole={onPress ? 'button' : undefined}
    accessibilityState={undefined === selected ? undefined : { selected }}
    android_ripple={onPress ? { color: colors.highlight } : undefined}
    style={({ pressed, hovered }) => [
      styles.row,
      padded ? styles.rowPadded : null,
      { alignItems: align },
      (pressed || hovered) && 'ios' === Platform.OS ? { backgroundColor: colors.highlight } : null,
      selected ? { backgroundColor: colors.highlight } : null,
    ]}
  >
    {first ? null : <View style={[styles.divider, { left: inset }]} />}
    {children}
    {accessory && 'ios' === Platform.OS ? (
      <Icon name={icons.chevronRight} size={13} weight="semibold" color={colors.tertiaryLabel} />
    ) : null}
  </Pressable>
);

const Highlights: React.FC<{
  highlights: NonNullable<StatsView['highlights']>;
  mode: Mode;
  period: StatsPeriod;
  title: string;
  money: Money;
  locale?: string;
  inCard: boolean;
}> = ({ highlights, mode, period, title, money, locale, inCard }) => {
  const { t } = useTranslation();
  const { busiest, biggest, mostCommon } = highlights;
  const year = 'year' === period;
  const cells: [IconName, string, string, string][] = [
    [
      icons.calendar,
      t(year ? 'stats.busiest_month' : 'stats.busiest_day'),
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
      { ios: 'shippingbox', android: 'inventory_2' },
      t('stats.biggest_expense'),
      biggest ? money('share' === mode ? biggest.share : biggest.amount) : '—',
      biggest
        ? t('stats.name_date', { name: biggest.name, date: statsShortDate(biggest.day, locale) })
        : '',
    ],
    [
      mostCommon ? SECTION_ICONS[mostCommon.section] : icons.money,
      t('stats.most_common'),
      mostCommon ? t(`expense.categories.${mostCommon.section}`) : '—',
      mostCommon
        ? t('stats.count_of_total', { count: mostCommon.count, total: highlights.count })
        : '',
    ],
    year
      ? [
          icons.receipt,
          t('stats.expenses'),
          String(highlights.count),
          null === highlights.perMonth
            ? ''
            : t('stats.per_month_count', { count: highlights.perMonth }),
        ]
      : [
          icons.receipt,
          t('stats.with_receipts'),
          String(highlights.withReceipts),
          t('stats.of_expenses', { count: highlights.count }),
        ],
  ];
  const grid = (
    <View style={styles.grid}>
      {cells.map(([icon, label, value, sub], index) => (
        <View key={label} style={styles.cell}>
          {1 < index ? (
            <View
              style={[
                styles.gridLine,
                2 === index ? { left: spacing[4], right: 0 } : { left: 0, right: spacing[4] },
              ]}
            />
          ) : null}
          {0 === index % 2 ? <View style={styles.gridDivider} /> : null}
          <View style={styles.cellLabel}>
            <Icon name={icon} size={13} color={colors.secondaryLabel} />
            <Text variant="footnote" numberOfLines={1} style={styles.shrink}>
              {label}
            </Text>
          </View>
          <Text variant="headline" tabular numberOfLines={1} style={styles.cellValue}>
            {value}
          </Text>
          <Text variant="footnote" numberOfLines={1}>
            {sub}
          </Text>
        </View>
      ))}
    </View>
  );
  if (inCard) {
    return (
      <Card style={styles.sectionCard}>
        <Text variant="title3" accessibilityRole="header" style={styles.cardTitle}>
          {title}
        </Text>
        {grid}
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

const WhoPaid: React.FC<{
  members: GroupStats['members'];
  userId: number;
  money: Money;
  all: boolean;
  onShowAll: () => void;
  /** hero: phones; card: iPad's right pane; section: beside the categories (iPhone Duo). */
  variant: 'hero' | 'card' | 'section';
  periodName: string;
}> = ({ members, userId, money, all, onShowAll, variant, periodName }) => {
  const inCard = 'card' === variant;
  // Beside the categories the column is narrow: "₹6,233.00 more".
  const short = 'section' === variant;
  const { t } = useTranslation();
  const max = members.reduce(
    (largest, { paid, share }) => [paid, share, largest].reduce((a, b) => (a > b ? a : b)),
    1n,
  );
  const top = members.reduce<(typeof members)[number] | null>(
    (best, member) =>
      0n < member.paid - member.share &&
      (!best || member.paid - member.share > best.paid - best.share)
        ? member
        : best,
    null,
  );
  const shownMembers = all ? members : members.slice(0, 8);
  const name = (person: Person) =>
    person.id === userId ? t('stats.you') : (person.name ?? person.email ?? '');
  const rows = (
    <>
      {shownMembers.map(({ user, paid, share }, index) => {
        const diff = paid - share;
        return (
          <Row
            key={user.id}
            first={0 === index && !inCard}
            inset={inCard ? 72 : 68}
            align="flex-start"
            padded={inCard}
          >
            <Avatar id={user.id} name={user.name} email={user.email} image={user.image} size={40} />
            <View style={styles.fill}>
              <View style={styles.line}>
                <Text numberOfLines={1} style={styles.shrink}>
                  {name(user)}
                </Text>
                <Text weight="semibold" tabular>
                  {money(paid)}
                </Text>
              </View>
              <View style={styles.pair}>
                <View
                  style={[
                    styles.pairBar,
                    { width: statsWidth(paid, max), backgroundColor: colors.label },
                  ]}
                />
                <View
                  style={[
                    styles.pairBar,
                    { width: statsWidth(share, max), backgroundColor: colors.tertiaryLabel },
                  ]}
                />
              </View>
              <View style={styles.line}>
                <Text variant="footnote" tabular>
                  {t('stats.share_amount', { amount: money(share) })}
                </Text>
                <Text variant="footnote" tabular>
                  {0n < diff
                    ? t(short ? 'stats.more_short' : 'stats.paid_more', { amount: money(diff) })
                    : 0n > diff
                      ? t(short ? 'stats.less_short' : 'stats.paid_less', { amount: money(-diff) })
                      : t('stats.paid_even')}
                </Text>
              </View>
            </View>
          </Row>
        );
      })}
      {!all && members.length > shownMembers.length ? (
        <Row first={false} inset={spacing[4]} onPress={onShowAll} padded={inCard}>
          <Text color="tint">{t('stats.show_everyone', { count: members.length })}</Text>
        </Row>
      ) : null}
    </>
  );
  const key = (
    <>
      <View style={styles.keyItem}>
        <View style={[styles.keySwatch, { backgroundColor: colors.label }]} />
        <Text variant="footnote">{t('stats.paid')}</Text>
      </View>
      <View style={styles.keyItem}>
        <View style={[styles.keySwatch, { backgroundColor: colors.tertiaryLabel }]} />
        <Text variant="footnote">{t('stats.share')}</Text>
      </View>
    </>
  );

  if (inCard) {
    return (
      <Card style={styles.sectionCard}>
        <View style={styles.cardTitle}>
          <Text variant="title3" accessibilityRole="header">
            {t('stats.who_paid')}
          </Text>
          <Text variant="footnote">{t('stats.who_paid_period', { period: periodName })}</Text>
        </View>
        {top ? (
          <View style={styles.heroInline}>
            <Avatar
              id={top.user.id}
              name={top.user.name}
              email={top.user.email}
              image={top.user.image}
              size={40}
            />
            <Text variant="subheadline" style={styles.fill}>
              <Trans
                i18nKey={top.user.id === userId ? 'stats.you_fronted_for' : 'stats.fronted_for'}
                values={{ name: firstName(top.user), amount: money(top.paid - top.share) }}
                components={{ strong: <Text variant="subheadline" weight="semibold" /> }}
              />
            </Text>
          </View>
        ) : null}
        {rows}
        <View style={styles.keyFooter}>
          {key}
          <Text variant="footnote" style={styles.keyNote}>
            {t('stats.who_paid_short')}
          </Text>
        </View>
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
      <SectionTitle large>{t('stats.who_paid')}</SectionTitle>
      <Text variant="subheadline" color="secondaryLabel" style={styles.lede}>
        {t('stats.who_paid_sub')}
      </Text>
      {top ? (
        <Card style={styles.heroCard}>
          <View style={styles.hero}>
            <View>
              <Avatar
                id={top.user.id}
                name={top.user.name}
                email={top.user.email}
                image={top.user.image}
                size={56}
              />
              <View style={styles.badge}>
                <View style={styles.badgeInner}>
                  <Icon name={icons.star} size={10} color={colors.onTint} />
                </View>
              </View>
            </View>
            <View style={styles.fill}>
              <Text variant="headline">
                {top.user.id === userId
                  ? t('stats.you_fronted')
                  : t('stats.fronted', { name: firstName(top.user) })}
              </Text>
              <Text variant="title2" tabular>
                {money(top.paid - top.share)}
              </Text>
              <Text variant="subheadline" color="secondaryLabel">
                {t('stats.fronted_sub')}
              </Text>
            </View>
          </View>
        </Card>
      ) : null}
      <View style={styles.key}>{key}</View>
      <Card>{rows}</Card>
      <Footnote>{t('stats.who_paid_footnote')}</Footnote>
    </>
  );
};

const Circles: React.FC<{
  circles: PersonalStats['circles'];
  total: bigint;
  money: Money;
  palette: Record<StatsSection, string>;
  /** Two tiles a row, ranked (wider screens). */
  grid: boolean;
}> = ({ circles, total, money, palette, grid }) => {
  const { t } = useTranslation();
  const max = circles[0]?.amount ?? 0n;
  const open = (circle: (typeof circles)[number]) =>
    circle.group
      ? () =>
          router.push({
            pathname: '/groups/[groupId]',
            params: { groupId: String(circle.group!.id) },
          })
      : circle.friend
        ? () =>
            router.push({
              pathname: '/balances/[friendId]',
              params: { friendId: String(circle.friend!.id) },
            })
        : undefined;
  const content = (circle: (typeof circles)[number], size: number) => (
    <>
      {circle.group ? (
        <Avatar
          id={circle.group.id}
          name={circle.group.name}
          artKey={circle.group.artKey}
          image={circle.group.image}
          group
          size={size}
        />
      ) : (
        <Avatar
          id={circle.friend?.id ?? 0}
          name={circle.friend?.name}
          email={circle.friend?.email}
          image={circle.friend?.image}
          size={size}
        />
      )}
      <View style={styles.fill}>
        <View style={styles.line}>
          <Text numberOfLines={1} style={styles.shrink}>
            {circle.group?.name ??
              circle.friend?.name ??
              circle.friend?.email ??
              t('stats.several_friends')}
          </Text>
          <Text tabular weight={grid ? 'semibold' : undefined}>
            {money(circle.amount)}
          </Text>
        </View>
        <View style={styles.line}>
          <Text variant="footnote">
            {t(
              circle.group
                ? 'stats.circle_group'
                : circle.friend
                  ? 'stats.circle_friend'
                  : 'stats.circle_others',
              { count: circle.count },
            )}
          </Text>
          {grid ? (
            <Text variant="footnote" tabular>
              {statsPercent(circle.amount, total)}%
            </Text>
          ) : null}
        </View>
        <View style={styles.circleBar}>
          {circle.sections.map(({ section, amount }) => (
            <View
              key={section}
              style={[
                styles.circleSegment,
                { width: statsWidth(amount, max, 0.8), backgroundColor: palette[section] },
              ]}
            />
          ))}
        </View>
      </View>
    </>
  );

  if (grid) {
    return (
      <>
        <SectionTitle>{t('stats.my_circles')}</SectionTitle>
        <View style={styles.tiles}>
          {circles.map((circle, index) => (
            <Pressable
              key={circle.key}
              onPress={open(circle)}
              disabled={!open(circle)}
              accessibilityRole={open(circle) ? 'button' : undefined}
              style={({ pressed, hovered }) => [
                styles.tileCard,
                open(circle) && (pressed || hovered) ? { backgroundColor: colors.highlight } : null,
              ]}
            >
              <Text variant="footnote" color="tertiaryLabel" tabular style={styles.rank}>
                {index + 1}
              </Text>
              {content(circle, 44)}
            </Pressable>
          ))}
        </View>
      </>
    );
  }

  return (
    <>
      <SectionTitle>{t('stats.my_circles')}</SectionTitle>
      <Card>
        {circles.map((circle, index) => (
          <Row key={circle.key} first={0 === index} inset={68} onPress={open(circle)}>
            {content(circle, 40)}
          </Row>
        ))}
      </Card>
    </>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.groupedBackground },
  content: { paddingTop: spacing[2], paddingBottom: spacing[10] },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listLoading: { paddingVertical: spacing[6], alignItems: 'center' },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  stepperCompact: { marginHorizontal: -8, marginTop: 6 },
  allTime: { width: '100%', textAlign: 'center' },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[4],
    marginBottom: spacing[3],
    marginLeft: -12,
  },
  controlsRight: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  periodControl: { width: 330 },
  narrowPeriod: { marginHorizontal: -8 },
  periodControlRegular: { width: 290 },
  yearRight: { paddingTop: 22 },
  splitRight: { paddingTop: spacing[2] },
  card: {
    backgroundColor: colors.secondaryGroupedBackground,
    borderRadius: radii.section,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  sectionCard: { marginTop: 0 },
  stale: { opacity: 0.7 },
  pulseGap: { marginTop: spacing[1] },
  cardBody: { paddingHorizontal: spacing[4], paddingTop: 14 },
  cardBodyGroup: { paddingTop: spacing[4] },
  modeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  mode: { width: 220 },
  top: { marginTop: 14 },
  sub: { marginTop: 2 },
  totalRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  fill: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1 },
  chart: { marginTop: 14 },
  note: { marginTop: 6 },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 10,
    marginTop: spacing[3],
    marginBottom: 15,
  },
  legendItem: { paddingRight: spacing[2] },
  legendLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  change: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingTop: 14,
    paddingBottom: 15,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  changeIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    marginTop: 1,
    backgroundColor: colors.tertiaryFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  yearRow: { marginBottom: spacing[1] },
  yearPulse: { flexDirection: 'row', gap: 28, paddingHorizontal: spacing[5], paddingBottom: 16 },
  yearSummary: { width: 272, paddingTop: 18 },
  yearSections: { marginTop: 22, gap: spacing[3] },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  rightPane: {},
  paneGap: { marginTop: spacing[5] },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing[1],
    paddingRight: 0,
    paddingTop: spacing[4],
    paddingBottom: spacing[1],
    marginRight: -12,
  },
  sectionTitle: { paddingHorizontal: spacing[1], paddingTop: 22, paddingBottom: spacing[2] },
  cardTitle: { paddingHorizontal: spacing[5], paddingTop: 18, paddingBottom: 6 },
  lede: { paddingHorizontal: spacing[1], marginTop: -4 },
  footnote: { paddingHorizontal: tokens.rowPadding, paddingTop: spacing[2] },
  row: {
    flexDirection: 'row',
    gap: spacing[3],
    minHeight: tokens.rowMinHeight,
    paddingVertical: 11,
    paddingHorizontal: tokens.rowPadding,
  },
  rowPadded: { paddingHorizontal: spacing[5], paddingVertical: spacing[3] },
  divider: {
    position: 'absolute',
    top: 0,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
  },
  plainIcon: { width: 28, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  right: { alignItems: 'flex-end', alignSelf: 'center' },
  tile: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing[2],
  },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  track: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.secondaryFill,
    overflow: 'hidden',
  },
  bar: { height: 4, borderRadius: 2 },
  count: { minWidth: 112, textAlign: 'right' },
  billIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.md,
    backgroundColor: colors.tertiaryFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '50%', paddingHorizontal: spacing[4], paddingTop: 13, paddingBottom: 14 },
  gridLine: {
    position: 'absolute',
    top: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
  },
  gridDivider: {
    position: 'absolute',
    right: 0,
    top: spacing[3],
    bottom: spacing[3],
    width: StyleSheet.hairlineWidth,
    backgroundColor: colors.separator,
  },
  cellLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cellValue: { marginTop: spacing[1] },
  heroCard: { marginTop: spacing[4] },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: spacing[4] },
  heroInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginHorizontal: spacing[5],
    marginTop: 10,
    marginBottom: 6,
    paddingHorizontal: 14,
    paddingVertical: spacing[3],
    borderRadius: radii.lg + 2,
    borderCurve: 'continuous',
    backgroundColor: colors.tertiaryFill,
  },
  badge: {
    position: 'absolute',
    right: -3,
    bottom: -3,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.secondaryGroupedBackground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeInner: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.tintFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  key: {
    flexDirection: 'row',
    gap: spacing[4],
    paddingHorizontal: tokens.rowPadding,
    paddingTop: 18,
    paddingBottom: spacing[2],
  },
  keyFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[4],
    paddingHorizontal: spacing[5],
    paddingTop: spacing[1],
    paddingBottom: spacing[4],
  },
  keyNote: { marginLeft: 'auto' },
  keyItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  keySwatch: { width: 14, height: 6, borderRadius: 3 },
  pair: { marginTop: spacing[2], marginBottom: 6, gap: 4 },
  pairBar: { height: 5, borderRadius: 3 },
  circleBar: { flexDirection: 'row', gap: 1.5, marginTop: 7, height: 4 },
  circleSegment: { height: 4, borderRadius: 2 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  tileCard: {
    flexBasis: '47%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: spacing[4],
    borderRadius: radii.section,
    borderCurve: 'continuous',
    backgroundColor: colors.secondaryGroupedBackground,
  },
  rank: { width: 14, textAlign: 'center' },
  listError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingLeft: tokens.rowPadding,
    paddingTop: spacing[1],
  },
  paneHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
    paddingHorizontal: spacing[5],
    paddingTop: 18,
    paddingBottom: 6,
  },
  close: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.tertiaryFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paneBody: { paddingHorizontal: spacing[5], paddingTop: spacing[1], paddingBottom: spacing[4] },
  paneTrack: {
    flexDirection: 'row',
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    gap: 1.5,
    marginTop: spacing[3],
    backgroundColor: colors.secondaryFill,
  },
  paneRows: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  paneFootnote: {
    paddingHorizontal: spacing[5],
    paddingTop: spacing[3],
    paddingBottom: spacing[4],
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.separator,
  },
  rest: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing[5],
    paddingRight: spacing[2],
    paddingVertical: spacing[2],
  },
});
