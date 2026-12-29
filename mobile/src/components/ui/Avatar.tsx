import { Image } from 'expo-image';
import React, { useState } from 'react';
import { StyleSheet, useColorScheme, useWindowDimensions } from 'react-native';

import { groupArt, paperFace, portraitCut } from '~/utils/paperArt';
import { paperFaces, thumbnails } from '@/lib/paperAssets';
import { colors, radii } from '@/theme/tokens';

import { imageSource, shouldShowImage } from './avatarImage';

export interface AvatarProps {
  id: number;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  size?: number;
  group?: boolean;
  artKey?: string | null;
}

export const Avatar: React.FC<AvatarProps> = ({
  id,
  name,
  email,
  image,
  size = 40,
  group,
  artKey,
}) => {
  // The URL that failed, not a flag: a new photo URL gets its own try.
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const label = name?.trim() || email?.trim() || '';
  const theme = 'dark' === useColorScheme() ? 'dark' : 'light';
  const { scale } = useWindowDimensions();
  const shape = {
    width: size,
    height: size,
    borderRadius: group ? Math.min(radii.md, size / 4) : size / 2,
  };

  if (shouldShowImage(image, failedImage)) {
    return (
      <Image
        source={imageSource(image)}
        style={[styles.base, shape]}
        accessibilityLabel={label}
        onError={() => setFailedImage(image)}
      />
    );
  }

  const source = group
    ? thumbnails[groupArt({ id, name: name ?? '', artKey })]![theme]
    : paperFaces[`${paperFace(id, theme)}-${portraitCut(size, scale)}.webp`]!;
  return <Image source={source} style={[styles.base, shape]} accessibilityLabel={label} />;
};

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
    backgroundColor: colors.fill,
  },
});
