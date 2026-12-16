import { Image } from 'expo-image';
import { router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, useColorScheme, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { emptyCopy, type EmptyStateId } from '@/i18n/empty';
import { emptyArt } from '@/lib/emptyArt';
import { spacing } from '@/theme/tokens';
import { Button } from './Button';
import { Text } from './Text';

export interface EmptyStateProps {
  id: EmptyStateId;
  values?: Record<string, string>;
  compact?: boolean;
  error?: unknown;
  loading?: boolean;
  onAction?: () => void;
}

const navigation: Partial<Record<EmptyStateId, () => void>> = {
  'friend-missing': () => router.dismissTo('/balances'),
  'group-missing': () => router.dismissTo('/groups'),
  'expense-missing': () => router.dismissTo('/activity'),
  'settle-target': () => router.dismissTo('/balances'),
  'settle-group': () => router.back(),
  'settle-friend': () => router.back(),
  'activity-new': () => router.push('/add'),
  'not-found': () => router.replace('/balances'),
};

export function EmptyState({ id, values, compact, error, loading, onAction }: EmptyStateProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // UIKit adjusts the scroll offset, but flexGrow still measures the whole
  // screen. Reserve the large title/navigation bar and tab bar in empty lists.
  const tab = !compact && /^(activity|balances|groups)-/.test(id);
  const tabPadding =
    tab && 'ios' === Platform.OS
      ? { paddingBottom: insets.top + insets.bottom + 100 + 56 + spacing[6] }
      : undefined;
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  // Expo's fetch prefixes the OS reason (which may be localized) with
  // "fetch failed:"; React Native's other implementation uses a fixed message.
  const offline =
    error instanceof Error &&
    /^(?:network request failed|fetch failed(?:$|:))|internet connection appears to be offline/i.test(error.message);
  const { art, title, line, button } = emptyCopy(t, offline ? 'offline' : id, values);
  const action = onAction ?? navigation[id];
  return (
    <View style={[styles.container, compact && styles.compact, tabPadding]}>
      {art ? (
        <Image
          accessible={false}
          source={emptyArt[art][theme]}
          contentFit="contain"
          style={compact ? styles.small : styles.image}
        />
      ) : null}
      <Text variant={compact ? 'headline' : 'title2'} align="center">
        {title}
      </Text>
      <Text
        variant={compact ? 'subheadline' : 'callout'}
        color="secondaryLabel"
        align="center"
        style={styles.line}
      >
        {line}
      </Text>
      {button && action ? (
        <Button
          title={button}
          variant="tinted"
          onPress={action}
          loading={loading}
          style={styles.action}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[6],
    paddingVertical: spacing[6],
  },
  compact: { flexGrow: 0, paddingVertical: spacing[3], gap: spacing[1] },
  image: { width: 240, maxWidth: '100%', aspectRatio: 4 / 3, marginBottom: spacing[2] },
  small: { width: 112, height: 84 },
  line: { maxWidth: 320 },
  action: { marginTop: spacing[3] },
});
