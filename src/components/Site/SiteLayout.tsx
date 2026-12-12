import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';
import { BrandMark } from '~/components/BrandMark';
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

const NAV_LINKS = [
  { href: '/#assistant', label: 'AI assistants' },
  { href: '/#apps', label: 'Apps' },
  { href: QUICK_SPLIT_PATH, label: 'Quick split' },
  { href: DOCS_PATH, label: 'Docs' },
  { href: GITHUB_URL, label: 'GitHub' },
  { href: '/auth/signin', label: 'Sign in' },
] as const;

export const SiteLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div data-site className={cn('min-h-screen bg-paper tracking-[-0.01em] text-ink')}>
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
          className="absolute right-0 top-full z-40 grid min-w-48 rounded-xl bg-sheet px-6 py-3 shadow-menu md:hidden"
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
