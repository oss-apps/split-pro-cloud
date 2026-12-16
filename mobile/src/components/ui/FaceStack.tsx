import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, radii } from '@/theme/tokens';

import { Avatar, type AvatarProps } from './Avatar';
import { Text } from './Text';

type Face = AvatarProps & { id: number; splitShare?: number };

export const FaceStack = ({
  people,
  size = 32,
  toggle,
  onImage = false,
}: {
  people: Face[];
  size?: number;
  toggle?: (id: number) => void;
  onImage?: boolean;
}) => {
  const visible = people.slice(0, 5);
  return (
    <View style={styles.row}>
      {visible.map(({ id, name, email, image, splitShare }, index) => {
        const excluded = !!toggle && 0 === splitShare;
        const face = <Avatar id={id} name={name} email={email} image={image} size={size} />;
        const style = [
          styles.face,
          onImage && styles.onImage,
          { marginLeft: index ? -size / 4 : 0 },
          excluded && styles.excluded,
        ];
        return toggle ? (
          <Pressable
            key={id}
            accessibilityRole="checkbox"
            accessibilityLabel={name ?? email ?? ''}
            accessibilityState={{ checked: !excluded }}
            onPress={() => toggle(id)}
            hitSlop={{ top: 8, bottom: 8 }}
            style={style}
          >
            {face}
          </Pressable>
        ) : (
          <View key={id} style={style}>
            {face}
          </View>
        );
      })}
      {people.length > visible.length ? (
        <Text variant="footnote" color={onImage ? 'white' : undefined}>
          {' +'}
          {people.length - visible.length}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  face: { borderWidth: 1.5, borderRadius: radii.full, borderColor: colors.background },
  onImage: { borderColor: colors.white },
  excluded: { opacity: 0.35 },
});
