#!/usr/bin/env node
// The SplitPro release smoke test: every main flow of the app, tapped through on an Android
// emulator and an iOS simulator, in release builds of the current commit, against a seeded local
// server. A pass is recorded for the release gate (scripts/release/smoke-gate.mjs). See
// RELEASING.md, "Smoke test", and README.md here.
//
//   node mobile/scripts/smoke/smoke.mjs [--platform android|ios|all] [options]
//
// Options:
//   --platform <p>   android, ios or all (default: all; iOS needs a Mac)
//   --build-only     only build the release app(s), e.g. before CI starts the emulator
//   --skip-build     reuse the last build; refused unless it's from this commit (with uncommitted
//                    changes any build will do, as nothing is recorded)
//   --no-report      don't post the result as a GitHub commit status
//   --part <n>       only that part of the flows (PARTS in config.mjs), as CI does on two emulators;
//                    a part never records a result, the workflow does once both passed
//   --keep           leave the server, emulator and simulator running afterwards
//   --ci             CI mode: use the running emulator and the x86_64 ABI
// Env: SMOKE_DATABASE_URL (use this Postgres instead of a Docker one), SMOKE_ANDROID_SERIAL,
// SMOKE_OUT_DIR (logs, default $TMPDIR/splitpro-smoke), ANDROID_HOME, JAVA_HOME, MAESTRO_BIN.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS_CONTEXT, originRepo, writeMarker } from '../release/smoke-gate.mjs';
import { clearStamp, isBuildOf, stampBuild } from './build-stamp.mjs';
import { FLOWS, PARTS, flowEnv } from './config.mjs';
import { androidDevice, androidHome, installAndroid, iosDevice, installIos } from './devices.mjs';
import { buildApp } from './native.mjs';
import { expectedAfter, verifyServerState } from './expectations.mjs';
import { startServer } from './server.mjs';
import { has, log, run, tryRun } from './util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.resolve(here, '../..');
const repoRoot = path.resolve(mobileDir, '..');
const MAESTRO_VERSION = '2.14.0';

const parseArgs = (argv) => {
  const flag = (name) => argv.includes(`--${name}`);
  const value = (name) => {
    const i = argv.indexOf(`--${name}`);
    return -1 === i ? undefined : argv[i + 1];
  };
  const platform = value('platform') ?? 'all';
  if (!['android', 'ios', 'all'].includes(platform)) {
    throw new Error(`--platform is android, ios or all, not "${platform}".`);
  }
  const part = value('part');
  if (flag('part') && !PARTS[part]) {
    throw new Error(`--part is ${Object.keys(PARTS).join(' or ')}, not "${part}".`);
  }
  return {
    part,
    platforms: 'all' === platform ? ['android', 'ios'] : [platform],
    buildOnly: flag('build-only'),
    skipBuild: flag('skip-build'),
    report: !flag('no-report'),
    keep: flag('keep'),
    ci: flag('ci') || 'true' === process.env.CI,
  };
};

const git = (...args) => run('git', args, { cwd: repoRoot, quiet: true }).trim();

/**
 * Uncommitted changes to anything that goes into the app or its server. A run on such a tree
 * still tests, but its pass isn't recorded: it wouldn't be the commit that gets published.
 */
const dirtyFiles = () =>
  git(
    'status',
    '--porcelain',
    '--',
    'mobile',
    'src',
    'prisma',
    'public',
    'package.json',
    'pnpm-lock.yaml',
  )
    .split('\n')
    .filter(Boolean);

/** Whether the checkout is still exactly `commit`: it can change while a build or the flows run. */
const isCleanAt = (commit) => commit === git('rev-parse', 'HEAD') && !dirtyFiles().length;

const ARTIFACTS = {
  android: path.join(mobileDir, 'android/app/build/outputs/apk/release/app-release.apk'),
  ios: path.join(mobileDir, 'ios/build/Build/Products/Release-iphonesimulator/SplitPro.app'),
};

/** Before anything runs, so a refusal records nothing: it says nothing about the commit. */
const checkEarlierBuilds = (platforms, commit, dirty) =>
  platforms.forEach((platform) => {
    const artifact = ARTIFACTS[platform];
    if (!existsSync(artifact)) throw new Error(`No earlier ${platform} build at ${artifact}.`);
    if (!dirty.length && !isBuildOf(artifact, commit)) {
      throw new Error(
        `--skip-build: the ${platform} build at ${artifact} isn't known to be from ${commit.slice(0, 12)}. Run without --skip-build.`,
      );
    }
  });

