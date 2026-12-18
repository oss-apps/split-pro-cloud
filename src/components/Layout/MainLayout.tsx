/* eslint-disable @typescript-eslint/prefer-optional-chain */
import clsx from 'clsx';
import Head from 'next/head';
import { useTheme } from 'next-themes';
import { type LucideIcon } from 'lucide-react';
import React from 'react';
import {
  ChartPieIcon as SolidScaleIcon,
  UserGroupIcon as SolidUserGroupIcon,
  PlusCircleIcon as SolidPlusCircleIcon,
  UserCircleIcon as SolidUserCircleIcon,
  ListBulletIcon as SolidListBulletIcon,
} from '@heroicons/react/24/solid';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { BrandWordmark } from '~/components/BrandMark';
import { WhatsNewNavItem } from '~/components/WhatsNew/WhatsNew';

interface MainLayoutProps {
  title?: React.ReactNode;
  children: React.ReactNode;
  actions?: React.ReactNode;
  header?: React.ReactNode;
  hideAppBar?: boolean;
  /** Pages laid out in panes (stats) take more of a wide screen. */
  wide?: boolean;
}

const MainLayout: React.FC<MainLayoutProps> = ({ children, actions, title, wide }) => {
  const router = useRouter();
  const currentPath = router.pathname;
  const { resolvedTheme } = useTheme();
  const { t } = useTranslation();

  return (
    <div className="h-full w-full bg-background lg:bg-popover dark:lg:bg-background">
      <Head>
        {/* Fetch the offline illustration while the connection is still available. */}
        {[2, 3].map((scale) => (
          <link
            key={scale}
            rel="preload"
            as="image"
            media={scale === 3 ? '(resolution > 2dppx)' : '(resolution <= 2dppx)'}
            href={`/paper/v3/thumbs/empty-v2/kite/${resolvedTheme === 'dark' ? 'dark' : 'light'}-${scale}x.webp`}
          />
        ))}
      </Head>
      <div
        vaul-drawer-wrapper=""
        className={clsx(
          'mx-auto flex h-full w-full flex-col lg:flex-row',
          // Room for the side navigation, which hangs off the left edge.
          wide ? 'lg:max-w-[min(80rem,calc(100vw_-_360px))]' : 'lg:max-w-3xl',
        )}
      >
        <nav className="item-center -ml-[170px]  hidden w-[170px] px-4 py-4  lg:flex lg:flex-col lg:gap-2 ">
          <Link href="/balances" aria-label="SplitPro" className="mb-8 flex items-center gap-2">
            <BrandWordmark className="text-2xl" />
          </Link>
          <NavItemDesktop
            title={t('nav.balances')}
            Icon={SolidScaleIcon}
            link="/balances"
            currentPath={currentPath}
          />
          <NavItemDesktop
            title={t('nav.groups')}
            Icon={SolidUserGroupIcon}
            link="/groups"
            currentPath={currentPath}
          />
          <NavItemDesktop
            title={t('nav.add_expense')}
            Icon={SolidPlusCircleIcon}
            link="/add"
            currentPath={currentPath}
          />
          <NavItemDesktop
            title={t('nav.activity')}
            Icon={SolidListBulletIcon}
            link="/activity"
            currentPath={currentPath}
          />
          <NavItemDesktop
            title={t('nav.account')}
            Icon={SolidUserCircleIcon}
            link="/account"
            currentPath={currentPath}
          />
          <WhatsNewNavItem />
        </nav>
        <div className="w-full overflow-auto lg:border-x lg:border-border lg:bg-background lg:px-6">
          {title ? (
            <div className="mb-2 flex items-center justify-between px-4 py-4">
              <div className="min-w-0 flex-1 text-3xl font-bold text-foreground">{title}</div>
              {actions}
            </div>
          ) : null}
          {children}
          <div className="h-28 lg:h-0"></div>
        </div>
      </div>

      <nav className="fixed bottom-0 flex w-full justify-between border-t bg-popover px-2 pb-4 dark:bg-background lg:hidden">
        <NavItem
          title={t('nav.balances')}
          Icon={SolidScaleIcon}
          link="/balances"
          currentPath={currentPath}
        />
        <NavItem
          title={t('nav.groups')}
          Icon={SolidUserGroupIcon}
          link="/groups"
          currentPath={currentPath}
        />
        <NavItem
          title={t('nav.add')}
          Icon={SolidPlusCircleIcon}
          link="/add"
          currentPath={currentPath}
        />
        <NavItem
          title={t('nav.activity')}
          Icon={SolidListBulletIcon}
          link="/activity"
          currentPath={currentPath}
        />
        <NavItem
          title={t('nav.account')}
          Icon={SolidUserCircleIcon}
          link="/account"
          currentPath={currentPath}
        />
      </nav>
    </div>
  );
};

type NavItemProps = {
  title: string;
  Icon: LucideIcon;
  link: string;
  currentPath?: string;
  desktop?: boolean;
};

const NavItem: React.FC<NavItemProps> = ({ title, Icon, link, currentPath, desktop }) => {
  const isActive = currentPath?.startsWith(link);

  return (
    <Link
      href={link}
      aria-current={isActive ? 'page' : undefined}
      className={clsx(
        'flex items-center gap-2 py-4',
        desktop ? 'w-[150px]' : 'w-32 flex-col justify-between text-xs',
      )}
    >
      <Icon className={clsx('h-7 w-7', isActive ? 'fill-primary' : 'text-muted-foreground')} />
      <span
        className={clsx(
          isActive
            ? 'font-semibold text-foreground'
            : desktop
              ? 'text-foreground'
              : 'text-muted-foreground',
        )}
      >
        {title}
      </span>
    </Link>
  );
};

const NavItemDesktop: React.FC<NavItemProps> = (props) => <NavItem {...props} desktop />;
export default MainLayout;
