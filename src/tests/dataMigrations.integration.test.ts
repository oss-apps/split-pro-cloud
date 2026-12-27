/**
 * Data migrations rewrite production rows on startup: each must run exactly once, and a failing
 * one must be retried on the next start without running the ones before it again.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { type PrismaClient } from '@prisma/client';

import type * as Migrations from '~/migrations';

const databaseUrl = process.env.TEST_DATABASE_URL;

/** The runner keeps its version in AppMetadata, so these tests get a schema of their own. */
const schema = `data_migrations_${Date.now()}_${Math.round(Math.random() * 1e6)}`;
const schemaUrl = () => {
  const url = new URL(databaseUrl!);
  url.searchParams.set('schema', schema);
  return url.toString();
};

let db: PrismaClient;
let migrations: typeof Migrations;

before(async () => {
  if (!databaseUrl) {
    return;
  }
  assert.match(new URL(databaseUrl).pathname, /test/i, 'Refusing to use a non-test database');
  process.env.DATABASE_URL = schemaUrl();
  process.env.SKIP_ENV_VALIDATION = '1';
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: schemaUrl() },
    stdio: 'ignore',
  });
  [{ db }, migrations] = await Promise.all([import('~/server/db'), import('~/migrations')]);
});

after(async () => {
  if (!databaseUrl) {
    return;
  }
  await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await db.$disconnect();
});

void test(
  'data migrations: run once, and a failure is retried next start without stopping startup',
  { skip: !databaseUrl },
  async () => {
    const runs: string[] = [];
    const errors: unknown[] = [];
    const originalError = console.error;
    const originalLog = console.log;
    console.error = (...args: unknown[]) => errors.push(args);
    console.log = () => undefined;

    try {
      const ok = { version: '1.0.0', name: 'ok', run: async () => runs.push('ok') };
      const failing = {
        version: '1.1.0',
        name: 'failing',
        run: async () => {
          runs.push('failing');
          throw new Error('boom user@example.com');
        },
      };

      assert.equal(await migrations.runDataMigrations(db, [ok, failing]), false);
      const version = () =>
        db.appMetadata.findUnique({ where: { key: migrations.DATA_VERSION_KEY } });
      assert.equal((await version())?.value, '1.0.0');
      assert.ok(!JSON.stringify(errors).includes('user@example.com'));

      // Next start: only the failed one runs again
      assert.equal(
        await migrations.runDataMigrations(db, [
          ok,
          { ...failing, run: async () => runs.push('fixed') },
        ]),
        true,
      );
      assert.deepEqual(runs, ['ok', 'failing', 'fixed']);
      assert.equal((await version())?.value, '1.1.0');

      // And then nothing runs again
      assert.equal(await migrations.runDataMigrations(db, [ok, failing]), true);
      assert.deepEqual(runs, ['ok', 'failing', 'fixed']);

      // Production is at 1.2.0 and skips anything up to it. The real list runs on a fresh database
      assert.ok(migrations.DATA_MIGRATIONS.every(({ version }) => version > '1.2.0'));
      await db.appMetadata.deleteMany();
      assert.equal(await migrations.runDataMigrations(db), true);
    } finally {
      console.error = originalError;
      console.log = originalLog;
    }
  },
);
