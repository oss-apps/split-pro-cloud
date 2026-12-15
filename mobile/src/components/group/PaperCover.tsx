import { Image } from 'expo-image';
import React from 'react';
import { PixelRatio, StyleSheet, useColorScheme, View } from 'react-native';

import { headerColors, PAPER_ROOT } from '~/utils/paperArt';
import { API_URL } from '@/lib/config';

/** Keep the scene's paper visible while loading or on an offline cache miss. */
export const PaperCover = ({ artKey }: { artKey: string }) => {
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  const scale = PixelRatio.get() > 2 ? 3 : 2;
  const uri = `${API_URL}${PAPER_ROOT}/headers/${artKey}/${theme}@${scale}x.webp`;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: headerColors[artKey]?.[theme] }]}>
      <Image
        key={uri}
        style={StyleSheet.absoluteFill}
        source={{ uri }}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={200}
        accessible={false}
      />
    </View>
  );
};
