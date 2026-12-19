import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { screenLayout } from '@/components/ui/ScreenInsets';
import { isPad, useLayoutMode } from '@/lib/twoPane';
import {
  groupedScreenOptions,
  stackScreenOptions,
  tabRootOptions,
  ownTitleIPadOptions,
  twoPaneRootOptions,
} from '@/theme/navigation';

const ActivityLayout = () => {
  const { t } = useTranslation();
  // Two panes, or iPad's one column: the list shows its own title.
  const ownTitle = 'phone' !== useLayoutMode();

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="activity"
        options={{
          ...tabRootOptions,
          title: t('tabs.activity'),
          ...(ownTitle ? twoPaneRootOptions : null),
          ...(ownTitle && isPad ? ownTitleIPadOptions : null),
        }}
      />
      <Stack.Screen
        name="stats"
        options={{ title: t('stats.personal_title'), ...groupedScreenOptions }}
      />
    </Stack>
  );
};

export default ActivityLayout;
