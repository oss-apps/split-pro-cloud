import type { PrismaClient } from '@prisma/client';
import { setTimeout as delay } from 'node:timers/promises';
import { matchArt, requestScene, seededArt } from '~/server/groupArt';

type Row = { id: number; name: string; createdAt: Date };

/** Resolve names outside transactions. Neither a concurrent rename nor a manual choice can be lost. */
export const backfillGroupArt = async (db: Pick<PrismaClient, '$queryRaw'>) => {
  const counts = { keyword: 0, jev: 0, default: 0 };
  const cutoff = Date.now() - 90 * 86_400_000;
  const key = process.env.TYPESAFE_API_KEY?.trim();
  const cache = new Map<string, unknown>();
  let nextRequest = 0;
  const lookup = async (name: string) => {
    if (!key) return;
    if (cache.has(name)) return cache.get(name);
    if (nextRequest > Date.now()) await delay(nextRequest - Date.now());
    nextRequest = Date.now() + 500;
    const result = await requestScene(name, key, AbortSignal.timeout(2000));
    if (cache.size >= 500) cache.clear();
    cache.set(name, result);
    return result;
  };

  let after = 0;
  for (;;) {
    const rows = await db.$queryRaw<Row[]>`
      SELECT id, name, "createdAt" FROM "Group"
      WHERE id > ${after} AND "artSource" IS NULL AND "artKey" IS NULL
      ORDER BY id LIMIT 100`;
    if (!rows.length) return counts;

    const values = [];
    for (const { id, name, createdAt } of rows) {
      const art = await matchArt(name, createdAt.getTime() >= cutoff ? lookup : undefined);
      values.push({ id, name, ...(art ?? seededArt(id)) });
      after = id;
    }
    // One short write per batch, preserving updatedAt and never overwriting a concurrent change.
    const updated = await db.$queryRaw<{ artSource: keyof typeof counts }[]>`
      UPDATE "Group" g SET "artKey" = v."artKey", "artSource" = v."artSource"
      FROM jsonb_to_recordset(${JSON.stringify(values)}::jsonb)
        AS v(id int, name text, "artKey" text, "artSource" text)
      WHERE g.id = v.id AND g.name = v.name AND g."artSource" IS NULL AND g."artKey" IS NULL
      RETURNING g."artSource"`;
    for (const { artSource } of updated) counts[artSource]++;
  }
};
