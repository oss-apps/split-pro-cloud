import type { ReactNode } from 'react';
import { cn } from '~/lib/utils';

type RowListProps = {
  as?: 'div' | 'ul';
  variant?: 'plain' | 'card';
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
      'card' === variant && 'rounded-lg border border-border bg-popover dark:bg-secondary',
      className,
    )}
    {...props}
  />
);
