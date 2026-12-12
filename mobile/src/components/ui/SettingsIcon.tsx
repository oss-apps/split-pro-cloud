import React from 'react';
import { type ColorValue, Platform, StyleSheet, View } from 'react-native';

import { colors } from '@/theme/tokens';

import { Icon, type IconName } from './Icon';

/** Width of the icon slot, for `rowInset(SETTINGS_ICON_SIZE)`. */
export const SETTINGS_ICON_SIZE = Platform.select({ ios: 30, default: 24 });

export interface SettingsIconProps {
  name?: IconName;
  /** Custom content instead of a symbol, e.g. a brand logo. */
  children?: (tint: ColorValue) => React.ReactNode;
}

/**
 * A row icon like Settings': an ink symbol on a muted tile on iOS, a plain Material
 * symbol on Android (Material settings lists don't color their icons).
 */
export const SettingsIcon: React.FC<SettingsIconProps> = ({ name, children }) => {
  if ('ios' !== Platform.OS) {
    return (
      <View style={styles.plain}>
        {children
          ? children(colors.secondaryLabel)
          : name && <Icon name={name} size={24} color={colors.secondaryLabel} />}
      </View>
    );
  }

  return (
    <View style={styles.tile}>
      {children
        ? children(colors.label)
        : name && <Icon name={name} size={17} weight="semibold" color={colors.label} />}
    </View>
  );
};

const styles = StyleSheet.create({
  tile: {
    width: SETTINGS_ICON_SIZE,
    height: SETTINGS_ICON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.tertiaryFill,
    borderRadius: 7,
    borderCurve: 'continuous',
  },
  plain: {
    width: SETTINGS_ICON_SIZE,
    height: SETTINGS_ICON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
