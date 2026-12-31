import { router } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { EmptyState, Icon, ListRow, Section, icons } from '@/components/ui';
import { colors } from '@/theme/tokens';

import { shareInviteLink } from './invite';

/** A group with only you in it and no expenses: ways to bring in the second person. */
export const NoMembers: React.FC<{
  group: { id: number; name: string; publicId: string };
  onShowQr: () => void;
}> = ({ group, onShowQr }) => {
  const { t } = useTranslation();

  return (
    <>
      <EmptyState id="group-alone" onAction={() => void shareInviteLink(group, t)} />
      <Section>
        <ListRow
          left={<Icon name={icons.qrCode} color={colors.tint} />}
          title={t('groups.show_qr')}
          action
          onPress={onShowQr}
        />
        <ListRow
          left={<Icon name={icons.groupAdd} color={colors.tint} />}
          title={t('groups.add_by_email')}
          action
          onPress={() =>
            router.push({
              pathname: '/groups/[groupId]/add-members',
              params: { groupId: String(group.id) },
            })
          }
        />
      </Section>
    </>
  );
};
