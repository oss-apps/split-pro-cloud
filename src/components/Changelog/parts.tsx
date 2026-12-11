import { Globe } from 'lucide-react';
import { AndroidLogo, AppleLogo } from '~/components/AppDownload';
import { cn } from '~/lib/utils';
import { type ChangelogPlatform, type ChangelogTag } from '~/lib/whatsNew';

const TAG_STYLES: Record<ChangelogTag, string> = {
  New: 'bg-cyan-500/10 text-cyan-300 ring-cyan-500/25',
  Improved: 'bg-violet-500/10 text-violet-300 ring-violet-500/25',
  Fixed: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25',
};

const PLATFORM_LABELS: Record<ChangelogPlatform, string> = {
  web: 'Web',
  ios: 'iPhone',
  android: 'Android',
};

const PLATFORM_ICONS: Record<ChangelogPlatform, React.FC<{ className?: string }>> = {
  web: Globe,
  ios: AppleLogo,
  android: AndroidLogo,
};

export const pillClass =
  'inline-flex h-6 items-center rounded-full px-2 text-xs font-medium ring-1 ring-inset';

/** The entry's tag; `label` is the translated tag in the signed-in app. */
export const TagPill: React.FC<{ tag: ChangelogTag; label?: string }> = ({ tag, label }) => (
  <span className={cn(pillClass, TAG_STYLES[tag])}>{label ?? tag}</span>
);

export const PlatformBadge: React.FC<{ platform: ChangelogPlatform }> = ({ platform }) => {
  const Icon = PLATFORM_ICONS[platform];
  return (
    <span className={cn(pillClass, 'gap-1.5 pl-1.5 text-gray-400 ring-white/10')}>
      <Icon className="h-3 w-3 text-gray-500" />
      {PLATFORM_LABELS[platform]}
    </span>
  );
};

/** Dec 11, 2026 */
export const formatChangelogDate = (date: string, withYear = true, locale = 'en-US') =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
