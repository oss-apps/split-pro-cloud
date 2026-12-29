import { type Session } from 'next-auth';
import { SessionProvider, useSession } from 'next-auth/react';
import { type AppType } from 'next/app';
import { ThemeProvider } from '~/components/theme-provider';
import { api } from '~/utils/api';
import clsx from 'clsx';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { Toaster } from '~/components/ui/sonner';

import '~/styles/globals.css';
import { brandFont } from '~/styles/font';
import { type NextPageWithUser, type TranslatedPage } from '~/types';
import { LoadingSpinner } from '~/components/ui/spinner';
import { useEffect, useState } from 'react';
import { useAddExpenseStore } from '~/store/addStore';
import { useAppStore } from '~/store/appStore';
import { useAppConfig } from '~/hooks/useAppConfig';
import { useNewBuild } from '~/hooks/useNewBuild';
import { useAppLanguage, useEnglishOnly } from '~/utils/i18n';
import { getSafeCallbackPath } from '~/utils/callbackPath';
import { holdAnswers, isSomeoneElse, openFor } from '~/utils/pageUser';

const MyApp: AppType<{ session: Session | null }> = ({
  Component,
  pageProps: { session, ...pageProps },
}) => {
  useNewBuild();
  return (
    <main className={clsx(brandFont.className, 'h-full')}>
      <style jsx global>{`
        html {
          font-family: ${brandFont.style.fontFamily};
        }
      `}</style>
      <Head>
        <title key="title">SplitPro: split expenses with friends for free</title>
        <link rel="icon" href="/favicon.ico" />
        <meta name="application-name" content="SplitPro" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="SplitPro" />
        <meta
          key="description"
          name="description"
          content="Track shared expenses with friends and groups, see who owes whom, and settle up. Free and open source."
        />
        <meta name="format-detection" content="telephone=no" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="msapplication-tap-highlight" content="no" />

        <meta
          key="theme-color"
          name="theme-color"
          media="(prefers-color-scheme: light)"
          content="#f8f9f8"
        />
        <meta
          key="theme-color-dark"
          name="theme-color"
          media="(prefers-color-scheme: dark)"
          content="#242626"
        />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />

        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="apple-touch-icon" sizes="152x152" href="/icons/ios/152.png" />
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/ios/180.png" />
        <link rel="apple-touch-icon" sizes="167x167" href="/icons/ios/167.png" />

        <link rel="icon" type="image/svg+xml" href="/icon.svg" />
        <link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32x32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16x16.png" />
        <link rel="manifest" href="/manifest.json" />

        <meta key="twitter:card" name="twitter:card" content="summary_large_image" />
        <meta key="twitter:url" name="twitter:url" content="https://splitpro.app" />
        <meta key="twitter:title" name="twitter:title" content="SplitPro" />
        <meta
          key="twitter:description"
          name="twitter:description"
          content="Track shared expenses with friends and groups, see who owes whom, and settle up. Free and open source."
        />
        <meta
          key="twitter:image"
          name="twitter:image"
          content="https://splitpro.app/og-image.png"
        />
        <meta name="twitter:creator" content="@koushik" />
        <meta key="og:type" property="og:type" content="website" />
        <meta key="og:title" property="og:title" content="SplitPro" />
        <meta
          key="og:description"
          property="og:description"
          content="Track shared expenses with friends and groups, see who owes whom, and settle up. Free and open source."
        />
        <meta key="og:site_name" property="og:site_name" content="SplitPro" />
        <meta key="og:url" property="og:url" content="https://splitpro.app" />
        <meta key="og:image" property="og:image" content="https://splitpro.app/og-image.png" />
      </Head>
      <SessionProvider session={session}>
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <Toaster duration={1500} />
          {(Component as NextPageWithUser).auth ? (
            <Auth pageProps={pageProps} Page={Component as NextPageWithUser}></Auth>
          ) : (Component as TranslatedPage).translated ? (
            <Translated>
              <Component {...pageProps} />
            </Translated>
          ) : (
            <EnglishOnly>
              <Component {...pageProps} />
            </EnglishOnly>
          )}{' '}
        </ThemeProvider>
      </SessionProvider>
    </main>
  );
};

