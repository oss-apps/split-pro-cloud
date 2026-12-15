import { Image } from 'expo-image';
import React from 'react';
import { StyleSheet, useColorScheme, useWindowDimensions, View } from 'react-native';

import { paperHeader } from '~/utils/paperArt';
import { API_URL } from '@/lib/config';

/** Keep the paper visible until the wide image is ready, including on a cache miss offline. */
export const PaperCover = ({ artKey }: { artKey: string }) => {
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  const { scale } = useWindowDimensions();
  const { backgroundColor, src } = paperHeader(artKey, theme);
  const uri = `${API_URL}${src(scale >= 3 ? 3 : 2)}`;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor }]} pointerEvents="none">
      <Image
        key={uri}
        style={StyleSheet.absoluteFill}
        source={{ uri }}
        contentFit="contain"
        cachePolicy="memory-disk"
        transition={200}
        accessible={false}
      />
    </View>
  );
};
