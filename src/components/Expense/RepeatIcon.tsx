import { Repeat } from 'lucide-react';
import React from 'react';

import { useTranslation } from 'react-i18next';
import { cn } from '~/lib/utils';

/** Marks an expense that repeats, in lists. */
export const RepeatIcon: React.FC<{ className?: string }> = ({ className }) => {
  const { t } = useTranslation();
  return (
    <Repeat
      className={cn('h-3.5 w-3.5 shrink-0 text-cyan-500', className)}
      aria-label={t('recurrence.repeats')}
      role="img"
    />
  );
};
