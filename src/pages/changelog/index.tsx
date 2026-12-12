import { Check, Rss, Twitter } from 'lucide-react';
import { type GetStaticProps } from 'next';
import Head from 'next/head';
import { Fragment } from 'react';
import { formatChangelogDate, pillClass } from '~/components/Changelog/parts';
import { SecondaryLink } from '~/components/Site/blocks';
import { SITE_URL, TWITTER_URL } from '~/components/Site/constants';
import { Seo } from '~/components/Site/Seo';
import { SiteLayout } from '~/components/Site/SiteLayout';
import { type ChangelogEntry, getChangelog } from '~/lib/changelog';
import { type ChangelogPlatform } from '~/lib/whatsNew';
import { cn } from '~/lib/utils';

const TITLE = 'Changelog';
const DESCRIPTION =
  'New features, improvements and fixes in SplitPro on the web, iPhone and Android.';

const monthOf = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

const frame = 'relative overflow-hidden rounded-2xl bg-tray md:rounded-[1.25rem]';

const PLATFORM_LABELS: Record<ChangelogPlatform, string> = {
  web: 'Web',
  ios: 'iPhone',
  android: 'Android',
};

/** One or two iPhone screenshots, side by side and cut off at the bottom of the card. */
const Media: React.FC<{ entry: ChangelogEntry }> = ({ entry }) => {
  const phones = entry.images.slice(0, 2);
  if (!phones.length) {
    return null;
  }
  return (
    <figure
      className={cn(
        frame,
        'flex h-[17rem] items-start justify-center gap-4 pt-6 sm:h-[32rem] sm:gap-10 sm:pt-12',
      )}
    >
      {phones.map((src, index) => (
        <div
          key={src}
          className={cn(
            'w-[8.75rem] shrink-0 overflow-hidden rounded-t-[1.25rem] shadow-[0_30px_60px_-30px_rgb(0_0_0/0.5)] outline outline-1 -outline-offset-1 outline-ink/[0.14] sm:w-[17rem] sm:rounded-t-[2.5rem]',
            1 === index && 'mt-6 sm:mt-10',
          )}
        >
          <img src={src} alt="" loading="lazy" className="w-full" />
        </div>
      ))}
    </figure>
  );
};

const Entry: React.FC<{ entry: ChangelogEntry }> = ({ entry }) => {
  const isFix = 'Fixed' === entry.tag;
  return (
    <article
      id={entry.slug}
      className="grid scroll-mt-24 gap-5 pt-14 md:gap-6 md:pt-[4.5rem] [&+&]:mt-14 [&+&]:border-t [&+&]:border-ink/[0.06] md:[&+&]:mt-[4.5rem]"
    >
      <Media entry={entry} />
      <div
        className={cn(
          'grid max-w-[44rem] gap-5',
          isFix && 'max-w-none rounded-2xl bg-ink/[0.02] p-7 ring-1 ring-inset ring-ink/[0.06]',
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`#${entry.slug}`}
            className="mr-1.5 text-sm font-medium tabular-nums text-ink hover:text-ink hover:underline hover:underline-offset-4"
          >
            <time dateTime={entry.date}>{formatChangelogDate(entry.date)}</time>
          </a>
          <span
            className={cn(
              pillClass,
              'New' === entry.tag ? 'bg-signal text-[#202221] ring-signal' : 'text-ink ring-ink/25',
            )}
          >
            {entry.tag}
          </span>
          {entry.platforms.map((platform) => (
            <span key={platform} className={cn(pillClass, 'text-ink-soft ring-ink/15')}>
              {PLATFORM_LABELS[platform]}
            </span>
          ))}
        </div>
        <h2 className="text-balance text-2xl font-medium tracking-[-0.04em] text-ink sm:text-[1.75rem] md:text-[2rem] md:leading-tight">
          {entry.title}
        </h2>
        {isFix ? (
          <ul className="grid gap-2.5 text-ink-soft">
            {entry.items.map((item) => (
              <li key={item} className="flex items-start gap-3">
                <Check className="mt-1 h-4 w-4 shrink-0 text-[#226746] os-dark:text-[#98d2b4]" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div
            className="text-pretty leading-[1.7] text-ink-soft md:text-[1.0625rem] [&_.links]:flex [&_.links]:flex-wrap [&_.links]:gap-5 [&_.links]:text-sm [&_.links]:font-medium [&_.links_a]:text-tone [&_.links_a]:no-underline [&_.links_a]:after:content-['_→'] hover:[&_.links_a]:underline [&_a]:text-ink [&_a]:underline [&_a]:underline-offset-4 [&_p+p]:mt-3 [&_strong]:font-medium [&_strong]:text-ink"
            dangerouslySetInnerHTML={{ __html: entry.html }}
          />
        )}
      </div>
    </article>
  );
};

const Changelog: React.FC<{ entries: ChangelogEntry[] }> = ({ entries }) => (
  <SiteLayout>
    <Seo
      title="Changelog | SplitPro"
      description={DESCRIPTION}
      path="/changelog"
      jsonLd={{
        '@context': 'https://schema.org',
        '@type': 'Blog',
        name: 'SplitPro changelog',
        description: DESCRIPTION,
        url: `${SITE_URL}/changelog`,
        blogPost: entries.map((entry) => ({
          '@type': 'BlogPosting',
          headline: entry.title,
          description: entry.summary || undefined,
          url: `${SITE_URL}/changelog#${entry.slug}`,
          datePublished: entry.date,
          image: entry.images[0] ? `${SITE_URL}${entry.images[0]}` : undefined,
        })),
      }}
    />
    <Head>
      <link
        key="changelog-rss"
        rel="alternate"
        type="application/rss+xml"
        title="SplitPro changelog"
        href={`${SITE_URL}/changelog/rss.xml`}
      />
    </Head>
    <div className="pb-24">
      <div className="mx-auto max-w-[54rem] px-5 pt-[4.5rem] lg:px-0">
        <header className="pb-4 text-center">
          <h1 className="text-balance text-4xl font-medium tracking-[-0.04em] text-ink sm:text-5xl">
            {TITLE}
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-pretty text-lg leading-relaxed text-ink-soft">
            {DESCRIPTION}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {/* A plain link: the feed is XML, not a page Next.js can navigate to on the client */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/changelog/rss.xml"
              className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-ink/15 px-3.5 text-sm font-medium text-ink transition-colors hover:bg-ink/5"
            >
              <Rss className="h-4 w-4 text-ink-soft" />
              RSS feed
            </a>
            <SecondaryLink href={TWITTER_URL} className="h-9 gap-2 px-3.5">
              <Twitter className="h-4 w-4 text-ink-soft" />
              Follow on X
            </SecondaryLink>
          </div>
        </header>
        {entries.map((entry, index) => {
          const month = monthOf(entry.date);
          const newMonth = month !== monthOf(entries[index - 1]?.date ?? '1970-01-01');
          return (
            <Fragment key={entry.slug}>
              {newMonth ? (
                <div className="mt-[4.5rem] flex items-center gap-4 before:h-px before:flex-1 before:bg-ink/10 after:h-px after:flex-1 after:bg-ink/10">
                  <h2 className="text-sm font-medium text-ink-soft">{month}</h2>
                </div>
              ) : null}
              <Entry entry={entry} />
            </Fragment>
          );
        })}
      </div>
    </div>
  </SiteLayout>
);

export const getStaticProps: GetStaticProps<{ entries: ChangelogEntry[] }> = () => ({
  props: { entries: getChangelog() },
});

export default Changelog;
