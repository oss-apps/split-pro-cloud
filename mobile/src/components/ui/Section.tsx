import React from 'react';
import { Platform, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, layout, radii, spacing } from '@/theme/tokens';

import { Text } from './Text';

export interface SectionProps {
  /** Short heading above the section, e.g. "Balance by group". */
  header?: string;
  prominent?: boolean;
  dividerInset?: number;
  /** Explanation below the section. */
  footer?: string;
  children: React.ReactNode;
  style?: ViewStyle;
}

/** The heading above an inset-grouped section. Also use it in a SectionList's `renderSectionHeader`. */
export const SectionHeader: React.FC<{ title: string; large?: boolean }> = ({ title, large }) => (
  <Text
    variant={large ? 'title3' : 'footnote'}
    color={large ? 'label' : 'secondaryLabel'}
    accessibilityRole="header"
    style={[styles.header, large ? styles.largeHeader : null]}
  >
    {title}
  </Text>
);

/**
 * An inset-grouped section (Settings, a Contacts card, a Form): rows on a rounded background. Put it on a `groupedBackground` screen. Children are usually
 * `ListRow`s; any view works. For long lists use a SectionList with `SectionCell` instead.
 */
export const Section: React.FC<SectionProps> = ({
  header,
  footer,
  children,
  style,
  prominent,
  dividerInset,
}) => {
  return (
    <View style={[styles.container, style]}>
      {header ? <SectionHeader title={header} large={prominent} /> : null}
      <View style={styles.card}>
        {undefined === dividerInset
          ? children
          : React.Children.toArray(children).map((child, index) => (
              <React.Fragment key={React.isValidElement(child) ? child.key : index}>
                {index ? <View style={[styles.divider, { marginLeft: dividerInset }]} /> : null}
                {child}
              </React.Fragment>
            ))}
      </View>
      {footer ? (
        <Text variant="footnote" color="secondaryLabel" style={styles.footer}>
          {footer}
        </Text>
      ) : null}
    </View>
  );
};

export interface SectionCellProps {
  /** First row of its section: rounds the top corners. */
  first?: boolean;
  /** Last row of its section: rounds the bottom corners. */
  last?: boolean;
  list?: boolean;
  dividerInset?: number;
  children: React.ReactNode;
}

/**
 * One row of an inset-grouped section in a virtualized SectionList, where a `Section` can't wrap
 * the rows (e.g. expenses grouped by month).
 *
 * @example
 * renderItem={({ item, index, section }) => (
 *   <SectionCell first={0 === index} last={index === section.data.length - 1}>
 *     <ExpenseListItem … />
 *   </SectionCell>
 * )}
 */
export const SectionCell: React.FC<SectionCellProps> = ({
  first,
  last,
  children,
  list,
  dividerInset,
}) => (
  <View
    style={[
      styles.cell,
      first ? styles.first : null,
      last ? styles.last : null,
      list && 'android' === Platform.OS ? styles.plain : null,
    ]}
  >
    {!first && undefined !== dividerInset && 'ios' === Platform.OS ? (
      <View style={[styles.divider, { marginLeft: dividerInset }]} />
    ) : null}
    {children}
  </View>
);

const styles = StyleSheet.create({
  plain: { backgroundColor: 'transparent', marginHorizontal: spacing[1], marginBottom: 0 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.separator },
  container: {
    marginBottom: spacing[6],
  },
  header: {
    paddingHorizontal: layout.sectionMargin + layout.rowPadding,
    paddingBottom: spacing[2],
  },
  largeHeader: {
    paddingHorizontal: layout.sectionMargin + spacing[1],
    paddingTop: spacing[2],
  },
  card: {
    marginHorizontal: layout.sectionMargin,
    backgroundColor: colors.secondaryGroupedBackground,
    borderRadius: radii.section,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  footer: {
    paddingHorizontal: layout.sectionMargin + layout.rowPadding,
    paddingTop: spacing[2],
  },
  cell: {
    marginHorizontal: layout.sectionMargin,
    backgroundColor: colors.secondaryGroupedBackground,
    overflow: 'hidden',
  },
  first: {
    borderTopLeftRadius: radii.section,
    borderTopRightRadius: radii.section,
    borderCurve: 'continuous',
  },
  last: {
    borderBottomLeftRadius: radii.section,
    borderBottomRightRadius: radii.section,
    borderCurve: 'continuous',
    marginBottom: spacing[6],
  },
});
