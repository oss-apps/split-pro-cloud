import { SparklesIcon } from '@heroicons/react/24/solid';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import clsx from 'clsx';
import { ArrowRight, ChevronRight, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TagPill, formatChangelogDate } from '~/components/Changelog/parts';
import { Button } from '~/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { type ChangelogItem } from '~/lib/whatsNew';
import { useWhatsNew } from './useWhatsNew';

const UnseenDot: React.FC<{ className?: string }> = ({ className }) => (
  <span
    className={clsx('block h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background', className)}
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
  const { entries, unseen, markAllSeen, takeHighlights } = useWhatsNew();
  const { pathname } = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [opened, setOpened] = useState<{ items: ChangelogItem[]; auto: boolean } | null>(null);
  const fresh = opened?.items ?? unseen;
  const featured = fresh[0] ?? entries[0];

  useEffect(() => {
    if (null !== opened || '/balances' !== pathname || !unseen.length) {
      return;
    }
    const timer = setTimeout(() => {
      if (!trigger.current?.offsetWidth || document.hidden) {
        return;
      }
      const items = takeHighlights();
      if (items.length) {
        setOpened({ items, auto: true });
      }
    }, 1200);
    return () => clearTimeout(timer);
  }, [opened, pathname, takeHighlights, unseen.length]);

  if (!featured) {
    return null;
  }
  const others = (true === opened?.auto || fresh.length > 1 ? fresh : entries)
    .filter((entry) => entry.slug !== featured.slug)
    .slice(0, 3);
  const image = featured.images[0];

  return (
    <Popover
      open={null !== opened}
      onOpenChange={(open) => {
        setOpened(open ? { items: unseen, auto: false } : null);
        if (open) {
          markAllSeen();
        }
      }}
    >
      <PopoverTrigger ref={trigger} className="flex w-[150px] items-center gap-2 py-4 text-left">
        <span className="relative">
          <SparklesIcon className="h-7 w-7 text-muted-foreground" />
          {unseen.length ? <UnseenDot className="absolute -right-0.5 -top-0.5" /> : null}
        </span>
        <span className="text-foreground">{t('whats_new.title')}</span>
        {unseen.length ? <span className="sr-only">{t('whats_new.unseen')}</span> : null}
      </PopoverTrigger>
      <PopoverContent
        onOpenAutoFocus={(event) => opened?.auto && event.preventDefault()}
        side="right"
        align="end"
        sideOffset={12}
        collisionPadding={16}
        className="w-[22rem] rounded-2xl p-2 shadow-2xl"
      >
        {image ? (
          <div className="relative h-40 overflow-hidden rounded-xl bg-secondary">
            <img
              src={image}
              alt=""
              className="mx-auto mt-4 w-40 rounded-t-[1.25rem] outline outline-1 -outline-offset-1 outline-border"
            />
          </div>
        ) : null}
        <div className="px-3 pb-2 pt-4">
          <div className="flex items-center gap-2">
            <TagPill tag={featured.tag} label={tagLabel(featured)} />
            <span className="text-sm text-muted-foreground">
              {formatChangelogDate(featured.date, true, i18n.language)}
            </span>
            <PopoverPrimitive.Close
              aria-label={t('common.close')}
              className="-mr-1 ml-auto rounded-md p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </PopoverPrimitive.Close>
          </div>
          <p className="mt-3 font-semibold leading-snug text-foreground">{featured.title}</p>
          {featured.summary ? (
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {featured.summary}
            </p>
          ) : null}
          {others.length ? (
            <div className="mt-4 pt-3">
              <p className="text-xs text-muted-foreground">{t('whats_new.also_new')}</p>
              <ul className="mt-1">
                {others.map((entry) => (
                  <li key={entry.slug}>
                    <Link
                      href={`/changelog#${entry.slug}`}
                      className="flex items-baseline justify-between gap-4 py-1.5 text-sm text-foreground hover:text-foreground"
                    >
                      <span className="truncate">{entry.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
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
              className="flex items-center gap-1 text-sm text-foreground hover:text-foreground"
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
          <SparklesIcon className="h-5 w-5 text-brand" />
          {t('whats_new.title')}
        </div>
        <div className="flex items-center gap-3">
          {unseen.length ? (
            <>
              <UnseenDot />
              <span className="sr-only">{t('whats_new.unseen')}</span>
            </>
          ) : null}
          <ChevronRight className="h-6 w-6 text-muted-foreground" />
        </div>
      </Button>
    </Link>
  );
};
