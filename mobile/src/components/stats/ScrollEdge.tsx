import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { useSchemeColor } from '@/theme/tokens';

/** The soft edge at the bottom, ending where the content starts. */
const FADE = 8;

/**
 * The page behind the transparent iOS header, so content scrolling under it never reads through the
 * two-line title or the status bar, with a short fade below the bar. At rest it only covers the
 * page itself. iOS only: Android headers are opaque.
 */
export const ScrollEdge: React.FC<{
  /** Where the content starts, measured on screen (below the status and navigation bars). */
  height: number;
}> = ({ height }) => {
  const background = useSchemeColor('groupedBackground');
  if ('ios' !== Platform.OS || height <= FADE) return null;
  return (
    <View pointerEvents="none" style={[styles.edge, { height }]}>
      <Svg width="100%" height={height}>
        <Defs>
          <LinearGradient id="stats-edge" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={background} stopOpacity={1} />
            <Stop
              offset={String((height - FADE) / height)}
              stopColor={background}
              stopOpacity={1}
            />
            <Stop offset="1" stopColor={background} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height={height} fill="url(#stats-edge)" />
      </Svg>
    </View>
  );
};

const styles = StyleSheet.create({
  edge: { position: 'absolute', top: 0, left: 0, right: 0 },
});