const findJava = () => {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const candidates = [
    '/opt/homebrew/opt/openjdk@17',
    '/opt/homebrew/opt/openjdk',
    '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
  ];
  return candidates.find((dir) => existsSync(path.join(dir, 'bin/java')));
};

const maestroBin = () => {
  const candidates = [process.env.MAESTRO_BIN, path.join(homedir(), '.maestro/bin/maestro')];
  return candidates.find((bin) => bin && existsSync(bin)) ?? (has('maestro') ? 'maestro' : null);
};

const preflight = ({ platforms, buildOnly, skipBuild }) => {
  const problems = [];
  if (
    !existsSync(path.join(repoRoot, 'node_modules')) ||
    (!skipBuild && !existsSync(path.join(mobileDir, 'node_modules')))
  ) {
    problems.push('Install dependencies: `pnpm install` in the repo root and in mobile/.');
  }
  if (!findJava()) {
    problems.push(
      'Java 17 is needed (Gradle, Maestro): `brew install openjdk@17` or set JAVA_HOME.',
    );
  }
  if (!buildOnly && !maestroBin()) {
    problems.push(
      `Maestro is needed: curl -fsSL https://get.maestro.mobile.dev | MAESTRO_VERSION=${MAESTRO_VERSION} bash`,
    );
  }
  if (
    platforms.includes('android') &&
    !existsSync(path.join(androidHome(), 'platform-tools/adb'))
  ) {
    problems.push(`The Android SDK isn't at ${androidHome()}; install it or set ANDROID_HOME.`);
  }
  if (platforms.includes('ios') && ('darwin' !== process.platform || !has('xcodebuild'))) {
    problems.push('The iOS run needs a Mac with Xcode.');
  }
  if (!buildOnly && !process.env.SMOKE_DATABASE_URL && !tryRun('docker', ['info']).ok) {
    problems.push(
      'Docker is needed for the test database (or set SMOKE_DATABASE_URL). Is it running?',
    );
  }
  if (problems.length) {
    throw new Error(`Can't run the smoke test yet:\n- ${problems.join('\n- ')}`);
  }
};

const maestroEnv = () => ({
  ...process.env,
  JAVA_HOME: findJava(),
  MAESTRO_CLI_NO_ANALYTICS: '1',
  MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true',
});

/** Maestro lost the device (adb or the simulator dropped it), not a failing step. */
const DEVICE_LOST =
  /device offline|device '[^']*' not found|Device server died|Connection refused|xctest.*(timed out|not running)/i;

/**
 * Runs the flows, streaming Maestro's output. Returns { passed, deviceLost }.
 */
const runFlows = ({ platform, device, maestro, outDir, attempt, flows }) => {
  const env = flowEnv(expectedAfter(flows).owed);
  // JSON is YAML. Like flows/config.yaml, for these flows only.
  const config = path.join(outDir, 'config.yaml');
  writeFileSync(
    config,
    JSON.stringify({
      flows: flows.map((flow) => `${flow}.yaml`),
      executionOrder: { continueOnFailure: false, flowsOrder: flows },
    }),
  );
  const args = [
    '--device',
    device,
    'test',
    // Reinstalling Maestro's driver apps each run makes the emulator drop off adb now and then.
    '--no-reinstall-driver',
    ...Object.entries(env).flatMap(([key, val]) => ['-e', `${key}=${val}`]),
    '--config',
    config,
    '--format',
    'junit',
    '--output',
    path.join(outDir, `report-${attempt}.xml`),
    '--debug-output',
    path.join(outDir, `debug-${attempt}`),
    // Screenshots and logs straight in that folder, not a hidden .maestro one.
    '--flatten-debug-output',
    path.join(here, 'flows'),
  ];
  log(`${platform}: running the flows (report: ${outDir})`);
  return new Promise((resolve) => {
    const child = spawn(maestro, args, { env: maestroEnv() });
    let output = '';
    const tee = (stream) => (chunk) => {
      output += chunk;
      stream.write(chunk);
    };
    child.stdout.on('data', tee(process.stdout));
    child.stderr.on('data', tee(process.stderr));
    child.on('close', (code) => {
      writeFileSync(path.join(outDir, `maestro-${attempt}.log`), output);
      resolve({
        passed: 0 === code,
        deviceLost: 0 !== code && DEVICE_LOST.test(output),
        failedFlow: output.match(/\[Failed\] (\S+)/)?.[1],
      });
    });
  });
};

