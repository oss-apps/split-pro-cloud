import type { RouterOutputs } from './api';

export type AppConfig = RouterOutputs['user']['getAppConfig'];

/** Until the server answers: no invite emails, receipts without a preview, one payer. */
export const DEFAULT_CONFIG: AppConfig = {
  categorySuggestions: false,
  invitesEnabled: false,
  storagePublicUrl: null,
  multiPayerEnabled: false,
};
