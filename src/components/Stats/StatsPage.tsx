import { ChevronLeftIcon } from 'lucide-react';
import Head from 'next/head';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';

import MainLayout from '~/components/Layout/MainLayout';

import { StatsScreen } from './StatsScreen';

/** Stats as their own page: a back link, "Stats" over the group's name, then the screen. */
export const StatsPage = ({
  title,
  subtitle,
  back,
  groupId,
  userId,
  archived,
}: {
  title: string;
  subtitle?: string;
  back: string;
  groupId?: number;
  userId: number;
  archived?: boolean;
}) => {
  const { t } = useTranslation();
  return (
    <>
      <Head>
        <title>{subtitle ? `${title} · ${subtitle}` : title}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <MainLayout
        wide
        title={
          <div className="relative flex h-11 w-full items-center">
            <Link
              href={back}
              aria-label={t('common.back')}
              className="z-10 grid h-11 w-11 place-items-center rounded-full border border-border bg-popover shadow-sm"
            >
              <ChevronLeftIcon className="h-[22px] w-[22px]" strokeWidth={2.35} />
            </Link>
            <div className="absolute inset-x-16 text-center">
              <h1 className="truncate text-[17px] font-semibold leading-[21px]">{title}</h1>
              {subtitle ? (
                <p className="truncate text-xs font-normal leading-[15px] text-muted-foreground">
                  {subtitle}
                </p>
              ) : null}
            </div>
          </div>
        }
      >
        <StatsScreen groupId={groupId} userId={userId} archived={archived} />
      </MainLayout>
    </>
  );
};
