import { Stack } from 'expo-router';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { StatsScreen } from '@/components/stats/StatsScreen';
import { StatsTitle } from '@/components/stats/StatsTitle';

/** Your share across groups and friends, in the Activity tab. */
const PersonalStatsScreen = () => {
  const { t } = useTranslation();

  return (
    <>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <StatsTitle title={t('stats.personal_title')} subtitle={t('stats.personal_subtitle')} />
          ),
        }}
      />
      <StatsScreen />
    </>
  );
};

export default PersonalStatsScreen;
