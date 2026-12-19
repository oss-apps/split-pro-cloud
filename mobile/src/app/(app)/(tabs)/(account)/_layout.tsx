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

// Edit profile, feedback and delete account are modals in (app)/_layout.tsx, over the tab bar.
const AccountLayout = () => {
  const { t } = useTranslation();
  // Two panes, or iPad's one column: the list shows its own title.
  const ownTitle = 'phone' !== useLayoutMode();

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={screenLayout}>
      <Stack.Screen
        name="account"
        options={{
          ...tabRootOptions,
          ...groupedScreenOptions,
          title: t('tabs.account'),
          ...(ownTitle ? twoPaneRootOptions : null),
          ...(ownTitle && isPad ? ownTitleIPadOptions : null),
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
