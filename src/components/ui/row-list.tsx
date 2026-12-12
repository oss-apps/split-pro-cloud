import type { ReactNode } from 'react';
import { cn } from '~/lib/utils';

type RowListProps = {
  as?: 'div' | 'ul';
  variant?: 'plain' | 'card';
  className?: string;
  children: ReactNode;
};

/** Only lists that already have an outer edge opt into the card variant. */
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
      'card' === variant && 'rounded-lg border border-border',
      className,
    )}
    {...props}
  />
);
