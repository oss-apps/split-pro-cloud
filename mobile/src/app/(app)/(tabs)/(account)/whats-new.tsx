import { useFocusEffect } from 'expo-router';
import React, { Fragment, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { type ChangelogItem, markSeen } from '~/lib/whatsNew';

import { EmptyState, FullScreenSpinner, Text } from '@/components/ui';
import { EntryImage } from '@/components/whats-new/EntryImage';
import {
  PLATFORM_NAMES,
  formatEntryDate,
  saveWhatsNew,
  useChangelog,
  useWhatsNewStore,
} from '@/lib/whatsNew';
import { colors, layout, radii, spacing } from '@/theme/tokens';

const IMAGE_HEIGHT = 230;

const monthOf = (date: string, language: string) => {
  const [year = 1970, month = 1] = date.split('-').map(Number);
  return new Intl.DateTimeFormat(language, { month: 'long' }).format(new Date(year, month - 1, 1));
};

const EntryCard: React.FC<{ entry: ChangelogItem }> = ({ entry }) => {
  const { t, i18n } = useTranslation();
  const tag = {
    New: t('whats_new.tag_new'),
    Improved: t('whats_new.tag_improved'),
    Fixed: t('whats_new.tag_fixed'),
  }[entry.tag];
  const meta = [
    formatEntryDate(entry.date, i18n.language),
    ...entry.platforms.map((platform) => PLATFORM_NAMES[platform]),
  ].join(' · ');

  return (
    <View style={styles.card}>
      <EntryImage entry={entry} height={IMAGE_HEIGHT} radius={0} />
      <View style={styles.cardText}>
        <View style={styles.meta}>
          <View style={styles.tag}>
            <Text variant="footnote" weight="semibold" color="tintStrong">
              {tag}
            </Text>
          </View>
          <Text variant="subheadline" color="secondaryLabel" style={styles.metaText}>
            {meta}
          </Text>
        </View>
        <Text variant="title3" accessibilityRole="header">
          {entry.title}
        </Text>
        {entry.items.length ? (
          entry.items.map((item) => (
            <View key={item} style={styles.bullet}>
              <Text variant="subheadline" color="secondaryLabel">
                •
              </Text>
              <Text variant="subheadline" color="secondaryLabel" style={styles.bulletText}>
                {item}
              </Text>
            </View>
          ))
        ) : entry.summary ? (
          <Text variant="body" color="secondaryLabel">
            {entry.summary}
          </Text>
        ) : null}
      </View>
    </View>
  );
};

/** Every changelog entry, newest first. Opening it clears the dot on Account. */
const WhatsNew = () => {
  const { t, i18n } = useTranslation();
  const changelog = useChangelog();
  const entries = changelog.data;

  useFocusEffect(
    useCallback(() => {
      const state = useWhatsNewStore.getState().state;
      if (entries?.length && state) {
        saveWhatsNew(markSeen(state, entries));
      }
    }, [entries]),
  );

  return (
    // The scroll view is the screen's first view, so the large title collapses with it.
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        <RefreshControl
          refreshing={changelog.isRefetching}
          onRefresh={() => void changelog.refetch()}
        />
      }
    >
      <Text variant="body" color="secondaryLabel" style={styles.intro}>
        {t('whats_new.subtitle')}
      </Text>
      {changelog.isLoading ? <FullScreenSpinner /> : null}
      {changelog.isError && !entries ? (
        <EmptyState
          id="updates-error"
          error={changelog.error}
          onAction={() => void changelog.refetch()}
        />
      ) : null}
      {entries && !entries.length && !changelog.isError ? <EmptyState id="updates-new" /> : null}
      {entries?.map((entry, index) => {
        const month = monthOf(entry.date, i18n.language);
        const previous = entries[index - 1];
        const newMonth = !previous || month !== monthOf(previous.date, i18n.language);
        return (
          <Fragment key={entry.slug}>
            {newMonth ? (
              <Text variant="title2" style={styles.month} accessibilityRole="header">
                {month}
              </Text>
            ) : null}
            <EntryCard entry={entry} />
          </Fragment>
        );
      })}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.groupedBackground,
  },
  content: {
    paddingHorizontal: layout.sectionMargin,
    paddingBottom: spacing[8],
    gap: spacing[4],
  },
  intro: {
    paddingHorizontal: spacing[1],
  },
  month: {
    marginTop: spacing[4],
    paddingHorizontal: spacing[1],
    textTransform: 'capitalize',
  },
  card: {
    overflow: 'hidden',
    borderRadius: radii.section,
    borderCurve: 'continuous',
    backgroundColor: colors.secondaryGroupedBackground,
  },
  cardText: {
    gap: spacing[2],
    padding: spacing[4],
    paddingBottom: spacing[5],
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  tag: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderRadius: radii.full,
    backgroundColor: colors.fill,
  },
  metaText: {
    flexShrink: 1,
  },
  bullet: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  bulletText: {
    flex: 1,
  },
});

export default WhatsNew;
