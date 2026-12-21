import { emptyCopy, emptyNotice } from '@/i18n/empty';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Linking, Switch } from 'react-native';

import { EmptyState, ListRow, Section, SettingsIcon, Spinner, icons, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { confirmAction, showMessage } from '@/lib/dialogs';
import { type PushState, disablePush, enablePush, getPushState } from '@/lib/push';
import { useAuthStore } from '@/store/authStore';
import { colors } from '@/theme/tokens';

/**
 * The monthly balance summary email, on or off (the email's unsubscribe link turns it off too).
 */
const MonthlySummaryRow: React.FC = () => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const preferences = api.user.getNotificationPreferences.useQuery();
  const update = api.user.setNotificationPreference.useMutation({
    onSuccess: (data) => utils.user.getNotificationPreferences.setData(undefined, data),
    onError: (error) => {
      console.warn(error);
      toast.error(t('account.monthly_summary_failed'));
    },
  });
  const stored = preferences.data?.find(
    (setting) => 'MONTHLY_SUMMARY' === setting.kind && 'EMAIL' === setting.channel,
  );
  const value = update.isLoading ? !!update.variables?.enabled : !!stored?.enabled;

  return (
    <ListRow
      left={<SettingsIcon name={icons.mail} />}
      title={t('account.monthly_summary')}
      subtitle={t('account.monthly_summary_hint')}
      right={
        stored ? (
          <Switch
            value={value}
            onValueChange={(enabled) =>
              update.mutate({ kind: 'MONTHLY_SUMMARY', channel: 'EMAIL', enabled })
            }
            disabled={update.isLoading}
            trackColor={{ true: colors.tint }}
            accessibilityLabel={t('account.monthly_summary')}
            testID="monthly-summary-switch"
          />
        ) : (
          <Spinner />
        )
      }
    />
  );
};

/**
 * The account screen's Notifications section: this phone's push notifications (the native take
 * on the web's src/components/Account/NotificationSettings.tsx) and the monthly summary email.
 * Turning push on shows the system permission prompt; if notifications were denied before, an
 * alert offers to open Settings.
 */
export const NotificationsSection: React.FC = () => {
  const { t } = useTranslation();
  const sessionToken = useAuthStore((state) => state.token);
  const [state, setState] = useState<PushState | null>(null);
  /** The value the switch moved to while the change is in flight. */
  const [pending, setPending] = useState<boolean | null>(null);

  const refresh = useCallback(() => {
    getPushState()
      .then(setState)
      .catch((error: unknown) => {
        console.warn(error);
        setState('unsupported');
      });
  }, []);

  // The user may change the permission in Settings while the app is in the background.
  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener('change', (appState) => {
      if ('active' === appState) {
        refresh();
      }
    });
    return () => subscription.remove();
  }, [refresh]);

  const turnOn = async (token: string) => {
    const result = await enablePush(token);

    if ('enabled' === result) {
      toast.success(t('notifications.enabled'));
      return;
    }

    if ('denied' === result) {
      const { title, line, button } = emptyCopy(t, 'notifications-denied');
      confirmAction({
        title,
        message: line,
        confirmLabel: button!,
        cancelLabel: t('common.cancel'),
        onConfirm: () => void Linking.openSettings().catch(console.warn),
      });
      return;
    }

    showMessage(
      'unsupported' === result
        ? emptyCopy(t, 'notifications-unsupported').title
        : t('notifications.title'),
      'unsupported' === result
        ? emptyCopy(t, 'notifications-unsupported').line
        : t('notifications.unavailable'),
      t('notifications.ok'),
    );
  };

  const toggle = async (value: boolean) => {
    if (!sessionToken) {
      return;
    }

    setPending(value);

    try {
      if (value) {
        await turnOn(sessionToken);
      } else {
        await disablePush(sessionToken);
        toast.success(t('notifications.disabled'));
      }
    } catch (error) {
      console.warn(error);
      toast.error(t('notifications.failed'));
    } finally {
      setPending(null);
      refresh();
    }
  };

  const isUnsupported = 'unsupported' === state;
  const isOff = 'disabled' === state || 'undetermined' === state;

  return (
    <Section
      header={t('notifications.title')}
      footer={
        isUnsupported
          ? emptyNotice(t, 'notifications-unsupported')
          : 'denied' === state
            ? emptyNotice(t, 'notifications-denied')
            : isOff
              ? undefined
              : t('notifications.hint')
      }
    >
      <ListRow
        left={<SettingsIcon name={icons.notifications} />}
        title={t('account.notifications_phone')}
        right={
          null === state ? (
            <Spinner />
          ) : (
            <Switch
              value={pending ?? 'enabled' === state}
              onValueChange={(value) => void toggle(value)}
              disabled={isUnsupported || null !== pending}
              trackColor={{ true: colors.tint }}
              accessibilityLabel={t('account.notifications_phone')}
              testID="phone-notifications-switch"
            />
          )
        }
      />
      {isOff ? <EmptyState compact id="notifications-off" /> : null}
      <MonthlySummaryRow />
    </Section>
  );
};
