// The local SplitPro web app the smoke test's app talks to: Postgres (a Docker container, or the
// database in SMOKE_DATABASE_URL), migrated and seeded from scratch, and `next dev` on SMOKE.port.
import { spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import path from 'node:path';

import { SMOKE, SMOKE_URL } from './config.mjs';
import { log, run, sleep, tryRun } from './util.mjs';

const LOCAL_DB = `postgresql://postgres:postgres@localhost:${SMOKE.dbPort}/splitpro_smoke`;

/** The server's environment: the reviewers' fixed-code login, and a dummy mail server so the
 * email sign-in shows (the fixed-code login never sends mail). */
const serverEnv = (databaseUrl) => ({
  ...process.env,
  NODE_ENV: 'development',
  DATABASE_URL: databaseUrl,
  NEXTAUTH_SECRET: 'splitpro-smoke-test-secret',
  NEXTAUTH_URL: SMOKE_URL,
  NEXTAUTH_URL_INTERNAL: SMOKE_URL,
  EMAIL_SERVER_HOST: 'localhost',
  EMAIL_SERVER_PORT: '1025',
  FROM_EMAIL: 'smoke@splitpro.test',
  REVIEW_LOGIN_EMAIL: SMOKE.email,
  REVIEW_LOGIN_CODE: SMOKE.code,
  // "Paid by: multiple people", so the test covers it whatever production has.
  MULTI_PAYER_UI_ENABLED: 'true',
  NEXT_TELEMETRY_DISABLED: '1',
});

const startDatabase = async () => {
  if (process.env.SMOKE_DATABASE_URL) {
    return process.env.SMOKE_DATABASE_URL;
  }
  tryRun('docker', ['rm', '-f', SMOKE.dbContainer]);
  run('docker', [
    'run',
    '-d',
    '--name',
    SMOKE.dbContainer,
    '-e',
    'POSTGRES_PASSWORD=postgres',
    '-e',
    'POSTGRES_DB=splitpro_smoke',
    '-p',
    `127.0.0.1:${SMOKE.dbPort}:5432`,
    'postgres:16',
  ]);
  for (let i = 0; i < 60; i += 1) {
    if (tryRun('docker', ['exec', SMOKE.dbContainer, 'pg_isready', '-U', 'postgres']).ok) {
      // pg_isready can answer before the init scripts' restart; wait a little longer.
      await sleep(1500);
      return LOCAL_DB;
    }
    await sleep(1000);
  }
  throw new Error('Postgres did not start. Is Docker running?');
};

const waitForServer = async (child) => {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (null !== child.exitCode) {
      throw new Error(`The web app exited (code ${child.exitCode}); see its log.`);
    }
    try {
      const response = await fetch(`${SMOKE_URL}/api/auth/providers`);
      if (response.ok) {
        return;
      }
    } catch {
      // not up yet
    }
    await sleep(2000);
  }
  throw new Error(`The web app didn't answer on ${SMOKE_URL} within 3 minutes; see its log.`);
};

/** `next dev` compiles each route on its first request; do that now, not while the app waits. */
const warmUp = async () => {
  const paths = ['/api/mobile/auth/email', '/api/mobile/auth/email/verify', '/api/trpc/user.me'];
  await Promise.all(
    paths.map((p) =>
      fetch(`${SMOKE_URL}${p}`, { method: p.startsWith('/api/mobile') ? 'POST' : 'GET' }).catch(
        () => null,
      ),
    ),
  );
};

/**
 * Starts the server and returns { url, stop }. The log goes to `logFile`.
 */
export const startServer = async ({ repoRoot, logFile }) => {
  if (
    await fetch(`${SMOKE_URL}/api/auth/providers`).then(
      () => true,
      () => false,
    )
  ) {
    throw new Error(
      `Something is already listening on ${SMOKE_URL}. Stop it (the smoke test needs that port).`,
    );
  }
  log(`Starting Postgres and the web app on ${SMOKE_URL} (log: ${logFile})`);
  const databaseUrl = await startDatabase();
  const env = serverEnv(databaseUrl);
  const prisma = path.join(repoRoot, 'node_modules/.bin/prisma');
  run(prisma, ['migrate', 'reset', '--force', '--skip-seed', '--skip-generate'], {
    cwd: repoRoot,
    env,
    quiet: true,
  });
  run(process.execPath, [path.join(repoRoot, 'mobile/scripts/smoke/seed.mjs')], {
    cwd: repoRoot,
    env,
  });

  const out = openSync(logFile, 'a');
  const child = spawn(
    path.join(repoRoot, 'node_modules/.bin/next'),
    ['dev', '--port', String(SMOKE.port)],
    { cwd: repoRoot, env, stdio: ['ignore', out, out], detached: true },
  );
  const stop = () => {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // already gone
    }
    if (!process.env.SMOKE_DATABASE_URL) {
      tryRun('docker', ['rm', '-f', SMOKE.dbContainer]);
    }
  };
  try {
    await waitForServer(child);
    await warmUp();
  } catch (error) {
    stop();
    throw error;
  }
  return { url: SMOKE_URL, databaseUrl, stop };
};
