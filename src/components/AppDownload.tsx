import { Smartphone, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '~/components/Site/constants';
import { Button } from '~/components/ui/button';
import { AppDrawer } from '~/components/ui/drawer';
import { cn } from '~/lib/utils';

export type DevicePlatform = 'ios' | 'android' | 'desktop';

// New key for the store card, so people who dismissed the old beta card see it once more.
const dismissKey = (platform: DevicePlatform) => `splitpro:app-store-card-dismissed:${platform}`;

const detectPlatform = (): DevicePlatform => {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) {
    return 'android';
  }
  // iPadOS reports a Mac user agent, so a touch screen is what gives it away.
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && 1 < navigator.maxTouchPoints)) {
    return 'ios';
  }
  return 'desktop';
};

/** The device platform, or null until mounted, so the server render and first client render match. */
export const useDevicePlatform = () => {
  const [platform, setPlatform] = useState<DevicePlatform | null>(null);

  useEffect(() => {
    setPlatform(detectPlatform());
  }, []);

  return platform;
};

export const AppleLogo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 384 512" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
  </svg>
);

export const AndroidLogo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M17.6 9.48l1.84-3.18a.38.38 0 00-.66-.38l-1.86 3.22a11.4 11.4 0 00-9.84 0L5.22 5.92a.38.38 0 00-.66.38L6.4 9.48A10.8 10.8 0 001 18h22a10.8 10.8 0 00-5.4-8.52zM7 15.25a1.25 1.25 0 111.25-1.25A1.25 1.25 0 017 15.25zm10 0A1.25 1.25 0 1118.25 14 1.25 1.25 0 0117 15.25z" />
  </svg>
);

const StoreLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className="text-primary underline-offset-4 hover:underline"
  >
    {children}
  </a>
);

const AppStoreButton: React.FC = () => (
  <Button asChild size="sm" className="gap-2">
    <a href={IOS_APP_STORE_URL} target="_blank" rel="noreferrer">
      <AppleLogo className="h-4 w-4 -translate-y-px" />
      App Store
    </a>
  </Button>
);

const GooglePlayButton: React.FC = () => (
  <Button asChild size="sm" className="gap-2">
    <a href={ANDROID_PLAY_STORE_URL} target="_blank" rel="noreferrer">
      <AndroidLogo className="h-4 w-4" />
      Google Play
    </a>
  </Button>
);

/** Dismissible card on the Balances page pointing at the app store for this device. */
export const AppDownloadCard: React.FC<{ className?: string }> = ({ className }) => {
  const { t } = useTranslation();
  const platform = useDevicePlatform();
  // Hidden until we've read localStorage, so it never flashes for people who dismissed it.
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (null === platform) {
      return;
    }
    try {
      setDismissed('1' === localStorage.getItem(dismissKey(platform)));
    } catch {
      setDismissed(false);
    }
  }, [platform]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    if (null === platform) {
      return;
    }
    try {
      localStorage.setItem(dismissKey(platform), '1');
    } catch {
      // Private mode or storage disabled: it's hidden until the next reload, which is fine.
    }
  }, [platform]);

  if (null === platform || dismissed) {
    return null;
  }

  const closeButton = (
    <button
      type="button"
      onClick={dismiss}
      aria-label={t('app_download.dismiss')}
      className="-m-1 shrink-0 p-1 text-muted-foreground hover:text-foreground"
    >
      <X className="h-4 w-4" />
    </button>
  );

  if ('desktop' === platform) {
    return (
      <div
        className={cn(
          'flex items-center justify-between gap-3 text-sm text-muted-foreground',
          className,
        )}
      >
        <p>
          {t('app_download.get_phone_app')}{' '}
          <StoreLink href={IOS_APP_STORE_URL}>App Store</StoreLink> ·{' '}
          <StoreLink href={ANDROID_PLAY_STORE_URL}>Google Play</StoreLink>
        </p>
        {closeButton}
      </div>
    );
  }

  return (
    <div className={cn('flex items-center gap-3 rounded-2xl border px-4 py-3', className)}>
      <Smartphone className="h-5 w-5 shrink-0 text-primary" />
      <p className="min-w-0 flex-1 text-sm font-medium">{t('app_download.get_app')}</p>
      {'ios' === platform ? <AppStoreButton /> : <GooglePlayButton />}
      {closeButton}
    </div>
  );
};

/**
 * "Download App": on a phone, a plain link to that platform's store, which opens the store app.
 * On desktop there's no single store, so it opens a drawer with both.
 */
export const DownloadAppLink: React.FC<{ className?: string; children: React.ReactNode }> = ({
  className,
  children,
}) => {
  const { t } = useTranslation();
  const platform = useDevicePlatform();

  // Nothing until mounted, like AppDrawer, so it never renders the wrong kind of control.
  if (null === platform) {
    return null;
  }

  if ('desktop' !== platform) {
    return (
      <a
        href={'ios' === platform ? IOS_APP_STORE_URL : ANDROID_PLAY_STORE_URL}
        className={className}
      >
        {children}
      </a>
    );
  }

  return (
    <AppDrawer
      trigger={
        <button type="button" className={className}>
          {children}
        </button>
      }
      leftAction={t('common.close')}
      title={t('app_download.download_app')}
      className="h-[70vh]"
      shouldCloseOnAction
    >
      <div className="flex flex-col gap-4">
        <p>{t('app_download.drawer_description')}</p>
        <div className="flex flex-wrap gap-3">
          <AppStoreButton />
          <GooglePlayButton />
        </div>
      </div>
    </AppDrawer>
  );
};