const postStatus = (commit, platform, state, description) => {
  if (!has('gh')) {
    console.warn('gh is not installed; the result is recorded on this machine only.');
    return;
  }
  const result = tryRun(
    'gh',
    [
      'api',
      '-X',
      'POST',
      `repos/${originRepo(repoRoot)}/statuses/${commit}`,
      '-f',
      `state=${state}`,
      '-f',
      `context=${STATUS_CONTEXT(platform)}`,
      '-f',
      `description=${description.slice(0, 140)}`,
    ],
    { cwd: repoRoot },
  );
  if (result.ok) {
    console.info(
      `Posted ${STATUS_CONTEXT(platform)}: ${state} on ${commit.slice(0, 12)} to GitHub.`,
    );
  } else {
    console.warn(
      `Couldn't post ${STATUS_CONTEXT(platform)} to GitHub (is the commit pushed?): ${result.stderr.trim()}`,
    );
  }
};

/**
 * Records a platform's result for the commit (marker file and, unless --no-report, the commit
 * status). Only for a clean checkout: otherwise it isn't the commit's result.
 */
const recordResult = ({ commit, platform, passed, details, description, report }) => {
  const state = passed ? 'success' : 'failure';
  const file = writeMarker(commit, platform, state, details, { cwd: repoRoot });
  console.info(`Recorded the ${platform} ${state} for ${commit.slice(0, 12)} in ${file}.`);
  if (report) {
    postStatus(commit, platform, state, description);
  }
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  preflight(options);
  process.env.JAVA_HOME = findJava();
  process.env.ANDROID_HOME = androidHome();
  const commit = git('rev-parse', 'HEAD');
  const dirty = dirtyFiles();
  if (options.skipBuild) checkEarlierBuilds(options.platforms, commit, dirty);
  // A part isn't the commit's result: only a run of every flow is.
  const records = !dirty.length && !options.part;
  const results = {};
  try {
    await runSmoke({ options, commit, dirty, records, results });
  } catch (error) {
    // A build or device that fails is a failed run for the platforms it didn't get to.
    if (records) {
      options.platforms
        .filter((platform) => !(platform in results))
        .forEach((platform) =>
          recordResult({
            commit,
            platform,
            passed: false,
            details: { error: error.message.slice(0, 500) },
            description: `Didn't finish: ${error.message.split('\n')[0]}`,
            report: options.report,
          }),
        );
    }
    throw error;
  }
};

