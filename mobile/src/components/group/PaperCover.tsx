import { Image } from 'expo-image';
import React from 'react';
import { PixelRatio, StyleSheet, useColorScheme, View, type ViewStyle } from 'react-native';

import { headerColors, PAPER_ROOT } from '~/utils/paperArt';
import { API_URL } from '@/lib/config';

/**
 * Keep the scene's paper visible while loading or on an offline cache miss. `fit` and `style` place
 * the scene in part of the cover (wide covers); `blurred` draws it as a soft backdrop around it.
 */
export const PaperCover = ({
  artKey,
  fit = 'cover',
  blurred,
  style,
}: {
  artKey: string;
  fit?: 'cover' | 'contain';
  blurred?: boolean;
  style?: ViewStyle;
}) => {
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  const scale = PixelRatio.get() > 2 ? 3 : 2;
  const uri = `${API_URL}${PAPER_ROOT}/headers/${artKey}/${theme}@${scale}x.webp`;
  return (
    // Keep the image transition inside its own native layer, below any cover overlays.
    <View
      collapsable={false}
      pointerEvents="none"
      style={[
        styles.art,
        { backgroundColor: 'contain' === fit ? undefined : headerColors[artKey]?.[theme] },
        style,
      ]}
    >
      <Image
        key={uri}
        style={StyleSheet.absoluteFill}
        source={{ uri }}
        contentFit={fit}
        blurRadius={blurred ? BLUR : undefined}
        cachePolicy="memory-disk"
        transition={200}
        accessible={false}
      />
    </View>
  );
};

const BLUR = 24;

const styles = StyleSheet.create({
  art: { ...StyleSheet.absoluteFill, zIndex: 0 },
});
