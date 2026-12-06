import { env } from '~/env';
import { AdminApiError, adminApiRoute } from '~/server/adminApi';
import { runReconcile } from '~/server/api/services/adminReconcile';

// Read by `adminApiRoute`, once the request is authorised
export const config = { api: { bodyParser: false } };

/**
 * GET /api/admin/reconcile
 * Read-only balance reconciliation: recomputes every Balance and GroupBalance row from the
 * expenses and reports what differs (ids and cents only). One read-only snapshot on a connection
 * of its own; 429 while another run is in progress. See `adminReconcile.ts`.
 */
export default adminApiRoute(['GET'], async (_req, res) => {
  const result = await runReconcile({ databaseUrl: env.DATABASE_URL });
  if (!result) {
    throw new AdminApiError(429, 'A reconciliation is already running');
  }
  res.status(200).json(result);
});