/** Shows in the user's language once it has loaded (English until then). */
const Translated: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  useAppLanguage();
  return <>{children}</>;
};

/** The public site and blog stay English. */
const EnglishOnly: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  useEnglishOnly();
  return <>{children}</>;
};

// NextAuth's default callback is absolute; our sign-in page accepts only local paths.
const redirectToSignIn = () => {
  // Offline, nobody could be asked: only a spinner shows, and next-auth doesn't ask again.
  if (!window.navigator.onLine) {
    window.addEventListener('online', () => window.location.reload(), { once: true });
    return;
  }
  const { pathname, search, hash } = window.location;
  const path = getSafeCallbackPath(pathname + search + hash) ?? '/balances';
  window.location.replace(`/auth/signin?callbackUrl=${encodeURIComponent(path)}`);
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Auth: React.FC<{ Page: NextPageWithUser; pageProps: any }> = ({ Page, pageProps }) => {
  const { isReady } = useRouter();
  const { status, data } = useSession({ required: true, onUnauthenticated: redirectToSignIn });
  useAppLanguage();
  const [showSpinner, setShowSpinner] = useState(false);

  const { setPreferredCurrency } = useAddExpenseStore((s) => s.actions);
  const { setWebPushPublicKey } = useAppStore((s) => s.actions);

  // In one request with the key, while the session loads: pages have it when they open
  useAppConfig();
  const { data: webPushPublicKey } = api.user.getWebPushPublicKey.useQuery();

  useEffect(() => {
    setTimeout(() => {
      setShowSpinner(true);
    }, 300);
  }, []);

  const utils = api.useUtils();
  useEffect(() => {
    if ('loading' === status) {
      holdAnswers();
      Page.prefetch?.(utils, window.location.pathname.split('/'));
    }
    // Only for the page that opens the app: later ones know the session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const userId = data?.user.id;
  const isOtherUser = isSomeoneElse(userId);
  useEffect(() => {
    if (isOtherUser) {
      window.location.reload();
    } else if (userId && isReady) {
      openFor(userId);
    }
  }, [isOtherUser, isReady, userId]);

  useEffect(() => {
    if (!userId) {
      return;
    }

    // Back can restore this page from memory after signing out, so it leaves hidden and shows again
    // only to the same user.
    const { style } = document.documentElement;
    const hide = () => {
      style.visibility = 'hidden';
    };
    const check = () => {
      if ('hidden' !== style.visibility) {
        return;
      }
      // no-store: an identical request (next-auth sends one now too) would wait for the first
      fetch('/api/auth/session', { cache: 'no-store' })
        .then((response) => response.json() as Promise<Partial<Session>>)
        .then(({ user }) => {
          if (userId !== user?.id) {
            throw new Error('Signed out');
          }
          style.visibility = '';
        })
        .catch(() => window.location.reload());
    };

    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', check);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', check);
    };
  }, [userId]);

  useEffect(() => {
    if (webPushPublicKey) {
      setWebPushPublicKey(webPushPublicKey);
    }
  }, [webPushPublicKey, setWebPushPublicKey]);

  useEffect(() => {
    if (status === 'authenticated') {
      // Only the default for new expenses: a session refetch must not change a form in progress.
      setPreferredCurrency(data.user.currency);
    }
  }, [status, data?.user, setPreferredCurrency]);

  // Without a session there is no `data`. Its `update` also makes the status 'loading', and the page
  // stays open meanwhile. Static pages don't know their URL's parameters on the first render.
  if (!data || !isReady) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        {showSpinner ? <LoadingSpinner className="text-primary" /> : null}
      </div>
    );
  }

  return isOtherUser ? null : <Page user={data.user} {...pageProps} />;
};

export default api.withTRPC(MyApp);
