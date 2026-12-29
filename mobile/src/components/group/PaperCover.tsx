import { Image } from 'expo-image';
import React, { useState } from 'react';
import { PixelRatio, StyleSheet, useColorScheme, View } from 'react-native';

import { headerColors, PAPER_ROOT } from '~/utils/paperArt';
import { imageSource, shouldShowImage } from '@/components/ui/avatarImage';
import { API_URL } from '@/lib/config';

/**
 * The group's photo, or its scene. Keep the scene's paper visible while loading or on an offline
 * cache miss.
 */
export const PaperCover = ({ artKey, photo }: { artKey: string; photo?: string | null }) => {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  const scale = PixelRatio.get() > 2 ? 3 : 2;
  const art = `${API_URL}${PAPER_ROOT}/headers/${artKey}/${theme}@${scale}x.webp`;
  const isPhoto = shouldShowImage(photo, failedPhoto);
  const uri = isPhoto ? photo : art;
  return (
    // Keep the image transition inside its own native layer, below any cover overlays.
    <View
      collapsable={false}
      pointerEvents="none"
      style={[styles.art, { backgroundColor: headerColors[artKey]?.[theme] }]}
    >
      <Image
        key={uri}
        style={StyleSheet.absoluteFill}
        source={imageSource(uri)}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={200}
        accessible={false}
        onError={isPhoto ? () => setFailedPhoto(uri) : undefined}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  art: { ...StyleSheet.absoluteFill, zIndex: 0 },
});
