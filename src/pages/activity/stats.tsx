import { useTranslation } from 'react-i18next';

import { StatsPage } from '~/components/Stats/StatsPage';
import { type NextPageWithUser } from '~/types';

const PersonalStatsPage: NextPageWithUser = ({ user }) => {
  const { t } = useTranslation();
  return (
    <StatsPage
      title={t('stats.personal_title')}
      subtitle={t('stats.personal_subtitle')}
      back="/activity"
      userId={user.id}
    />
  );
};

PersonalStatsPage.auth = true;

export default PersonalStatsPage;
