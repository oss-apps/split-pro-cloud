import { Mail, Smartphone } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { cn } from '~/lib/utils';
import { useAppStore } from '~/store/appStore';
import { api } from '~/utils/api';
import { emptyNotice } from '~/utils/emptyStates';

const base64ToUint8Array = (base64: string) => {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');

  const rawData = window.atob(b64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
};

/** A settings row with a switch. `checked` null while it's still loading. */
const SwitchRow = ({
  icon,
  label,
  hint,
  checked,
  busy,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  checked: boolean | null;
  busy?: boolean;
  onChange: (checked: boolean) => void;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={!!checked}
    disabled={null === checked || busy}
    onClick={() => onChange(!checked)}
    className="text-md flex w-full items-center justify-between gap-4 py-2 text-left font-medium hover:text-foreground/80 disabled:cursor-default"
  >
    <span className="flex items-center gap-4">
      {icon}
      <span className="flex flex-col">
        <span>{label}</span>
        {hint ? <span className="text-sm font-normal text-muted-foreground">{hint}</span> : null}
      </span>
    </span>
    <span
      aria-hidden
      className={cn(
        'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors',
        checked ? 'bg-primary' : 'bg-muted-foreground/30',
        null === checked && 'opacity-50',
      )}
    >
      <span
        className={cn(
          'inline-block h-5 w-5 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-[18px]' : 'translate-x-0.5',
        )}
      />
    </span>
  </button>
);

/**
 * This browser's push notifications. Only one browser per user gets them, the last to turn them on,
 * so the switch is on when the server has this browser's subscription, not just when it has one.
 */
const PhoneRow = () => {
  const { t } = useTranslation();
  const webPushPublicKey = useAppStore((s) => s.webPushPublicKey);
  const updatePushSubscription = api.user.updatePushNotification.useMutation();
  const utils = api.useUtils();
  /** This browser's subscription: null without one, undefined until we know. */
  const [endpoint, setEndpoint] = useState<string | null>();
  const savedEndpoint = api.user.getPushEndpoint.useQuery(undefined, { enabled: !!endpoint });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if ('undefined' === typeof window || !('serviceWorker' in navigator)) {
      setEndpoint(null);
      return;
    }
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => setEndpoint(sub?.endpoint ?? null))
      .catch((error) => {
        console.error(error);
        setEndpoint(null);
      });
  }, []);

  const subscribe = async () => {
    try {
      const result = await Notification.requestPermission();
      if ('granted' !== result) {
        return;
      }
      toast.success(t('notifications.granted'));
      try {
        const reg = await navigator.serviceWorker.ready;
        if (!webPushPublicKey) {
          toast.error(emptyNotice(t, 'notifications-unsupported'));
          return;
        }
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64ToUint8Array(webPushPublicKey),
        });
        await updatePushSubscription.mutateAsync({ subscription: JSON.stringify(sub) });
        utils.user.getPushEndpoint.setData(undefined, sub.endpoint);
        setEndpoint(sub.endpoint);
      } catch {
        toast.error(t('notifications.subscribe_failed'));
      }
    } catch {
      toast.error(t('notifications.request_failed'));
    }
  };

  const unsubscribe = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
        setEndpoint(null);
      }
    } catch {
      toast.error(t('notifications.unsubscribe_failed'));
    }
  };

  if (!webPushPublicKey) {
    return null;
  }

  const isOn = endpoint
    ? undefined === savedEndpoint.data
      ? null
      : savedEndpoint.data === endpoint
    : undefined === endpoint
      ? null
      : false;

  return (
    <SwitchRow
      icon={<Smartphone className="h-5 w-5 shrink-0 text-brand" />}
      label={t('account.notifications_phone')}
      checked={isOn}
      busy={busy}
      onChange={(checked) => {
        setBusy(true);
        void (checked ? subscribe() : unsubscribe()).finally(() => setBusy(false));
      }}
    />
  );
};

/** The monthly balance summary email. The email's unsubscribe link turns it off too. */
const MonthlySummaryRow = () => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const preferences = api.user.getNotificationPreferences.useQuery();
  const update = api.user.setNotificationPreference.useMutation({
    onSuccess: (data) => utils.user.getNotificationPreferences.setData(undefined, data),
    onError: () => toast.error(t('account.monthly_summary_failed')),
  });

  const stored = preferences.data?.find(
    (setting) => 'MONTHLY_SUMMARY' === setting.kind && 'EMAIL' === setting.channel,
  );
  const checked = update.isLoading ? !!update.variables?.enabled : stored?.enabled ?? null;

  return (
    <SwitchRow
      icon={<Mail className="h-5 w-5 shrink-0 text-brand" />}
      label={t('account.monthly_summary')}
      checked={checked}
      busy={update.isLoading}
      onChange={(enabled) => update.mutate({ kind: 'MONTHLY_SUMMARY', channel: 'EMAIL', enabled })}
    />
  );
};

/** Account's Notifications section: this device's push, and the monthly summary email. */
export const NotificationSettings = () => {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="notification-settings" className="flex flex-col gap-2">
      <h2 id="notification-settings" className="text-sm font-medium text-muted-foreground">
        {t('account.notifications')}
      </h2>
      <PhoneRow />
      <MonthlySummaryRow />
    </section>
  );
};
