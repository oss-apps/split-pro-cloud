import { Inter_Tight } from 'next/font/google';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import { cn } from '~/lib/utils';
import { SiteLink, WRAP } from './blocks';
import {
  DOCS_PATH,
  GITHUB_URL,
  ISSUES_URL,
  QUICK_SPLIT_PATH,
  SPONSOR_URL,
  TWITTER_URL,
  UMAMI_SCRIPT_URL,
  UMAMI_WEBSITE_ID,
} from './constants';

// Close to the Helvetica Neue of the brand, with latin-ext for names in other languages.
const interTight = Inter_Tight({ subsets: ['latin', 'latin-ext'] });

const NAV_LINKS = [
  { href: '/#how-it-works', label: 'How it works' },
  { href: '/#apps', label: 'Apps' },
  { href: QUICK_SPLIT_PATH, label: 'Quick split' },
  { href: DOCS_PATH, label: 'Docs' },
  { href: GITHUB_URL, label: 'GitHub' },
  { href: '/auth/signin', label: 'Sign in' },
] as const;

export const SiteLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    data-site
    className={cn(interTight.className, 'min-h-screen bg-paper tracking-[-0.01em] text-ink')}
  >
    <style jsx global>{`
      html:has([data-site]) {
        font-family: ${interTight.style.fontFamily};
      }
    `}</style>
    <Head>
      <meta
        key="theme-color"
        name="theme-color"
        media="(prefers-color-scheme: light)"
        content="#e9ebea"
      />
      <meta
        key="theme-color-dark"
        name="theme-color"
        media="(prefers-color-scheme: dark)"
        content="#1d201f"
      />
      {'production' === process.env.NODE_ENV ? (
        <script
          defer
          src={UMAMI_SCRIPT_URL}
          data-website-id={UMAMI_WEBSITE_ID}
          data-domains="splitpro.app"
        ></script>
      ) : null}
    </Head>
    <a
      href="#content"
      className="sr-only left-4 top-4 z-50 rounded-lg bg-sheet px-4 py-3 focus:not-sr-only focus:absolute"
    >
      Skip to content
    </a>
    <SiteHeader />
    <div id="content">{children}</div>
    <SiteFooter />
  </div>
);

/** The stub mark: a receipt with a cut-out S. Takes the text colour. */
export const BrandMark: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="12 6 72 84" aria-hidden className={className} fill="currentColor">
    <path
      fillRule="evenodd"
      d="M12 6H84V90L72 80 60 90 48 80 36 90 24 80 12 90ZM68 33H56C55.6 28.7 52.6 26.5 47.6 26.5C43 26.5 40 28.4 40 31.3C40 34.4 43.2 35.5 50.6 37C64.2 39.8 69.2 44.4 69.2 53C69.2 63.4 60.8 70 48 70C34.7 70 26.7 63.5 26.3 52H39C39.6 57.3 42.9 59.6 48.4 59.6C53.6 59.6 56.7 57.6 56.7 54.5C56.7 51.3 53.6 50.1 45.3 48.3C33.1 45.6 27.7 41.1 27.7 32.6C27.7 22.9 36 16 48 16C60.6 16 67.6 22.1 68 33Z"
    />
  </svg>
);

export const Logo: React.FC<{ className?: string }> = ({ className }) => (
  <Link
    href="/"
    aria-label="SplitPro home"
    className={cn(
      'flex min-h-11 items-center gap-2 text-[25px] font-semibold tracking-[-0.045em] md:text-[29px]',
      className,
    )}
  >
    <BrandMark className="h-[29px] w-auto md:h-[33px]" />
    SplitPro
  </Link>
);

const SiteHeader = () => {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [router.asPath]);

  return (
    <header
      className={cn(WRAP, 'relative flex h-[78px] items-center justify-between md:h-[100px]')}
    >
      <Logo />
      <nav aria-label="Main" className="hidden items-center gap-4 text-base md:flex lg:gap-7">
        {NAV_LINKS.map((link) => (
          <SiteLink
            key={link.href}
            href={link.href}
            className="flex min-h-11 items-center underline-offset-4 hover:underline"
          >
            {link.label}
          </SiteLink>
        ))}
      </nav>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="site-menu"
        onClick={() => setOpen((value) => !value)}
        className="min-h-11 px-1 md:hidden"
      >
        {open ? 'Close' : 'Menu'}
      </button>
      {open ? (
        <nav
          id="site-menu"
          aria-label="Main"
          className="absolute right-0 top-full z-40 grid min-w-48 rounded-xl bg-sheet px-6 py-3 shadow-[0_12px_30px_-12px_#20222166] md:hidden"
        >
          {NAV_LINKS.map((link) => (
            <SiteLink key={link.href} href={link.href} className="flex min-h-11 items-center">
              {link.label}
            </SiteLink>
          ))}
        </nav>
      ) : null}
    </header>
  );
};

const FOOTER_COLUMNS = [
  {
    title: 'Product',
    links: [
      { href: '/balances', label: 'Open the app' },
      { href: QUICK_SPLIT_PATH, label: 'Quick split' },
      { href: '/#apps', label: 'Phone apps' },
      { href: '/blog/need-for-splitwise-alternative', label: 'Why SplitPro' },
      { href: ISSUES_URL, label: 'Report a problem' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { href: DOCS_PATH, label: 'Docs' },
      { href: '/changelog', label: 'Changelog' },
      { href: '/blog', label: 'Blog' },
      { href: '/faq', label: 'FAQ' },
      { href: '/blog/move-from-splitwise-to-splitpro', label: 'Move from Splitwise' },
      { href: '/blog/splitwise-alternatives', label: 'Splitwise alternatives' },
    ],
  },
  {
    title: 'Community',
    links: [
      { href: GITHUB_URL, label: 'GitHub' },
      { href: TWITTER_URL, label: 'X' },
      { href: SPONSOR_URL, label: 'Sponsor' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { href: '/privacy', label: 'Privacy' },
      { href: '/terms', label: 'Terms' },
      { href: `${GITHUB_URL}/blob/main/LICENSE`, label: 'MIT license' },
    ],
  },
] as const;

const SiteFooter = () => (
  <footer className="site-band bg-band py-12 text-band-ink md:pb-[92px] md:pt-[76px]">
    <div className={cn(WRAP, 'grid grid-cols-2 gap-6 lg:grid-cols-[2fr_repeat(4,1fr)] lg:gap-8')}>
      <div className="col-span-2 lg:col-span-1">
        <Logo />
        <p className="mt-3 max-w-[21ch] text-base text-band-soft">
          Free, open source expense splitting.
        </p>
      </div>
      {FOOTER_COLUMNS.map((column) => (
        <div key={column.title}>
          <h2 className="py-3 font-semibold">{column.title}</h2>
          <ul>
            {column.links.map((link) => (
              <li key={link.href}>
                <SiteLink
                  href={link.href}
                  className="flex min-h-11 items-center text-band-soft underline-offset-4 hover:text-band-ink hover:underline md:min-h-[38px]"
                >
                  {link.label}
                </SiteLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  </footer>
);
