import React from 'react';
import { useTranslation } from 'react-i18next';

import { Icon, ListRow, Section, Spinner, icons } from '@/components/ui';
import { colors } from '@/theme/tokens';

/** An archived group is read-only: says so, with the way back. */
export const ArchivedNotice: React.FC<{ onUnarchive: () => void; loading: boolean }> = ({
  onUnarchive,
  loading,
}) => {
  const { t } = useTranslation();

  return (
    <Section footer={t('groups.archived_notice')}>
      <ListRow
        left={<Icon name={icons.unarchive} color={colors.tint} />}
        title={t('groups.unarchive')}
        action
        disabled={loading}
        right={loading ? <Spinner /> : undefined}
        onPress={onUnarchive}
      />
    </Section>
  );
};
