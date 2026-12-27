import { cn } from '~/lib/utils';
import { type ChangelogTag } from '~/lib/whatsNew';

const TAG_STYLES: Record<ChangelogTag, string> = {
  New: 'bg-primary text-primary-foreground ring-primary',
  Improved: 'text-foreground ring-border',
  Fixed: 'text-positive ring-positive/40',
};

export const pillClass =
  'inline-flex h-6 items-center rounded-full px-2 text-xs font-medium ring-1 ring-inset';

/** The entry's tag; `label` is the translated tag in the signed-in app. */
export const TagPill: React.FC<{ tag: ChangelogTag; label?: string }> = ({ tag, label }) => (
  <span className={cn(pillClass, TAG_STYLES[tag])}>{label ?? tag}</span>
);

/** Dec 11, 2026 */
export const formatChangelogDate = (date: string, withYear = true, locale = 'en-US') =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
