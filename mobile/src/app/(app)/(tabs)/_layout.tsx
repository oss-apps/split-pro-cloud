import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { icons, tabIcon } from '@/components/ui';
import { Dock, destinations } from '@/components/ui/Dock';
import { tabBarOptions } from '@/theme/navigation';

const TabsLayout = () => {
  const { t } = useTranslation();

  if ('ios' === Platform.OS) {
    return (
      <Tabs
        screenOptions={{ headerShown: false }}
        tabBar={({ state, navigateToTab, emitter }) => (
          <Dock
            active={state.routes[state.index]?.name.slice(1, -1) ?? ''}
            onSelect={(name) => {
              const route = state.routes.find((item) => item.name === `(${name})`);
              if (!route) return;
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (route !== state.routes[state.index] && !event.defaultPrevented)
                navigateToTab(route.key);
            }}
          />
        )}
      >
        {destinations.map(([name]) => (
          <Tabs.Screen key={name} name={`(${name})`} />
        ))}
      </Tabs>
    );
  }

  return (
    <NativeTabs {...tabBarOptions}>
      <NativeTabs.Trigger name="(balances)">
        <NativeTabs.Trigger.Icon {...tabIcon(icons.balances, icons.balancesSelected)} />
        <NativeTabs.Trigger.Label>{t('tabs.balances')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(groups)">
        <NativeTabs.Trigger.Icon {...tabIcon(icons.groups, icons.groupsSelected)} />
        <NativeTabs.Trigger.Label>{t('tabs.groups')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(activity)">
        <NativeTabs.Trigger.Icon {...tabIcon(icons.activity)} />
        <NativeTabs.Trigger.Label>{t('tabs.activity')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(account)">
        <NativeTabs.Trigger.Icon {...tabIcon(icons.account, icons.accountSelected)} />
        <NativeTabs.Trigger.Label>{t('tabs.account')}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
};

export default TabsLayout;
