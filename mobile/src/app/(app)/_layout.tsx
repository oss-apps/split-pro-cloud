import { type NativeStackNavigationOptions, Stack, usePathname } from 'expo-router';
import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';

import { useCurrentUser } from '@/components/expense/useCurrentUser';
import { useOpenPendingLink } from '@/providers/usePendingLink';
import { usePushNotifications } from '@/providers/usePushNotifications';
import { useTwoPaneSync } from '@/components/twoPane/TwoPaneSync';
import { OverSheetBack } from '@/components/ui/OverSheetBack';
import { screenLayout } from '@/components/ui/ScreenInsets';
import { canReview, reviewPrompt } from '@/lib/storeReview';
import { useTwoPane } from '@/lib/twoPane';
import { groupedScreenOptions, opaqueHeaderOptions, stackScreenOptions } from '@/theme/navigation';

// A screen opened from a link at launch still has the tabs to go back to.
export const unstable_settings = {
  anchor: '(tabs)',
};

/** Every screen here can open over a sheet, from a link or a notification. */
const layoutWithBack: typeof screenLayout = ({ children, route }) =>
  screenLayout({
    route,
    // The screen comes first: its scroll view has to be the first view.
    children: (
      <>
        {children}
        <OverSheetBack />
      </>
    ),
  });

/** Signed-in screens: the tabs plus every detail screen and modal pushed on top of them. */
const AppLayout = () => {
  const { t } = useTranslation();
  const userId = useCurrentUser()?.id;
  const pathname = usePathname();
  // A shortcut can return to a screen without a card. Don't carry an offer past that screen.
  useEffect(() => {
    if ('/add' !== pathname && '/settle-up' !== pathname) return reviewPrompt.dismiss;
  }, [pathname]);

  useEffect(() => {
    if (!canReview || !userId) return;
    void reviewPrompt.record(userId, 'open');
    const subscription = AppState.addEventListener('change', (state) => {
      if ('background' === state) reviewPrompt.dismiss();
    });
    return () => {
      subscription.remove();
      reviewPrompt.dismiss();
    };
  }, [userId]);
  usePushNotifications();
  useOpenPendingLink();
  useTwoPaneSync();
  // With two panes these screens open in the right pane: their route closes at once, unseen.
  const inPane = useTwoPane() ? ({ animation: 'none' } as const) : null;

  return (
    <Stack screenOptions={stackScreenOptions} screenLayout={layoutWithBack}>
      {/* A screen that opens as a sheet goes in SHEET_ROUTES (lib/sheets.ts) too. */}
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="balances/[friendId]"
        options={{ title: '', ...groupedScreenOptions, ...inPane }}
      />
      <Stack.Screen
        name="groups/[groupId]"
        options={{ title: t('screens.group'), ...groupedScreenOptions, ...inPane }}
      />
      <Stack.Screen
        name="groups/new"
        options={{
          presentation: 'modal',
          title: t('groups.create_title'),
          ...groupedScreenOptions,
        }}
      />
      <Stack.Screen
        name="groups/[groupId]/info"
        options={{ title: t('groups.info'), ...groupedScreenOptions }}
      />
      <Stack.Screen
        name="groups/[groupId]/stats"
        options={{ title: t('stats.title'), ...groupedScreenOptions }}
      />
      <Stack.Screen
        name="groups/[groupId]/add-members"
        options={{ presentation: 'modal', title: t('groups.add_members'), ...groupedScreenOptions }}
      />
      <Stack.Screen
        name="groups/[groupId]/default-split"
        options={{
          presentation: 'modal',
          title: t('groups.default_split'),
          ...groupedScreenOptions,
        }}
      />
      <Stack.Screen name="join-group" options={{ headerShown: false, title: '' }} />
      <Stack.Screen
        name="expenses/[expenseId]"
        options={{ title: t('screens.expense'), ...groupedScreenOptions, ...inPane }}
      />
      <Stack.Screen
        name="add"
        options={{
          presentation: 'ios' === Platform.OS ? 'modal' : 'fullScreenModal',
          title: t('screens.add_expense'),
          ...groupedScreenOptions,
          ...inPane,
        }}
      />
      <Stack.Screen name="new" options={{ headerShown: false }} />
      {/*
        The account tab's forms. Opaque headers, as a transparent header in a sheet covers the top of
        the content on iOS. Here rather than in the tab's stack, so they cover the tab bar on Android.
      */}
      <Stack.Screen
        name="edit-profile"
        options={{
          ...groupedScreenOptions,
          ...opaqueHeaderOptions,
          presentation: 'modal',
          title: t('account.edit_details'),
        }}
      />
      <Stack.Screen
        name="feedback"
        options={{
          ...groupedScreenOptions,
          ...opaqueHeaderOptions,
          presentation: 'modal',
          title: t('account.feedback'),
        }}
      />
      <Stack.Screen
        name="delete-account"
        options={{
          ...groupedScreenOptions,
          ...opaqueHeaderOptions,
          presentation: 'modal',
          title: t('account.delete_account'),
        }}
      />
      <Stack.Screen
        name="settle-up"
        options={{
          // Android's form sheet is a bare bottom sheet without the native header that holds
          // Close and Save, so it's a full-screen dialog there like the other flows.
          ...Platform.select<NativeStackNavigationOptions>({
            ios: {
              presentation: 'formSheet',
              sheetAllowedDetents: [0.6, 1],
              sheetGrabberVisible: true,
            },
            default: { presentation: 'modal' },
          }),
          title: t('screens.settle_up'),
          ...groupedScreenOptions,
        }}
      />
    </Stack>
  );
};

export default AppLayout;
