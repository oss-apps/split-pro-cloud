import { z } from 'zod';

import { env } from '~/env';
import { DRILLDOWN_KINDS, DRILLDOWN_MAX_LIMIT } from '~/scripts/balanceReconcileDrilldown';
import { parsePair } from '~/scripts/balanceReconcilePair';
import { AdminApiError, adminApiRoute } from '~/server/adminApi';
import {
  RECONCILE_MISMATCH_LIMIT,
  runDrilldown,
  runPairDetail,
  runReconcile,
} from '~/server/api/services/adminReconcile';

// Read by `adminApiRoute`, once the request is authorised
export const config = { api: { bodyParser: false } };

const one = (value: unknown): unknown => (Array.isArray(value) ? (value[0] as unknown) : value);
const count = (max: number) => z.preprocess(one, z.coerce.number().int().min(0).max(max));

const SUMMARY_MAX_LIMIT = 1_000;

const querySchema = z
  .object({
    kind: z.preprocess(one, z.enum(DRILLDOWN_KINDS).optional()),
    limit: count(DRILLDOWN_MAX_LIMIT).default(RECONCILE_MISMATCH_LIMIT),
    offset: count(10_000_000).default(0),
    breakdown: z.preprocess(one, z.enum(['0', '1']).default('1')),
    pair: z.preprocess(
      one,
      z
        .string()
        .max(64)
        .transform((raw, ctx) => {
          const pair = parsePair(raw);
          if (!pair) {
            ctx.addIssue({ code: 'custom', message: 'pair is <userId>,<friendId>,<currency>' });
            return z.NEVER;
          }
          return pair;
        })
        .optional(),
    ),
  })
  .refine(({ kind, pair }) => undefined === kind || undefined === pair, {
    message: 'kind and pair cannot be combined',
    path: ['pair'],
  })
  .refine(({ kind, limit }) => undefined !== kind || limit <= SUMMARY_MAX_LIMIT, {
    message: `limit is at most ${SUMMARY_MAX_LIMIT} without a kind`,
    path: ['limit'],
  });

/**
 * GET /api/admin/reconcile
 * Read-only balance reconciliation: recomputes every Balance and GroupBalance row from the
 * expenses and reports what differs (ids and cents only). One read-only snapshot on a connection
 * of its own; 429 while another run is in progress. See `adminReconcile.ts`.
 *
 * `?kind=<kind>&limit=<=1000&offset=n&breakdown=0|1`: one kind of finding in detail instead, a
 * page of its rows with the facts that explain them and, unless `breakdown=0` (for later pages),
 * counts per fact value over every row. See `balanceReconcileDrilldown.ts`.
 *
 * `?pair=<userId>,<friendId>,<currency>`: one Balance pair in detail, every expense between the
 * two (live and deleted) with both participant rows, their settlement allocations, GroupBalance
 * and Balance rows. See `balanceReconcilePair.ts`.
 */
export default adminApiRoute(['GET'], async (req, res) => {
  const { kind, limit, offset, breakdown, pair } = querySchema.parse(req.query ?? {});
  const databaseUrl = env.DATABASE_URL;
  const result = pair
    ? await runPairDetail({ databaseUrl, pair })
    : kind
      ? await runDrilldown({ databaseUrl, kind, limit, offset, breakdown: '1' === breakdown })
      : await runReconcile({ databaseUrl, limit });
  if (!result) {
    throw new AdminApiError(429, 'A reconciliation is already running');
  }
  res.status(200).json(result);
});
