import * as QuickActions from 'expo-quick-actions';
import { router } from 'expo-router';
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
  const match = /^add-(friend|group)-(\d+)$/.exec(id);
  if (!match) {
    return '/add' as const;
  }
  return { pathname: '/add' as const, params: { [`${match[1]}Id`]: match[2] } };
};

export const initialExpenseRoute = QuickActions.initial && destination(QuickActions.initial);

export const ExpenseShortcuts = () => {
  const { t } = useTranslation();
  const signedIn = useAuthStore((state) => 'signedIn' === state.status);
  // ApiProvider manages app focus. Saving an expense invalidates user queries, too.
  const { data } = api.user.getRecentExpenseTargets.useQuery(undefined, {
    enabled: signedIn,
    refetchOnWindowFocus: 'always',
  });

  useEffect(() => {
    const items =
      signedIn && data?.length
        ? data.map(({ kind, id, name }) => ({
            id: `add-${kind}-${id}`,
            title: t(`quick_actions.${kind}${suffix}`, { name }),
            icon,
          }))
        : [{ id: 'add', title: t('quick_actions.add'), icon }];
    void QuickActions.setItems(items).catch(console.warn);
  }, [data, signedIn, t]);

  useEffect(() => {
    const subscription = QuickActions.addListener((action) => {
      router.push('signedIn' === useAuthStore.getState().status ? destination(action) : '/sign-in');
    });
    return () => subscription.remove();
  }, []);

  return null;
};
