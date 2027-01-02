import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '~/lib/utils';
import {
  type StatsBucket,
  type StatsPeriod,
  type StatsSection,
  barPath,
  chartLayout,
} from '~/utils/stats';
import {
  allTimeLabels,
  statsAxisMoney,
  statsBarLabel,
  statsBucketShortTitle,
  statsBucketTitle,
  statsMoney,
} from '~/utils/statsFormat';

export const sectionFill = (section: StatsSection) => `hsl(var(--cat-${section}))`;

export const useWidth = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
};

type Props = {
  period: StatsPeriod;
  buckets: StatsBucket[];
  average: bigint | null;
  currency: string;
  locale?: string;
  height?: number;
  selected: string | null;
  section: StatsSection | null;
  onSelect: (key: string) => void;
  /** For the card shown while a pointer is over a bar. */
  sectionLabel?: (section: StatsSection) => string;
};

/** Stacked bars by category, a dashed average line, and the running period marked "so far". */
export const StatsChart = ({
  period,
  buckets,
  average,
  currency,
  locale,
  height = 168,
  selected,
  section,
  onSelect,
  sectionLabel,
}: Props) => {
  const { t } = useTranslation();
  const [ref, width] = useWidth();
  const [hovered, setHovered] = useState<string | null>(null);
  const layout = width
    ? chartLayout({
        buckets,
        average,
        width,
        height,
        top: 'year' === period ? 18 : 8,
        axisLabel: (value) => statsAxisMoney(value, currency),
        averageLabel: t('stats.avg'),
      })
    : null;

  const labels = layout && 'all' === period ? allTimeLabels(layout, locale) : null;
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {layout ? (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block overflow-visible text-[11px] tabular-nums"
          role="group"
          aria-label={t('stats.chart')}
        >
          {(() => {
            const bottom = layout.top + layout.plotHeight;
            const avgY = layout.averageY;
            const nearAvg = (y: number) => null !== avgY && Math.abs(avgY - y) < 12;
            return (
              <>
                {layout.ticks.map(({ value, y }) =>
                  0n !== value && nearAvg(y) ? null : (
                    <g key={String(value)}>
                      <line
                        x1={0}
                        x2={layout.plotWidth}
                        y1={y}
                        y2={y}
                        className="stroke-border"
                        strokeWidth={0n === value ? 0.8 : 0.6}
                        strokeDasharray={0n === value ? undefined : '2 2.5'}
                      />
                      {0n === value && nearAvg(y) ? null : (
                        <text x={layout.labelX} y={y + 4} className="fill-muted-foreground">
                          {statsAxisMoney(value, currency)}
                        </text>
                      )}
                    </g>
                  ),
                )}
                {'month' === period
                  ? layout.bars
                      .filter((_, i) => 0 === i % 7)
                      .map((bar) => (
                        <line
                          key={`guide-${bar.key}`}
                          x1={bar.x - 2.5}
                          x2={bar.x - 2.5}
                          y1={layout.top}
                          y2={bottom}
                          className="stroke-border"
                          strokeWidth={0.6}
                          strokeDasharray="1.5 2.5"
                        />
                      ))
                  : null}
                {layout.bars.map((bar, i) => {
                  const bucket = buckets[i]!;
                  const dimmed = null !== selected && selected !== bar.key;
                  const isSelected = selected === bar.key;
                  const tick = labels?.get(bar.key);
                  const label = labels ? tick?.text : statsBarLabel(period, bar.key, locale);
                  const strong = isSelected || 'today' === bar.state || 'current' === bar.state;
                  return (
                    <g key={bar.key}>
                      {0 < bar.segments.length ? (
                        <>
                          <clipPath id={`bar-${bar.key}`}>
                            <path d={barPath(bar, bottom)} />
                          </clipPath>
                          <g
                            clipPath={`url(#bar-${bar.key})`}
                            className={cn(
                              'transition-opacity',
                              'current' === bar.state
                                ? 'opacity-[.42] dark:opacity-[.58]'
                                : dimmed && 'opacity-[.28]',
                            )}
                          >
                            {bar.segments.map((segment, j) => (
                              <rect
                                key={segment.section}
                                x={bar.x}
                                y={segment.y}
                                width={bar.width}
                                height={segment.height + (j < bar.segments.length - 1 ? 0.6 : 0)}
                                style={{ fill: sectionFill(segment.section) }}
                                className={cn(
                                  'transition-opacity',
                                  null !== section &&
                                    section !== segment.section &&
                                    'opacity-[.28]',
                                )}
                              />
                            ))}
                          </g>
                          {'current' === bar.state ? (
                            <text
                              x={bar.x + bar.width / 2}
                              y={bar.y - 5}
                              textAnchor="middle"
                              className="fill-muted-foreground text-[10px] font-semibold"
                            >
                              {t('stats.so_far')}
                            </text>
                          ) : null}
                        </>
                      ) : 'future' === bar.state ? (
                        <rect
                          x={bar.x}
                          y={bottom - 2}
                          width={bar.width}
                          height={2}
                          rx={1}
                          className="fill-muted"
                        />
                      ) : null}
                      {label ? (
                        <text
                          x={tick?.x ?? ('month' === period ? bar.x - 1 : bar.x + bar.width / 2)}
                          y={bottom + 15}
                          textAnchor={'month' === period ? 'start' : 'middle'}
                          className={cn(
                            'future' === bar.state
                              ? 'fill-muted-foreground opacity-50'
                              : strong
                                ? 'fill-foreground font-semibold'
                                : 'fill-muted-foreground',
                          )}
                        >
                          {label}
                        </text>
                      ) : null}
                      {isSelected ? (
                        <line
                          x1={bar.x + bar.width / 2}
                          x2={bar.x + bar.width / 2}
                          y1={layout.top - 4}
                          y2={bar.y - 3}
                          className="stroke-muted-foreground opacity-60"
                          strokeWidth={1}
                        />
                      ) : null}
                      {'future' === bar.state ? null : (
                        <rect
                          x={i * layout.slot}
                          y={0}
                          width={layout.slot}
                          height={bottom}
                          fill="transparent"
                          role="button"
                          tabIndex={0}
                          aria-pressed={isSelected}
                          aria-label={`${statsBucketTitle(bar.key, locale)}: ${statsMoney(bucket.total, currency, locale)}`}
                          className="cursor-pointer outline-none focus-visible:fill-muted"
                          onClick={() => onSelect(bar.key)}
                          onPointerEnter={(event) => {
                            if ('mouse' === event.pointerType) setHovered(bar.key);
                          }}
                          onPointerLeave={() => setHovered(null)}
                          onKeyDown={(event) => {
                            if ('Enter' === event.key || ' ' === event.key) {
                              event.preventDefault();
                              onSelect(bar.key);
                            }
                          }}
                        />
                      )}
                    </g>
                  );
                })}
                {null !== avgY ? (
                  <g className="pointer-events-none">
                    <line
                      x1={0}
                      x2={layout.plotWidth}
                      y1={avgY}
                      y2={avgY}
                      className="stroke-muted-foreground"
                      strokeWidth={1.2}
                      strokeDasharray="4 3"
                    />
                    <text
                      x={layout.labelX}
                      y={avgY + 4}
                      className="fill-muted-foreground font-semibold"
                    >
                      {t('stats.avg')}
                    </text>
                  </g>
                ) : null}
              </>
            );
          })()}
        </svg>
      ) : null}
      {(() => {
        if (!layout || !sectionLabel || !hovered || hovered === selected) return null;
        const index = layout.bars.findIndex(({ key }) => key === hovered);
        const bar = layout.bars[index];
        const bucket = buckets[index];
        if (!bar || !bucket) return null;
        const top = bucket.sections[0];
        return (
          <div
            className="pointer-events-none absolute z-10 w-[190px] rounded-2xl bg-popover px-3 py-2.5 shadow-lg ring-1 ring-border"
            style={{
              left: Math.max(0, Math.min(width - 190, bar.x + bar.width / 2 - 26)),
              bottom: height - bar.y + 10,
            }}
          >
            <p className="text-[13px] text-muted-foreground">
              {statsBucketShortTitle(bar.key, locale)}
            </p>
            <p className="text-[17px] font-semibold tabular-nums">
              {statsMoney(bucket.total, currency, locale)}
            </p>
            {top ? (
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-[13px]">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: sectionFill(top.section) }}
                />
                {sectionLabel(top.section)} · {statsMoney(top.amount, currency, locale)}
              </p>
            ) : null}
            <p className="text-[13px] text-muted-foreground">
              {t('stats.expense_count', { count: bucket.count })}
            </p>
          </div>
        );
      })()}
    </div>
  );
};
