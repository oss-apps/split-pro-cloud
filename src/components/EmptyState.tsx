import { useTheme } from 'next-themes';
import { useTranslation } from 'react-i18next';
import { emptyCopy, type EmptyStateId } from '~/utils/emptyStates';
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
  const base = `/paper/v3/thumbs/empty/${art}/${resolvedTheme === 'dark' ? 'dark' : 'light'}`;
  const layout = compact
    ? 'py-4'
    : id === 'group-new' || id === 'group-archived-empty'
      ? 'pb-28 pt-2'
      : 'min-h-[55dvh] py-8';
  return (
    <div className={`flex flex-col items-center justify-center gap-2 px-5 text-center ${layout}`}>
      {art && (
        <span
          aria-hidden
          className={`aspect-[4/3] max-w-full bg-contain bg-center bg-no-repeat ${compact ? 'w-28' : 'mb-2 w-60'}`}
          style={{
            backgroundImage:
              art === 'kite'
                ? `url("${base}-2x.webp")`
                : `image-set(url("${base}-2x.webp") 2x, url("${base}-3x.webp") 3x)`,
          }}
        />
      )}
      <p className={compact ? 'font-semibold' : 'text-xl font-semibold'}>{title}</p>
      <p className="max-w-xs text-sm text-muted-foreground">{line}</p>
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
