import { api } from '~/utils/api';

/**
 * Which features the server has on, and its public URLs. _app loads it for every signed-in page.
 * Reading it in getServerSideProps instead makes each click on a link wait for the server first.
 */
export const useAppConfig = () =>
  api.user.getAppConfig.useQuery(undefined, { staleTime: Infinity, cacheTime: Infinity });
