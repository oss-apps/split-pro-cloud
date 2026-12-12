import type { ReactNode } from 'react';
import { cn } from '~/lib/utils';

type RowListProps = {
  as?: 'div' | 'ul';
  variant?: 'plain' | 'card' | 'picker';
  className?: string;
  children: ReactNode;
};

/** Space rows apart; related rows share one surface instead of individual borders. */
export const RowList = ({
  as: List = 'div',
  variant = 'plain',
  className,
  ...props
}: RowListProps) => (
  <List
    className={cn(
      'flex flex-col',
      'plain' === variant && 'gap-4',
      'card' === variant && 'gap-5 rounded-2xl bg-popover px-4 py-3 dark:bg-secondary',
      'picker' === variant && '[&>button]:min-h-11 [&>button]:py-3',
      className,
    )}
    {...props}
  />
);
