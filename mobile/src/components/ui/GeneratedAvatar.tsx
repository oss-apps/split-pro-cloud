import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';

import { BAUHAUS_SIZE, BEAM_SIZE, getBauhausAvatar, getBeamAvatar } from '@/lib/generatedAvatar';

export type GeneratedAvatarVariant = 'beam' | 'bauhaus';

interface GeneratedAvatarProps {
  /** Seed, exactly as the web passes it to boring-avatars. */
  seed: string | undefined;
  variant: GeneratedAvatarVariant;
  size: number;
}

/**
 * The web's boring-avatars picture: "beam" (a face) for people, "bauhaus" (shapes) for groups.
 * The circle is clipped by the wrapping view, like the web's mask.
 */
const GeneratedAvatarBase: React.FC<GeneratedAvatarProps> = ({ seed, variant, size }) => {
  const shape = { width: size, height: size, borderRadius: size / 2 };

  return (
    <View style={[styles.clip, shape]}>
      {'beam' === variant ? <Beam seed={seed} size={size} /> : <Bauhaus seed={seed} size={size} />}
    </View>
  );
};

const Beam: React.FC<{ seed: string | undefined; size: number }> = ({ seed, size }) => {
  const data = useMemo(() => getBeamAvatar(seed), [seed]);

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${BEAM_SIZE} ${BEAM_SIZE}`} fill="none">
      <Rect width={BEAM_SIZE} height={BEAM_SIZE} fill={data.backgroundColor} />
      <Rect
        x={0}
        y={0}
        width={BEAM_SIZE}
        height={BEAM_SIZE}
        transform={data.wrapperTransform}
        fill={data.wrapperColor}
        rx={data.wrapperRadius}
      />
      <G transform={data.faceTransform}>
        {data.isMouthOpen ? (
          <Path d={data.mouthPath} stroke={data.faceColor} fill="none" strokeLinecap="round" />
        ) : (
          <Path d={data.mouthPath} fill={data.faceColor} />
        )}
        <Rect x={data.leftEyeX} y={14} width={1.5} height={2} rx={1} fill={data.faceColor} />
        <Rect x={data.rightEyeX} y={14} width={1.5} height={2} rx={1} fill={data.faceColor} />
      </G>
    </Svg>
  );
};

const Bauhaus: React.FC<{ seed: string | undefined; size: number }> = ({ seed, size }) => {
  const data = useMemo(() => getBauhausAvatar(seed), [seed]);
  const center = BAUHAUS_SIZE / 2;

  return (
    <Svg width={size} height={size} viewBox={`0 0 ${BAUHAUS_SIZE} ${BAUHAUS_SIZE}`} fill="none">
      <Rect width={BAUHAUS_SIZE} height={BAUHAUS_SIZE} fill={data.backgroundColor} />
      <Rect
        x={(BAUHAUS_SIZE - 60) / 2}
        y={(BAUHAUS_SIZE - 20) / 2}
        width={BAUHAUS_SIZE}
        height={data.bar.height}
        fill={data.bar.color}
        transform={data.bar.transform}
      />
      <Circle
        cx={center}
        cy={center}
        r={BAUHAUS_SIZE / 5}
        fill={data.circle.color}
        transform={data.circle.transform}
      />
      <Line
        x1={0}
        y1={center}
        x2={BAUHAUS_SIZE}
        y2={center}
        strokeWidth={2}
        stroke={data.line.color}
        transform={data.line.transform}
      />
    </Svg>
  );
};

/** Memoized: long lists re-render rows often, but a seed's picture never changes. */
export const GeneratedAvatar = React.memo(GeneratedAvatarBase);

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
  },
});
