import { Image } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useColorScheme, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { type PaidReceipt, explanationMoney } from '~/utils/explanation';
import { ModalHeader, Text } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { spacing } from '@/theme/tokens';

export const PaidStamp = ({ receipt, done }: { receipt: PaidReceipt; done: () => void }) => {
  const { t } = useTranslation();
  const dark = 'dark' === useColorScheme();
  const reduced = useReducedMotion();
  const [ready, setReady] = useState(false);
  const scale = useSharedValue(reduced ? 1 : 1.55);
  const press = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  useEffect(() => {
    if (!ready) return;
    if (!reduced)
      scale.set(
        withSequence(
          withTiming(0.9, { duration: 160, easing: Easing.in(Easing.quad) }),
          withSpring(1, { duration: 245, dampingRatio: 0.55 }),
        ),
      );
    const impact = setTimeout(haptics.medium, reduced ? 0 : 150);
    return () => clearTimeout(impact);
  }, [ready, reduced, scale]);
  return (
    <>
      <ModalHeader
        title={t('explanation.recorded')}
        confirm={{ label: t('groups.done'), onPress: done }}
      />
      <View style={styles.content}>
        <Animated.View style={press}>
          <Image
            source={
              dark
                ? require('../../../../public/paper/v3/thumbs/paid/paid-dark.webp')
                : require('../../../../public/paper/v3/thumbs/paid/paid-light.webp')
            }
            onDisplay={() => setReady(true)}
            style={styles.stamp}
            accessible={false}
          />
        </Animated.View>
        <Text variant="headline" align="center">
          {t(receipt.paying ? 'explanation.paid' : 'explanation.received', { name: receipt.name })}
        </Text>
        <Text variant="largeTitle" tabular adjustsFontSizeToFit numberOfLines={1}>
          {explanationMoney(BigInt(receipt.cents), receipt.currency)}
        </Text>
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[4],
    gap: spacing[2],
  },
  stamp: { width: 252, height: 144, marginBottom: spacing[3] },
});
