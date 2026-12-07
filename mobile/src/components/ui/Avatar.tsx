import { Image } from 'expo-image';
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme/tokens';

import { shouldShowImage } from './avatarImage';
import { GeneratedAvatar } from './GeneratedAvatar';

export interface AvatarProps {
  name?: string | null;
  /** Seeds the generated avatar when there is no name, like the web. */
  email?: string | null;
  image?: string | null;
  size?: number;
  /** A group: the web draws groups without an image with a different pattern. */
  group?: boolean;
}

/**
 * User or group avatar: the image if there is one, otherwise the same generated picture as the
 * web (boring-avatars, seeded with `name ?? email ?? ''` for people and the name for groups).
 */
export const Avatar: React.FC<AvatarProps> = ({ name, email, image, size = 40, group = false }) => {
  // The URL that failed, not a flag: a new photo URL gets its own try.
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const label = name?.trim() || email?.trim() || '';
  const shape = { width: size, height: size, borderRadius: size / 2 };

  if (shouldShowImage(image, failedImage)) {
    return (
      <Image
        source={{ uri: image }}
        style={[styles.base, shape]}
        accessibilityLabel={label}
        onError={() => setFailedImage(image)}
      />
    );
  }

  return (
    <View style={[styles.base, shape]} accessibilityLabel={label}>
      <GeneratedAvatar
        seed={group ? (name ?? undefined) : (name ?? email ?? '')}
        variant={group ? 'bauhaus' : 'beam'}
        size={size}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
    backgroundColor: colors.fill,
  },
});
