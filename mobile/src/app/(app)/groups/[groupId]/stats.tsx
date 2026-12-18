import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { StatsScreen } from '@/components/stats/StatsScreen';
import { StatsTitle } from '@/components/stats/StatsTitle';
import { useGroupIdParam } from '@/components/group/useGroupDetails';
import { api } from '@/lib/api';

/** A group's stats: spending by week, month or year, and who picked up the tab. */
const GroupStatsScreen = () => {
  const { t } = useTranslation();
  const groupId = useGroupIdParam();
  const group = api.group.getGroupDetails.useQuery(
    { groupId },
    { enabled: !Number.isNaN(groupId) },
  );

  return (
    <>
      <Stack.Screen
        options={{
          headerTitle: () => <StatsTitle title={t('stats.title')} subtitle={group.data?.name} />,
        }}
      />
      <StatsScreen groupId={groupId} archived={!!group.data?.archivedAt} />
    </>
  );
};

export default GroupStatsScreen;
