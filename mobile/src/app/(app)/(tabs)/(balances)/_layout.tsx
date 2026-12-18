import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { screenLayout } from '@/components/ui/ScreenInsets';
import { stackScreenOptions, tabRootOptions } from '@/theme/navigation';

const BalancesLayout = () => {
  const { t } = useTranslation();

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="balances"
        options={{ ...tabRootOptions, title: 'android' === Platform.OS ? '' : t('tabs.balances') }}
      />
    </Stack>
  );
};

export default BalancesLayout;
