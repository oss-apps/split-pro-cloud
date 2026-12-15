import { env } from '~/env';
import { adminApiRoute } from '~/server/adminApi';
import { adminStatsQuery, getAdminStats } from '~/server/api/services/adminStats';
import { db } from '~/server/db';

// Read by `adminApiRoute`, once the request is authorised
export const config = { api: { bodyParser: false } };

/**
 * Accounts excluded from new user and API usage counts: demo logins for app store and app directory
 * reviewers, and any listed in `ADMIN_STATS_EXCLUDE_EMAILS`. Emails are compared without case.
 */
const internalEmails = () =>
  [
    env.REVIEWER_LOGIN_EMAIL,
    env.REVIEW_LOGIN_EMAIL,
    ...(env.ADMIN_STATS_EXCLUDE_EMAILS?.split(',') ?? []),
  ]
    .map((email) => email?.trim())
    .filter((email): email is string => !!email);

/**
 * GET /api/admin/stats?days=<1-365, default 90>
 * Read-only growth numbers: totals, daily counts for the last `days` UTC days, distinct active
 * users for the last 12 ISO weeks and 6 months, and API & MCP usage. See `adminStats.ts` for what
 * each number means.
 */
export default adminApiRoute(['GET'], async (req, res) => {
  const { days } = adminStatsQuery.parse(req.query);
  res.status(200).json(await getAdminStats(db, { days, internalEmails: internalEmails() }));
});
