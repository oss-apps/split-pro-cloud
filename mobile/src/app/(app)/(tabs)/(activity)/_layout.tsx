import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { screenLayout } from '@/components/ui/ScreenInsets';
import { useTwoPane } from '@/lib/twoPane';
import {
  groupedScreenOptions,
  stackScreenOptions,
  tabRootOptions,
  twoPaneRootOptions,
} from '@/theme/navigation';

const ActivityLayout = () => {
  const { t } = useTranslation();
  const twoPane = useTwoPane();

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="activity"
        options={{
          ...tabRootOptions,
          title: t('tabs.activity'),
          ...(twoPane ? twoPaneRootOptions : null),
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
