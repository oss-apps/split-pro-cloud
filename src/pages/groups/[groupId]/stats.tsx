import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';

import { StatsPage } from '~/components/Stats/StatsPage';
import { type NextPageWithUser } from '~/types';
import { api } from '~/utils/api';

const GroupStatsPage: NextPageWithUser = ({ user }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const groupId = parseInt(router.query.groupId as string);
  const group = api.group.getGroupDetails.useQuery({ groupId }, { enabled: !isNaN(groupId) });
  if (isNaN(groupId)) return null;
  return (
    <StatsPage
      title={t('stats.title')}
      subtitle={group.data?.name}
      back={`/groups/${groupId}`}
      groupId={groupId}
      userId={user.id}
      archived={!!group.data?.archivedAt}
    />
  );
};

GroupStatsPage.auth = true;

export default GroupStatsPage;
