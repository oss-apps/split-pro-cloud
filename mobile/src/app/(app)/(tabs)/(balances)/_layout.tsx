import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { screenLayout } from '@/components/ui/ScreenInsets';
import { isPad, useLayoutMode } from '@/lib/twoPane';
import {
  ownTitleIPadOptions,
  stackScreenOptions,
  tabRootOptions,
  twoPaneRootOptions,
} from '@/theme/navigation';

const BalancesLayout = () => {
  const { t } = useTranslation();
  // Two panes, or iPad's one column: the list shows its own title.
  const ownTitle = 'phone' !== useLayoutMode();

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="balances"
        options={{
          ...tabRootOptions,
          title: 'android' === Platform.OS ? '' : t('tabs.balances'),
          ...(ownTitle ? twoPaneRootOptions : null),
          ...(ownTitle && isPad ? ownTitleIPadOptions : null),
        }}
      />
    </Stack>
  );
};

export default BalancesLayout;
