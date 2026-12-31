import { useTheme } from 'next-themes';
import { useTranslation } from 'react-i18next';
import { emptyCopy, type EmptyStateId } from '~/utils/emptyStates';
import { cn } from '~/lib/utils';
import { Button } from './ui/button';

interface Props {
  id: EmptyStateId;
  values?: Record<string, string>;
  compact?: boolean;
  onAction?: () => void;
  disabled?: boolean;
  children?: React.ReactNode;
}

export function EmptyState({ id, values, compact, onAction, disabled, children }: Props) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const offline = id.endsWith('-error') && typeof navigator !== 'undefined' && !navigator.onLine;
  const { art, title, line, button } = emptyCopy(t, offline ? 'offline' : id, values);
  const base = `/paper/v3/thumbs/empty-v2/${art}/${resolvedTheme === 'dark' ? 'dark' : 'light'}`;
  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-1 text-center text-sm text-muted-foreground">
        <p>{title}</p>
        {button && onAction && (
          <Button type="button" size="sm" variant="link" disabled={disabled} onClick={onAction}>
            {button}
          </Button>
        )}
        {children}
      </div>
    );
  }
  // Right under the group's cover, so the buttons show without scrolling
  const layout = ['group-new', 'group-alone', 'group-archived-empty'].includes(id)
    ? 'pb-28 pt-2'
    : 'min-h-[55dvh] py-8';
  return (
    <div className={`flex flex-col items-center justify-center gap-2 px-5 text-center ${layout}`}>
      {art && (
        <span
          aria-hidden
          className={cn(
            'mb-2 aspect-[4/3] w-full max-w-60 shrink-0 bg-contain bg-center bg-no-repeat',
            // Smaller on phones, so its three buttons fit above the tab bar
            'group-alone' === id && 'mb-0 max-w-40 lg:mb-2 lg:max-w-60',
          )}
          style={{
            backgroundImage: `image-set(url("${base}-2x.webp") 2x, url("${base}-3x.webp") 3x)`,
          }}
        />
      )}
      <p className="text-xl font-semibold">{title}</p>
      <p className="max-w-xs text-balance text-sm text-muted-foreground">{line}</p>
      {button && onAction && (
        <Button
          type="button"
          className="mt-3 rounded-full px-6"
          disabled={disabled}
          onClick={onAction}
        >
          {button}
        </Button>
      )}
      {children}
    </div>
  );
}
