import type { Metadata } from 'next';
import { Inter_Tight } from 'next/font/google';
import { Provider } from '@/components/provider';
import { appName } from '@/lib/shared';
import umami from '@/umami.json';
import './global.css';

// The public site's typeface
const interTight = Inter_Tight({
  subsets: ['latin', 'latin-ext'],
});

export const metadata: Metadata = {
  metadataBase: new URL('https://splitpro.app'),
  title: { template: `%s | ${appName}`, default: appName },
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" className={interTight.className} suppressHydrationWarning>
      <head>{'production' === process.env.NODE_ENV ? <script {...umami} /> : null}</head>
      <body className="flex min-h-screen flex-col">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
