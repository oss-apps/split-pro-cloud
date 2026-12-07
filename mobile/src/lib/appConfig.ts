import { api } from './api';
import { DEFAULT_CONFIG } from './appConfigDefaults';

/** Server settings only change with a deploy, so they're fetched about once per app run. */
const STALE_TIME = 60 * 60 * 1000;

/** The server's settings the web reads at render time, e.g. whether invite emails are on. */
export const useAppConfig = () =>
  api.user.getAppConfig.useQuery(undefined, { staleTime: STALE_TIME, cacheTime: Infinity }).data ??
  DEFAULT_CONFIG;