const runSmoke = async ({ options, commit, dirty, records, results }) => {
  const suite = options.part ? PARTS[options.part] : FLOWS;
  const startedAt = new Date();
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  const outRoot = path.join(
    process.env.SMOKE_OUT_DIR ?? path.join(tmpdir(), 'splitpro-smoke'),
    `${commit.slice(0, 12)}-${stamp}`,
  );
  mkdirSync(outRoot, { recursive: true });
  log(
    `Smoke test of ${commit.slice(0, 12)} on ${options.platforms.join(' and ')} (logs: ${outRoot})`,
  );
  if (dirty.length) {
    console.warn(
      `Uncommitted changes, so a pass won't count for publishing:\n  ${dirty.join('\n  ')}`,
    );
  }

  const builds = {};
  for (const platform of options.platforms) {
    if (options.skipBuild) {
      builds[platform] = { artifact: ARTIFACTS[platform], fingerprint: null };
      continue;
    }
    clearStamp(ARTIFACTS[platform]);
    builds[platform] = buildApp(mobileDir, platform, {
      abi: options.ci ? 'x86_64' : 'arm64' === process.arch ? 'arm64-v8a' : 'x86_64',
      logFile: path.join(outRoot, `${platform}-build.log`),
    });
    if (!dirty.length) {
      if (!isCleanAt(commit)) {
        throw new Error(`The checkout changed during the ${platform} build. Run it again.`);
      }
      stampBuild(builds[platform].artifact, commit);
    }
  }
  if (options.buildOnly) {
    log('Built. Run again without --build-only (with --skip-build) to test.');
    return;
  }

  const maestro = maestroBin();
  const server = await startServer({ repoRoot, logFile: path.join(outRoot, 'server.log') });
  const stops = [server.stop];
  try {
    for (const platform of options.platforms) {
      const outDir = path.join(outRoot, platform);
      mkdirSync(outDir, { recursive: true });
      const began = Date.now();
      // Each platform starts from the same seeded data.
      run(process.execPath, [path.join(here, 'seed.mjs')], {
        cwd: repoRoot,
        env: { ...process.env, DATABASE_URL: server.databaseUrl },
        quiet: true,
      });

      let device;
      let deviceLabel;
      if ('android' === platform) {
        const emulator = await androidDevice({
          logFile: path.join(outDir, 'emulator.log'),
          ci: options.ci,
        });
        stops.push(emulator.stop);
        installAndroid(emulator.serial, builds.android.artifact);
        device = emulator.serial;
        deviceLabel = `Android emulator ${emulator.serial}`;
      } else {
        const simulator = iosDevice();
        stops.push(simulator.stop);
        installIos(simulator.udid, builds.ios.artifact);
        device = simulator.udid;
        deviceLabel = `${simulator.name} (${simulator.runtime})`;
      }

      let attempt = 1;
      let flows = await runFlows({ platform, device, maestro, outDir, attempt, flows: suite });
      // Once more if the device dropped out, from a fresh seed; never for a failing step.
      if (!flows.passed && flows.deviceLost) {
        console.warn(`${platform}: Maestro lost the device; running the flows again.`);
        attempt += 1;
        run(process.execPath, [path.join(here, 'seed.mjs')], {
          cwd: repoRoot,
          env: { ...process.env, DATABASE_URL: server.databaseUrl },
          quiet: true,
        });
        flows = await runFlows({ platform, device, maestro, outDir, attempt, flows: suite });
      }
      const flowsPassed = flows.passed;
      const serverProblems = flowsPassed ? verifyServerState(repoRoot, server.databaseUrl, suite) : [];
      const minutes = ((Date.now() - began) / 60_000).toFixed(1);
      results[platform] = {
        passed: flowsPassed && 0 === serverProblems.length,
        serverProblems,
        device: deviceLabel,
        minutes,
        attempts: attempt,
        failedFlow: flows.failedFlow ?? (serverProblems.length ? 'the server check' : undefined),
        outDir,
      };
      serverProblems.forEach((problem) => console.error(`✗ ${platform}: ${problem}`));
      const r = results[platform];
      // The workflow posts the result once both parts pass, so a part has to be the commit's too.
      if (options.part && options.ci && (dirty.length || !isCleanAt(commit))) {
        r.passed = false;
        console.error(`✗ ${platform}: the checkout isn't exactly ${commit.slice(0, 12)}.`);
      }
      if (r.passed && records && !isCleanAt(commit)) {
        console.warn(
          `${platform}: the checkout changed during the run, so the pass isn't recorded.`,
        );
      } else if (records) {
        recordResult({
          commit,
          platform,
          passed: r.passed,
          details: { device: r.device, minutes: Number(r.minutes), attempts: r.attempts },
          description: r.passed
            ? `Passed on ${r.device} in ${r.minutes} min`
            : `Failed on ${r.device}${r.failedFlow ? ` in ${r.failedFlow}` : ''}`,
          report: options.report,
        });
      }
      log(
        `${platform}: ${results[platform].passed ? 'PASSED' : 'FAILED'} in ${minutes} min on ${deviceLabel}`,
      );
    }
  } finally {
    if (!options.keep) stops.reverse().forEach((stop) => stop());
  }

  const summary = Object.entries(results).map(
    ([platform, r]) =>
      `${platform}: ${r.passed ? 'passed' : 'FAILED'} (${r.minutes} min, ${r.device})`,
  );
  writeFileSync(
    path.join(outRoot, 'result.json'),
    `${JSON.stringify({ commit, dirty, startedAt, results }, null, 2)}\n`,
  );

  const passed = Object.entries(results).filter(([, r]) => r.passed);

  log(`Smoke test of ${commit.slice(0, 12)}:\n  ${summary.join('\n  ')}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## Mobile smoke test of ${commit.slice(0, 12)}\n\n${summary.map((line) => `- ${line}`).join('\n')}\n`,
    );
  }
  if (passed.length !== options.platforms.length) {
    console.error(
      `\nFailed. Maestro's log, and screenshots of the failing step, are in ${outRoot}/<platform>.`,
    );
    process.exitCode = 1;
  }
};

main().catch((error) => {
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
});
