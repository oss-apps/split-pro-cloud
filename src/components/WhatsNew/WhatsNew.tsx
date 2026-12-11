import { SparklesIcon } from '@heroicons/react/24/solid';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import clsx from 'clsx';
import { ArrowRight, ChevronRight, X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TagPill, formatChangelogDate } from '~/components/Changelog/parts';
import { Button } from '~/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { type ChangelogItem } from '~/lib/whatsNew';
import { useWhatsNew } from './useWhatsNew';

const UnseenDot: React.FC<{ className?: string }> = ({ className }) => (
  <span
    className={clsx('block h-2.5 w-2.5 rounded-full bg-cyan-400 ring-2 ring-background', className)}
  />
);

const useTag = () => {
  const { t } = useTranslation();
  return (entry: ChangelogItem) =>
    ({
      New: t('whats_new.tag_new'),
      Improved: t('whats_new.tag_improved'),
      Fixed: t('whats_new.tag_fixed'),
    })[entry.tag];
};

/** The sidebar's "What's new": a dot while there are unseen updates, and the newest in a popover. */
export const WhatsNewNavItem: React.FC = () => {
  const { t, i18n } = useTranslation();
  const tagLabel = useTag();
  const { entries, unseen, markAllSeen } = useWhatsNew();
  // What was new when the popover opened; opening it marks everything seen.
  const [opened, setOpened] = useState<ChangelogItem[] | null>(null);
  const fresh = opened ?? unseen;
  const featured = fresh[0] ?? entries[0];

  if (!featured) {
    return null;
  }
  const others = (fresh.length > 1 ? fresh : entries)
    .filter((entry) => entry.slug !== featured.slug)
    .slice(0, 3);
  const image = featured.images[0];

  return (
    <Popover
      onOpenChange={(open) => {
        setOpened(open ? unseen : null);
        if (open) {
          markAllSeen();
        }
      }}
    >
      <PopoverTrigger className="flex w-[150px] items-center gap-2 py-4 text-left">
        <span className="relative">
          <SparklesIcon className="h-7 w-7 text-gray-600" />
          {unseen.length ? <UnseenDot className="absolute -right-0.5 -top-0.5" /> : null}
        </span>
        <span className="text-gray-500">{t('whats_new.title')}</span>
        {unseen.length ? <span className="sr-only">{t('whats_new.unseen')}</span> : null}
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="end"
        sideOffset={12}
        collisionPadding={16}
        className="w-[22rem] rounded-2xl border-white/10 bg-[#0a0f1c] p-2 shadow-2xl"
      >
        {image ? (
          <div className="relative h-40 overflow-hidden rounded-xl bg-[radial-gradient(120%_80%_at_50%_0%,rgb(6_182_212/0.12),transparent_60%),linear-gradient(180deg,#0b1222,#060a15)] ring-1 ring-inset ring-white/[0.08]">
            <img
              src={image}
              alt=""
              className={clsx(
                'mx-auto rounded-t-lg',
                featured.images.length > 1 ? 'mt-4 w-40' : 'mt-4 w-[88%] rounded-b-lg',
              )}
            />
          </div>
        ) : null}
        <div className="px-3 pb-2 pt-4">
          <div className="flex items-center gap-2">
            <TagPill tag={featured.tag} label={tagLabel(featured)} />
            <span className="text-sm text-gray-500">
              {formatChangelogDate(featured.date, true, i18n.language)}
            </span>
            <PopoverPrimitive.Close
              aria-label={t('common.close')}
              className="-mr-1 ml-auto rounded-md p-1 text-gray-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </PopoverPrimitive.Close>
          </div>
          <p className="mt-3 font-semibold leading-snug text-white">{featured.title}</p>
          {featured.summary ? (
            <p className="mt-1.5 text-sm leading-relaxed text-gray-400">{featured.summary}</p>
          ) : null}
          {others.length ? (
            <div className="mt-4 border-t border-white/10 pt-3">
              <p className="text-xs text-gray-500">{t('whats_new.also_new')}</p>
              <ul className="mt-1">
                {others.map((entry) => (
                  <li key={entry.slug}>
                    <Link
                      href={`/changelog#${entry.slug}`}
                      className="flex items-baseline justify-between gap-4 py-1.5 text-sm text-gray-200 hover:text-white"
                    >
                      <span className="truncate">{entry.title}</span>
                      <span className="shrink-0 text-xs text-gray-500">
                        {formatChangelogDate(entry.date, false, i18n.language)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="mt-4 flex items-center justify-between gap-3">
            {featured.tryPath ? (
              <Button asChild size="sm">
                <Link href={featured.tryPath}>{t('whats_new.try_it')}</Link>
              </Button>
            ) : (
              <span />
            )}
            <Link
              href="/changelog"
              className="flex items-center gap-1 text-sm text-gray-200 hover:text-white"
            >
              {t('whats_new.see_all')}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

/** The Account page's "What's new" row, for phones, where the sidebar isn't shown. */
export const WhatsNewAccountRow: React.FC = () => {
  const { t } = useTranslation();
  const { unseen, markAllSeen } = useWhatsNew();

  return (
    <Link href="/changelog" onClick={markAllSeen}>
      <Button
        variant="ghost"
        className="text-md w-full justify-between px-0 hover:text-foreground/80"
      >
        <div className="flex items-center gap-4">
          <SparklesIcon className="h-5 w-5 text-cyan-500" />
          {t('whats_new.title')}
        </div>
        <div className="flex items-center gap-3">
          {unseen.length ? (
            <>
              <UnseenDot />
              <span className="sr-only">{t('whats_new.unseen')}</span>
            </>
          ) : null}
          <ChevronRight className="h-6 w-6 text-gray-500" />
        </div>
      </Button>
    </Link>
  );
};
