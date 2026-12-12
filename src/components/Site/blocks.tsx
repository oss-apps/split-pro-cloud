import Link from 'next/link';
import { cn } from '~/lib/utils';
import { DOCS_PATH, QUICK_SPLIT_PATH } from './constants';

/** The page width of every public page. */
export const WRAP = 'mx-auto w-[88%] max-w-[1160px] lg:w-[84%]';

export const H2_CLASS =
  'text-balance text-[clamp(37px,10.6vw,58px)] font-medium leading-[1.03] tracking-[-0.048em] md:text-[min(4.4vw,64px)]';

export const BODY_CLASS =
  'max-w-[43ch] text-pretty text-[17px] leading-[1.43] tracking-[-0.01em] text-ink-soft md:text-xl md:leading-[1.42]';

const isStaticDocsPath = (href: string) => href === DOCS_PATH || href.startsWith(`${DOCS_PATH}/`);

/**
 * A link to a page, the static docs (a full page load) or another site (a new tab). Plain text
 * by default; pass a className to style it.
 */
export const SiteLink: React.FC<{
  href: string;
  children: React.ReactNode;
  className?: string;
  'aria-label'?: string;
}> = ({ href, children, className, ...props }) => {
  if (/^https?:\/\//.test(href)) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={className} {...props}>
        {children}
      </a>
    );
  }
  if (isStaticDocsPath(href) || href.startsWith('#')) {
    return (
      <a href={href} className={className} {...props}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={className} {...props}>
      {children}
    </Link>
  );
};

/** An orange key, the page's main action. */
export const KEY_CLASS =
  'inline-flex min-h-12 items-center justify-center whitespace-nowrap rounded-lg bg-primary px-5 font-medium text-primary-foreground shadow-key transition-[filter,transform] hover:brightness-95 active:translate-y-0.5 motion-reduce:transition-none';

/** A link in the accent text colour, for actions inside a section. */
export const ACTION_CLASS =
  'inline-flex min-h-11 items-center text-tone underline-offset-4 hover:underline';

export const SectionHeading: React.FC<{
  title: React.ReactNode;
  description?: React.ReactNode;
  align?: 'left' | 'center';
}> = ({ title, description, align = 'left' }) => (
  <div className={cn('max-w-2xl', 'center' === align && 'mx-auto text-center')}>
    <h2 className={H2_CLASS}>{title}</h2>
    {description ? <p className={cn(BODY_CLASS, 'mt-4')}>{description}</p> : null}
  </div>
);

export const PrimaryLink: React.FC<{
  href: string;
  children: React.ReactNode;
  className?: string;
}> = ({ href, children, className }) => (
  <SiteLink href={href} className={cn(KEY_CLASS, className)}>
    {children}
  </SiteLink>
);

export const SecondaryLink: React.FC<{
  href: string;
  children: React.ReactNode;
  className?: string;
}> = ({ href, children, className }) => (
  <SiteLink
    href={href}
    className={cn(
      'inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/20 px-5 font-medium text-ink transition-colors hover:bg-ink/5',
      className,
    )}
  >
    {children}
  </SiteLink>
);

/** An image with a light and a dark version, sized up front so nothing shifts as it loads. */
export const ThemedImage: React.FC<{
  name: string;
  alt: string;
  width: number;
  height: number;
  className?: string;
  priority?: boolean;
  sizes?: string;
}> = ({ name, alt, width, height, className, priority }) => (
  <picture>
    <source
      media="(prefers-color-scheme: dark)"
      srcSet={`/images/brand/${name}-dark.webp`}
      width={width}
      height={height}
    />
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img
      src={`/images/brand/${name}-light.webp`}
      alt={alt}
      width={width}
      height={height}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      {...(priority ? ({ fetchpriority: 'high' } as Record<string, string>) : {})}
      className={cn('block h-auto w-full', className)}
    />
  </picture>
);

export interface FaqItem {
  question: string;
  /** Plain text for JSON-LD structured data, and the default rendered body. */
  answer: string;
  /** Optional rich body with inline links; falls back to `answer`. */
  content?: React.ReactNode;
}

export const Faq: React.FC<{ items: readonly FaqItem[]; divided?: boolean }> = ({
  items,
  divided = true,
}) => (
  <div className={cn(divided && 'border-t border-ink/15')}>
    {items.map((item) => (
      <details
        key={item.question}
        className={cn(
          'group [&_summary::-webkit-details-marker]:hidden',
          divided && 'border-b border-ink/15',
        )}
      >
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-5 py-4 text-lg tracking-[-0.02em] md:py-5 md:text-[21px]">
          {item.question}
          <span aria-hidden className="shrink-0 text-2xl font-light leading-none">
            <span className="group-open:hidden">+</span>
            <span className="hidden group-open:inline">−</span>
          </span>
        </summary>
        <p className="max-w-[55ch] pb-5 text-[17px] leading-[1.5] tracking-[-0.01em] text-ink-soft md:text-lg">
          {item.content ?? item.answer}
        </p>
      </details>
    ))}
  </div>
);

/** The orange band before the footer. */
export const CtaBand: React.FC<{ title?: string; description?: string }> = ({
  title = 'Split your first bill',
  description,
}) => (
  <section className="bg-primary py-[68px] text-primary-foreground dark:border-y dark:border-band-ink/15 dark:bg-band dark:text-band-ink md:py-[84px]">
    <div className={cn(WRAP, 'grid items-center gap-8 md:grid-cols-2 md:gap-11 lg:gap-[76px]')}>
      <div>
        <h2 className={H2_CLASS}>{title}</h2>
        {description ? (
          <p className="mt-4 max-w-[43ch] text-pretty text-[17px] leading-[1.43] md:text-xl">
            {description}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-6 md:justify-end">
        <SiteLink
          href="/auth/signin"
          className="inline-flex min-h-12 items-center rounded-lg bg-primary-foreground px-5 font-medium text-sheet dark:bg-primary dark:text-primary-foreground md:text-[19px]"
        >
          Get started for free
        </SiteLink>
        <SiteLink
          href={QUICK_SPLIT_PATH}
          className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 md:text-[19px]"
        >
          Try a quick split
        </SiteLink>
      </div>
    </div>
  </section>
);
