import * as QuickActions from 'expo-quick-actions';
import { router, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { api } from '@/lib/api';
import { useAuthStore } from '@/store/authStore';

const icon = 'ios' === Platform.OS ? 'symbol:plus' : 'quick_add';
// Pixel Launcher truncates after about 25 characters; keep the name visible.
const suffix = 'android' === Platform.OS ? '_short' : '';

// Treat launcher intents as external input. Only allow the add form and its two target IDs.
const destination = ({ id }: QuickActions.Action) => {
  const match = /^add-(\d+)-(friend|group)-(\d+)$/.exec(id);
  if (!match) {
    return 'add' === id ? ('/add' as const) : ('/add?shortcut=invalid' as const);
  }
  return { pathname: '/add' as const, params: { shortcut: match[1], [`${match[2]}Id`]: match[3] } };
};

export const initialExpenseRoute = QuickActions.initial && destination(QuickActions.initial);

export const ExpenseShortcuts = () => {
  const { t } = useTranslation('shortcuts');
  const signedIn = useAuthStore((state) => 'signedIn' === state.status);
  const owner = useAuthStore((state) => state.user?.id);
  const pathname = usePathname();
  // ApiProvider manages app focus. Saving an expense invalidates user queries, too.
  const { data } = api.user.getRecentExpenseTargets.useQuery(undefined, {
    enabled: signedIn,
    refetchOnWindowFocus: 'always',
  });

  useEffect(() => {
    // A generic-only list retires named pins on Android. Don't publish one mid-refresh.
    if (signedIn && !data) return;
    const items =
      signedIn && owner && data?.length
        ? data.map(({ kind, id, name }) => ({
            id: `add-${owner}-${kind}-${id}`,
            title: t(`${kind}${suffix}`, { name }),
            icon,
          }))
        : [{ id: 'add', title: t('add'), icon }];
    void QuickActions.setItems(items).catch(console.warn);
  }, [data, owner, signedIn, t]);

  useEffect(() => {
    const subscription = QuickActions.addListener((action) => {
      if ('signedIn' !== useAuthStore.getState().status) {
        router.replace('/sign-in');
      } else if ('/add' === pathname) {
        // Removing the current form goes through its existing dirty-form guard.
        router.replace(destination(action));
      } else {
        router.push(destination(action));
      }
    });
    return () => subscription.remove();
  }, [pathname]);

  return null;
};
