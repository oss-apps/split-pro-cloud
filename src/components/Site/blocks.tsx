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
  'inline-flex min-h-12 items-center justify-center whitespace-nowrap rounded-lg bg-signal px-5 font-medium text-[#1b1917] shadow-[inset_0_1px_1px_#fff9,0_2px_0_#ae3c12,0_3px_4px_#20222130] transition-[filter,transform] hover:brightness-95 active:translate-y-0.5 motion-reduce:transition-none os-dark:shadow-none';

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

export const Faq: React.FC<{ items: readonly FaqItem[] }> = ({ items }) => (
  <div className="border-t border-ink/15">
    {items.map((item) => (
      <details
        key={item.question}
        className="group border-b border-ink/15 [&_summary::-webkit-details-marker]:hidden"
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
  <section className="bg-signal py-[68px] text-[#202221] os-dark:border-y os-dark:border-white/15 os-dark:bg-band os-dark:text-band-ink md:py-[84px]">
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
          className="inline-flex min-h-12 items-center rounded-lg bg-[#202221] px-5 font-medium text-white os-dark:bg-signal os-dark:text-[#202221] md:text-[19px]"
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
