import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { screenLayout } from '@/components/ui/ScreenInsets';
import { useTwoPane } from '@/lib/twoPane';
import { stackScreenOptions, tabRootOptions, twoPaneRootOptions } from '@/theme/navigation';

const GroupsLayout = () => {
  const { t } = useTranslation();
  const twoPane = useTwoPane();

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="groups"
        options={{
          ...tabRootOptions,
          title: 'android' === Platform.OS ? '' : t('tabs.groups'),
          ...(twoPane ? twoPaneRootOptions : null),
        }}
      />
    </Stack>
  );
};

export default GroupsLayout;
