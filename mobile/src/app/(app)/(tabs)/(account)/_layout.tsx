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

// Edit profile, feedback and delete account are modals in (app)/_layout.tsx, over the tab bar.
const AccountLayout = () => {
  const { t } = useTranslation();
  const twoPane = useTwoPane();

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="account"
        options={{
          ...tabRootOptions,
          ...groupedScreenOptions,
          title: t('tabs.account'),
          ...(twoPane ? twoPaneRootOptions : null),
        }}
      />
      <Stack.Screen
        name="language"
        options={{ ...groupedScreenOptions, title: t('account.language') }}
      />
      <Stack.Screen
        name="whats-new"
        options={{ ...tabRootOptions, ...groupedScreenOptions, title: t('whats_new.title') }}
      />
    </Stack>
  );
};

export default AccountLayout;
