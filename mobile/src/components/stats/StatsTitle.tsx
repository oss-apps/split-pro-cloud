import React from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';

/** A navigation bar title with a smaller line under it: "Stats" over the group's name. */
export const StatsTitle: React.FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
  <View style={styles.title} accessibilityRole="header">
    <Text variant="headline" numberOfLines={1}>
      {title}
    </Text>
    {subtitle ? (
      <Text variant="caption1" numberOfLines={1}>
        {subtitle}
      </Text>
    ) : null}
  </View>
);

const styles = StyleSheet.create({
  title: { alignItems: 'center', maxWidth: 240 },
});
