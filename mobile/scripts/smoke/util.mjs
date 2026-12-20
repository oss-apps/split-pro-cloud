// Small process helpers for the smoke test. No dependencies.
import { spawnSync } from 'node:child_process';

export const log = (message) => console.info(`\n▸ ${message}`);

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs a command and returns { ok, status, stdout, stderr }, never throwing. */
export const tryRun = (command, args = [], options = {}) => {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    ...options,
    stdio: options.stdio ?? 'pipe',
  });
  return {
    ok: 0 === result.status,
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? (result.error ? String(result.error.message) : ''),
  };
};

/**
 * Runs a command, streaming its output unless `quiet`, and throws if it fails. With `quiet`,
 * the output is shown only on failure. Returns stdout when quiet.
 */
export const run = (command, args = [], { quiet = false, ...options } = {}) => {
  const result = tryRun(command, args, { ...options, stdio: quiet ? 'pipe' : 'inherit' });
  if (!result.ok) {
    if (quiet) {
      process.stderr.write(result.stdout.slice(-4000));
      process.stderr.write(result.stderr.slice(-4000));
    }
    throw new Error(`\`${[command, ...args].join(' ')}\` failed (exit ${result.status}).`);
  }
  return result.stdout;
};

/** Whether a command is on the PATH. */
export const has = (command) => tryRun('/bin/sh', ['-c', `command -v "${command}"`]).ok;
