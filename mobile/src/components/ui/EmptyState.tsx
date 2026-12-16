import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PixelRatio, Platform, StyleSheet, useColorScheme, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PAPER_ROOT } from '~/utils/paperArt';
import { emptyCopy, type EmptyStateId } from '@/i18n/empty';
import { API_URL } from '@/lib/config';
import { emptyArt } from '@/lib/emptyArt';
import { colors, spacing } from '@/theme/tokens';
import { Button } from './Button';
import { Icon, icons } from './Icon';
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

function Illustration({ art }: { art: string }) {
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  const local = emptyArt[art]?.[theme];
  const scale = PixelRatio.get() > 2 ? 3 : 2;
  const uri = `${API_URL}${PAPER_ROOT}/thumbs/empty-v2/${art}/${theme}-${scale}x.webp`;
  const [failed, setFailed] = useState<string>();
  if (!local && failed === uri) {
    return (
      <View style={[styles.image, styles.fallback]}>
        <Icon name={icons.sparkles} color={colors.tint} size={56} />
      </View>
    );
  }
  return (
    <Image
      key={uri}
      accessible={false}
      source={local ?? { uri }}
      cachePolicy="memory-disk"
      onError={() => setFailed(uri)}
      contentFit="contain"
      style={styles.image}
    />
  );
}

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
  // Expo's fetch prefixes the OS reason (which may be localized) with
  // "fetch failed:"; React Native's other implementation uses a fixed message.
  const offline =
    error instanceof Error &&
    /^(?:network request failed|fetch failed(?:$|:))|internet connection appears to be offline/i.test(
      error.message,
    );
  const { art, title, line, button } = emptyCopy(t, offline ? 'offline' : id, values);
  const action = onAction ?? navigation[id];
  if (compact) {
    return (
      <View style={styles.compact}>
        <Text variant="subheadline" color="secondaryLabel" align="center">
          {title}
        </Text>
        {button && action ? (
          <Button title={button} size="small" variant="plain" onPress={action} loading={loading} />
        ) : null}
      </View>
    );
  }
  return (
    <View style={[styles.container, tabPadding]}>
      {art ? <Illustration art={art} /> : null}
      <Text variant="title2" align="center">
        {title}
      </Text>
      <Text variant="callout" color="secondaryLabel" align="center" style={styles.line}>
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
  compact: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    gap: spacing[1],
  },
  image: { width: 240, maxWidth: '100%', aspectRatio: 4 / 3, marginBottom: spacing[2] },
  fallback: { alignItems: 'center', justifyContent: 'center' },
  line: { maxWidth: 320 },
  action: { marginTop: spacing[3] },
});
