import React from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from 'react-native';

import { ListRow, Section, SettingsIcon, Spinner, icons, toast } from '@/components/ui';
import { api } from '@/lib/api';
import { colors } from '@/theme/tokens';

/**
 * The monthly balance summary email, on or off: the web's
 * src/components/Account/MonthlySummaryToggle.tsx. The email's unsubscribe link turns it off too.
 */
export const MonthlySummarySection: React.FC = () => {
  const { t } = useTranslation();
  const utils = api.useUtils();
  const preferences = api.user.getEmailPreferences.useQuery();
  const update = api.user.setMonthlySummaryEmail.useMutation({
    onSuccess: (data) => utils.user.getEmailPreferences.setData(undefined, data),
    onError: (error) => {
      console.warn(error);
      toast.error(t('account.monthly_summary_failed'));
    },
  });

  const value = update.isLoading
    ? (update.variables?.enabled ?? false)
    : (preferences.data?.monthlySummaryEmail ?? false);

  return (
    <Section footer={t('account.monthly_summary_hint')}>
      <ListRow
        left={<SettingsIcon name={icons.mail} />}
        title={t('account.monthly_summary')}
        right={
          preferences.data ? (
            <Switch
              value={value}
              onValueChange={(enabled) => update.mutate({ enabled })}
              disabled={update.isLoading}
              trackColor={{ true: colors.tint }}
              accessibilityLabel={t('account.monthly_summary')}
              testID="monthly-summary-switch"
            />
          ) : (
            <Spinner />
          )
        }
      />
    </Section>
  );
};
