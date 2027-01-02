import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View, useColorScheme } from 'react-native';
import Svg, { ClipPath, Defs, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';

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

import { Text } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { colors, useCategoryPalette, useSchemeColor } from '@/theme/tokens';

interface StatsChartProps {
  period: StatsPeriod;
  buckets: StatsBucket[];
  average: bigint | null;
  currency: string;
  locale?: string;
  height: number;
  selected: string | null;
  section: StatsSection | null;
  onSelect: (key: string) => void;
  /** With a pointer (iPad): a small card over the bar under it. */
  sectionLabel?: (section: StatsSection) => string;
}

/**
 * Stacked bars by category, a dashed average line, and the running month marked "so far". Drawn
 * with react-native-svg; each bar is a button.
 */
export const StatsChart: React.FC<StatsChartProps> = ({
  period,
  buckets,
  average,
  currency,
  locale,
  height,
  selected,
  section,
  onSelect,
  sectionLabel,
}) => {
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const [hovered, setHovered] = useState<string | null>(null);
  const palette = useCategoryPalette();
  const dark = 'dark' === useColorScheme();
  const label = useSchemeColor('label');
  const secondary = useSchemeColor('secondaryLabel');
  const tertiary = useSchemeColor('tertiaryLabel');
  const separator = useSchemeColor('separator');
  const fill = useSchemeColor('secondaryFill');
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
  const bottom = layout ? layout.top + layout.plotHeight : 0;
  const labels = layout && 'all' === period ? allTimeLabels(layout, locale) : null;
  const avgY = layout?.averageY ?? null;
  const nearAvg = (y: number) => null !== avgY && Math.abs(avgY - y) < 12;

  return (
    <View
      style={{ height }}
      onLayout={({ nativeEvent }) => setWidth(Math.round(nativeEvent.layout.width))}
    >
      {layout ? (
        <>
          {/* Android caches clip paths for dates shared with the previous chart. */}
          <Svg
            key={`${period}:${buckets[0]?.key}:${buckets.at(-1)?.key}`}
            width={width}
            height={height}
          >
            <Defs>
              {layout.bars.map((bar) =>
                bar.segments.length ? (
                  <ClipPath key={bar.key} id={`bar-${bar.key}`}>
                    <Path d={barPath(bar, bottom)} />
                  </ClipPath>
                ) : null,
              )}
            </Defs>
            {layout.ticks.map(({ value, y }) =>
              0n !== value && nearAvg(y) ? null : (
                <G key={String(value)}>
                  <Line
                    x1={0}
                    x2={layout.plotWidth}
                    y1={y}
                    y2={y}
                    stroke={separator}
                    strokeWidth={0n === value ? 0.8 : 0.6}
                    strokeDasharray={0n === value ? undefined : '2 2.5'}
                  />
                  {0n === value && nearAvg(y) ? null : (
                    <SvgText x={layout.labelX} y={y + 4} fontSize={11} fill={secondary}>
                      {statsAxisMoney(value, currency)}
                    </SvgText>
                  )}
                </G>
              ),
            )}
            {'month' === period
              ? layout.bars
                  .filter((_, i) => 0 === i % 7)
                  .map((bar) => (
                    <Line
                      key={`guide-${bar.key}`}
                      x1={bar.x - 2.5}
                      x2={bar.x - 2.5}
                      y1={layout.top}
                      y2={bottom}
                      stroke={separator}
                      strokeWidth={0.6}
                      strokeDasharray="1.5 2.5"
                    />
                  ))
              : null}
            {layout.bars.map((bar) => {
              const isSelected = selected === bar.key;
              const dimmed = null !== selected && !isSelected;
              const tick = labels?.get(bar.key);
              const text = labels ? tick?.text : statsBarLabel(period, bar.key, locale);
              const strong = isSelected || 'today' === bar.state || 'current' === bar.state;
              const opacity = 'current' === bar.state ? (dark ? 0.58 : 0.42) : dimmed ? 0.28 : 1;
              return (
                <G key={bar.key}>
                  {bar.segments.length ? (
                    <G clipPath={`url(#bar-${bar.key})`} opacity={opacity}>
                      {bar.segments.map((segment, j) => (
                        <Rect
                          key={segment.section}
                          x={bar.x}
                          y={segment.y}
                          width={bar.width}
                          height={segment.height + (j < bar.segments.length - 1 ? 0.6 : 0)}
                          fill={palette[segment.section]}
                          opacity={null !== section && section !== segment.section ? 0.28 : 1}
                        />
                      ))}
                    </G>
                  ) : 'future' === bar.state ? (
                    <Rect
                      x={bar.x}
                      y={bottom - 2}
                      width={bar.width}
                      height={2}
                      rx={1}
                      fill={fill}
                    />
                  ) : null}
                  {'current' === bar.state && bar.segments.length ? (
                    <SvgText
                      x={bar.x + bar.width / 2}
                      y={bar.y - 5}
                      fontSize={10}
                      fontWeight="600"
                      fill={secondary}
                      textAnchor="middle"
                    >
                      {t('stats.so_far')}
                    </SvgText>
                  ) : null}
                  {text ? (
                    <SvgText
                      x={tick?.x ?? ('month' === period ? bar.x - 1 : bar.x + bar.width / 2)}
                      y={bottom + 15}
                      fontSize={11}
                      fontWeight={strong ? '600' : '400'}
                      fill={'future' === bar.state ? tertiary : strong ? label : secondary}
                      textAnchor={'month' === period ? 'start' : 'middle'}
                    >
                      {text}
                    </SvgText>
                  ) : null}
                  {isSelected ? (
                    <Line
                      x1={bar.x + bar.width / 2}
                      x2={bar.x + bar.width / 2}
                      y1={layout.top - 4}
                      y2={bar.y - 3}
                      stroke={tertiary}
                      strokeWidth={1}
                    />
                  ) : null}
                </G>
              );
            })}
            {null !== avgY ? (
              <G>
                <Line
                  x1={0}
                  x2={layout.plotWidth}
                  y1={avgY}
                  y2={avgY}
                  stroke={secondary}
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                />
                <SvgText
                  x={layout.labelX}
                  y={avgY + 4}
                  fontSize={11}
                  fontWeight="600"
                  fill={secondary}
                >
                  {t('stats.avg')}
                </SvgText>
              </G>
            ) : null}
          </Svg>
          {layout.bars.map((bar, i) =>
            'future' === bar.state ? null : (
              <Pressable
                key={bar.key}
                accessibilityRole="button"
                accessibilityState={{ selected: selected === bar.key }}
                accessibilityLabel={`${statsBucketTitle(bar.key, locale)}, ${statsMoney(
                  buckets[i]?.total ?? 0n,
                  currency,
                  locale,
                )}`}
                onPress={() => {
                  haptics.selection();
                  onSelect(bar.key);
                }}
                onHoverIn={sectionLabel ? () => setHovered(bar.key) : undefined}
                onHoverOut={sectionLabel ? () => setHovered(null) : undefined}
                style={[styles.hit, { left: i * layout.slot, width: layout.slot, height: bottom }]}
              />
            ),
          )}
          {(() => {
            const index = layout.bars.findIndex(({ key }) => key === hovered);
            const bar = layout.bars[index];
            const bucket = buckets[index];
            if (!bar || !bucket || !sectionLabel || selected === bar.key) return null;
            const top = bucket.sections[0];
            const left = Math.max(0, Math.min(width - 180, bar.x + bar.width / 2 - 26));
            return (
              <View
                pointerEvents="none"
                style={[styles.tip, { left, bottom: height - bar.y + 10 }]}
              >
                <Text variant="footnote">{statsBucketShortTitle(bar.key, locale)}</Text>
                <Text variant="headline" tabular>
                  {statsMoney(bucket.total, currency, locale)}
                </Text>
                {top ? (
                  <View style={styles.tipLine}>
                    <View style={[styles.tipDot, { backgroundColor: palette[top.section] }]} />
                    <Text variant="footnote" color="label" numberOfLines={1}>
                      {sectionLabel(top.section)} · {statsMoney(top.amount, currency, locale)}
                    </Text>
                  </View>
                ) : null}
                <Text variant="footnote">{t('stats.expense_count', { count: bucket.count })}</Text>
              </View>
            );
          })()}
        </>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  hit: { position: 'absolute', top: 0 },
  tip: {
    position: 'absolute',
    width: 180,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    borderCurve: 'continuous',
    backgroundColor: colors.secondaryGroupedBackground,
    shadowColor: colors.black,
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  tipLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  tipDot: { width: 8, height: 8, borderRadius: 4 },
});
