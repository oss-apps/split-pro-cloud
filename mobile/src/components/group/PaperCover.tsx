import { Image } from 'expo-image';
import React from 'react';
import { PixelRatio, StyleSheet, useColorScheme } from 'react-native';

import { PAPER_ROOT } from '~/utils/paperArt';
import { API_URL } from '@/lib/config';
import { thumbnails } from '@/lib/paperAssets';

/** The local thumbnail stays in place if the device is offline or the server is older. */
export const PaperCover = ({ artKey }: { artKey: string }) => {
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  const scale = PixelRatio.get() > 2 ? 3 : 2;
  const uri = `${API_URL}${PAPER_ROOT}/headers/${artKey}/${theme}@${scale}x.webp`;
  return (
    <Image
      key={uri}
      style={StyleSheet.absoluteFill}
      placeholder={thumbnails[artKey]![theme]}
      placeholderContentFit="cover"
      source={{ uri }}
      contentFit="cover"
      cachePolicy="memory-disk"
      transition={200}
      accessible={false}
    />
  );
};
