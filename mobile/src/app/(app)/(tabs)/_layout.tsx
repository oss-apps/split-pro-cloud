import { NativeTabs } from 'expo-router/native-tabs';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { icons, tabIcon } from '@/components/ui';
import { onSideBarsRelayout } from '@/components/ui/ScreenInsets';
import { tabBarOptions } from '@/theme/navigation';

/** If iOS doesn't lay the side bars out again by then, show the tab bar again anyway. */
const RELAYOUT_TIMEOUT = 2000;

/**
 * iPhone Duo, iOS 27: after a cold launch on the inner display in landscape there are no tabs.
 * UITabBarController makes its bar "available" while launching, before iOS has laid the bars out
 * on the side, and never builds the side tab bar (its floating bar container) after that, because
 * its availability doesn't change again. Hiding and showing the tab bar once, after iOS lays the
 * side bars out (a screen's side insets change, about 0.7s in), makes it build it. Without
 * animation, once, and only when the bars are on the side (the window has a side inset): never on
 * an iPhone in portrait, iPad or Android.
 */
const useSideTabBarFix = () => {
  const { left, right } = useSafeAreaInsets();
  const barsOnSide = 'ios' === Platform.OS && (0 < left || 0 < right);
  const [state, setState] = useState<'waiting' | 'hidden' | 'done'>('waiting');

  useEffect(() => {
    if (!barsOnSide || 'waiting' !== state) return undefined;
    const hide = () => setState('hidden');
    const unsubscribe = onSideBarsRelayout(hide);
    const timer = setTimeout(hide, RELAYOUT_TIMEOUT);
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [barsOnSide, state]);

  useEffect(() => {
    if ('hidden' !== state) return undefined;
    // Shown again on the next frame, once UIKit has applied the hide.
    const frame = requestAnimationFrame(() => setState('done'));
    return () => cancelAnimationFrame(frame);
  }, [state]);

  return 'hidden' === state;
};

/**
 * The system tab bar: UITabBar on iOS (Liquid Glass on iOS 26), Material navigation bar on
 * Android. Each tab is a group with its own native stack, for the large-title header. "Add expense"
 * isn't a tab: it's the "+" in each tab's navigation bar (a FAB on Android), see AddExpenseAction.
 */
const TabsLayout = () => {
  const { t } = useTranslation();
  const hidden = useSideTabBarFix();

  return (
    <NativeTabs
      {...tabBarOptions}
      hidden={hidden}
      unstable_nativeProps={{ ios: { tabBarHiddenAnimationEnabled: false } }}
    >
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
