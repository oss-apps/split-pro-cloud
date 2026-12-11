import { Image } from 'expo-image';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { type ChangelogItem } from '~/lib/whatsNew';

import { changelogImageUrl } from '@/lib/whatsNew';
import { TINT_WASH_OPACITY } from '@/theme/palette';
import { colors, spacing } from '@/theme/tokens';

/**
 * An entry's picture on a dark well with a wash of the tint, like tinted buttons: the top of a
 * phone screenshot in a frame, or a wide screenshot whole. Entries with two screenshots (the app
 * and the web) have a phone first.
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
  const phone = 1 < entry.images.length;

  return (
    <View
      style={[styles.well, { height, borderRadius: radius }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[StyleSheet.absoluteFill, styles.wash]} />
      <Image
        source={{ uri: changelogImageUrl(src) }}
        style={phone ? styles.phone : styles.shot}
        contentFit={phone ? 'cover' : 'contain'}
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
  shot: {
    flex: 1,
    margin: spacing[4],
  },
});
