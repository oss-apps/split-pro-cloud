import { Image } from 'expo-image';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { type ChangelogItem } from '~/lib/whatsNew';

import { changelogImageUrl } from '@/lib/whatsNew';
import { TINT_WASH_OPACITY } from '@/theme/palette';
import { colors, spacing } from '@/theme/tokens';

/**
 * The top of an entry's first iPhone screenshot in a phone frame, on a dark well with a wash of the
 * tint, like tinted buttons.
 */
export const EntryImage: React.FC<{ entry: ChangelogItem; height: number; radius: number }> = ({
  entry,
  height,
  radius,
}) => {
  const [src] = entry.images;
  if (!src) {
    return null;
  }

  return (
    <View
      style={[styles.well, { height, borderRadius: radius }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[StyleSheet.absoluteFill, styles.wash]} />
      <Image
        source={{ uri: changelogImageUrl(src) }}
        style={styles.phone}
        contentFit="cover"
        contentPosition="top"
        transition={150}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  well: {
    overflow: 'hidden',
    borderCurve: 'continuous',
    backgroundColor: colors.groupedBackground,
  },
  wash: {
    backgroundColor: colors.tint,
    opacity: TINT_WASH_OPACITY,
  },
  phone: {
    flex: 1,
    width: '64%',
    alignSelf: 'center',
    marginTop: spacing[6],
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderCurve: 'continuous',
  },
});
