import { type Session } from 'next-auth';
import { SessionProvider, useSession } from 'next-auth/react';
import { type AppType } from 'next/app';
import { Inter } from 'next/font/google';
import { ThemeProvider } from '~/components/theme-provider';
import { api } from '~/utils/api';
import clsx from 'clsx';
import Head from 'next/head';
import { Toaster } from 'sonner';

import '~/styles/globals.css';
import { type NextPageWithUser, type TranslatedPage } from '~/types';
import { LoadingSpinner } from '~/components/ui/spinner';
import { useEffect, useState } from 'react';
import { useAddExpenseStore } from '~/store/addStore';
import { useAppStore } from '~/store/appStore';
import { useAppLanguage, useEnglishOnly } from '~/utils/i18n';

// latin-ext covers Czech, Hungarian and Polish. Set on <html> too, so dialogs and toasts that render
// outside <main> use the same font.
const inter = Inter({ subsets: ['latin', 'latin-ext'] });

const MyApp: AppType<{ session: Session | null }> = ({
  Component,
  pageProps: { session, ...pageProps },
}) => {
  return (
    <main className={clsx(inter.className, 'h-full')}>
      <style jsx global>{`
        html {
          font-family: ${inter.style.fontFamily};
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
        <meta name="msapplication-config" content="/icons/browserconfig.xml" />
        <meta name="msapplication-TileColor" content="#2B5797" />
        <meta name="msapplication-tap-highlight" content="no" />

        <meta name="theme-color" content="#030711" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />

        <link rel="apple-touch-icon" href="/icons/ios/144.png" />
        <link rel="apple-touch-icon" sizes="152x152" href="/icons/ios/152.png" />
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/ios/180.png" />
        <link rel="apple-touch-icon" sizes="167x167" href="/icons/ios/167.png" />

        <link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32x32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/icons/favicon-16x16.png" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="mask-icon" href="/icons/safari-pinned-tab.svg" color="#5bbad5" />
        <link rel="shortcut icon" href="/favicon.ico" />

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
          content="https://splitpro.app/og_banner.png"
        />
        <meta name="twitter:creator" content="@KM_Koushik_" />
        <meta key="og:type" property="og:type" content="website" />
        <meta key="og:title" property="og:title" content="SplitPro" />
        <meta
          key="og:description"
          property="og:description"
          content="Track shared expenses with friends and groups, see who owes whom, and settle up. Free and open source."
        />
        <meta key="og:site_name" property="og:site_name" content="SplitPro" />
        <meta key="og:url" property="og:url" content="https://splitpro.app" />
        <meta key="og:image" property="og:image" content="https://splitpro.app/og_banner.png" />
      </Head>
      <SessionProvider session={session}>
        <ThemeProvider attribute="class" defaultTheme="dark">
          <Toaster toastOptions={{ duration: 1500 }} />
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Auth: React.FC<{ Page: NextPageWithUser; pageProps: any }> = ({ Page, pageProps }) => {
  const { status, data } = useSession({ required: true });
  useAppLanguage();
  const [showSpinner, setShowSpinner] = useState(false);

  const { setPreferredCurrency } = useAddExpenseStore((s) => s.actions);
  const { setWebPushPublicKey } = useAppStore((s) => s.actions);

  const { data: webPushPublicKey } = api.user.getWebPushPublicKey.useQuery();

  useEffect(() => {
    setTimeout(() => {
      setShowSpinner(true);
    }, 300);
  }, []);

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

  if (status === 'loading') {
    return (
      <div className="flex h-full w-full items-center justify-center">
        {showSpinner ? <LoadingSpinner className="text-primary" /> : null}
      </div>
    );
  }

  return <Page user={data.user} {...pageProps} />;
};

export default api.withTRPC(MyApp);
