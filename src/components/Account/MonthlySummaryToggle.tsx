import { Mail } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { cn } from '~/lib/utils';
import { api } from '~/utils/api';

/** Account setting for the monthly balance summary email. The email's unsubscribe link sets it too. */
export const MonthlySummaryToggle = () => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const preferences = api.user.getEmailPreferences.useQuery();
  const update = api.user.setMonthlySummaryEmail.useMutation({
    onSuccess: (data) => utils.user.getEmailPreferences.setData(undefined, data),
    onError: () => toast.error(t('account.monthly_summary_failed')),
  });

  const enabled = update.isLoading
    ? update.variables?.enabled ?? false
    : preferences.data?.monthlySummaryEmail ?? false;
  const disabled = !preferences.data || update.isLoading;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      disabled={disabled}
      onClick={() => update.mutate({ enabled: !enabled })}
      className="text-md flex w-full items-center justify-between gap-4 py-2 text-left font-medium hover:text-foreground/80 disabled:cursor-default"
    >
      <span className="flex items-center gap-4">
        <Mail className="h-5 w-5 shrink-0 text-brand" />
        <span className="flex flex-col">
          <span>{t('account.monthly_summary')}</span>
          <span className="text-sm font-normal text-muted-foreground">
            {t('account.monthly_summary_hint')}
          </span>
        </span>
      </span>
      <span
        aria-hidden
        className={cn(
          'relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors',
          enabled ? 'bg-primary' : 'bg-muted-foreground/30',
          !preferences.data && 'opacity-50',
        )}
      >
        <span
          className={cn(
            'inline-block h-5 w-5 rounded-full bg-white shadow transition-transform',
            enabled ? 'translate-x-[18px]' : 'translate-x-0.5',
          )}
        />
      </span>
    </button>
  );
};
