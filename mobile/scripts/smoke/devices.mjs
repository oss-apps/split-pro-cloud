// The emulator and simulator the smoke test runs on. Locally each is a dedicated device
// ("SplitPro_Smoke" AVD, "SplitPro Smoke" simulator), created on first use, so the test never
// touches the app data on your everyday devices. The tap positions in the flows assume these
// device models (Pixel 9, iPhone 17 Pro).
import { spawn } from 'node:child_process';
import { existsSync, openSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import { log, run, sleep, tryRun } from './util.mjs';

export const AVD_NAME = 'SplitPro_Smoke';
const AVD_DEVICE = 'pixel_9';
export const SIMULATOR_NAME = 'SplitPro Smoke';
const SIMULATOR_TYPE = 'iPhone 17 Pro';

export const androidHome = () =>
  process.env.ANDROID_HOME ||
  process.env.ANDROID_SDK_ROOT ||
  path.join(homedir(), 'Library/Android/sdk');

const sdkTool = (...parts) => path.join(androidHome(), ...parts);
export const adb = (...args) => run(sdkTool('platform-tools/adb'), args, { quiet: true });
const tryAdb = (...args) => tryRun(sdkTool('platform-tools/adb'), args);

const runningEmulators = () =>
  tryAdb('devices')
    .stdout.split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial?.startsWith('emulator-') && 'device' === state)
    .map(([serial]) => serial);

const avdName = (serial) =>
  tryAdb('-s', serial, 'emu', 'avd', 'name').stdout.split('\n')[0]?.trim() ?? '';

/** An installed system image for the AVD, e.g. "system-images;android-36;google_apis;arm64-v8a". */
const systemImage = () => {
  const root = sdkTool('system-images');
  const abi = 'arm64' === process.arch ? 'arm64-v8a' : 'x86_64';
  const images = existsSync(root)
    ? readdirSync(root).flatMap((api) =>
        readdirSync(path.join(root, api)).flatMap((tag) =>
          existsSync(path.join(root, api, tag, abi)) ? [`system-images;${api};${tag};${abi}`] : [],
        ),
      )
    : [];
  const byApi = (image) => Number(image.split(';')[1].replace(/\D/g, '')) || 0;
  const best = images.sort((a, b) => byApi(b) - byApi(a))[0];
  if (!best) {
    throw new Error(
      `No Android system image for ${abi} in ${root}. Install one, e.g. ` +
        `sdkmanager "system-images;android-36;google_apis;${abi}".`,
    );
  }
  return best;
};

/**
 * The emulator to test on: SMOKE_ANDROID_SERIAL, a running SplitPro_Smoke, or (in CI, where the
 * workflow starts one) the only running emulator; otherwise boots SplitPro_Smoke headless,
 * creating it first if needed. Returns { serial, stop }.
 */
export const androidDevice = async ({ logFile, ci }) => {
  if (process.env.SMOKE_ANDROID_SERIAL) {
    return { serial: process.env.SMOKE_ANDROID_SERIAL, stop: () => {} };
  }
  const running = runningEmulators();
  const own = running.find((serial) => AVD_NAME === avdName(serial));
  if (own) {
    return { serial: own, stop: () => {} };
  }
  if (ci && 1 === running.length) {
    return { serial: running[0], stop: () => {} };
  }

  const avds = tryRun(sdkTool('emulator/emulator'), ['-list-avds']).stdout.split('\n');
  if (!avds.map((a) => a.trim()).includes(AVD_NAME)) {
    const image = systemImage();
    log(`android: creating the ${AVD_NAME} emulator (${image})`);
    run(
      '/bin/sh',
      [
        '-c',
        `echo no | "${sdkTool('cmdline-tools/latest/bin/avdmanager')}" create avd -n ${AVD_NAME} -k "${image}" -d ${AVD_DEVICE}`,
      ],
      { quiet: true },
    );
  }

  const port = 5580;
  const serial = `emulator-${port}`;
  log(`android: booting ${AVD_NAME} (headless) as ${serial}`);
  const out = openSync(logFile, 'a');
  const child = spawn(
    sdkTool('emulator/emulator'),
    [
      '-avd',
      AVD_NAME,
      '-port',
      String(port),
      '-no-window',
      '-no-audio',
      '-no-boot-anim',
      '-no-snapshot',
    ],
    { stdio: ['ignore', out, out], detached: true },
  );
  child.unref();
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    if ('1' === tryAdb('-s', serial, 'shell', 'getprop', 'sys.boot_completed').stdout.trim()) {
      return {
        serial,
        stop: () => tryAdb('-s', serial, 'emu', 'kill'),
      };
    }
    await sleep(2000);
  }
  throw new Error(`The ${AVD_NAME} emulator didn't boot in 4 minutes; see ${logFile}.`);
};

export const installAndroid = (serial, apk) => {
  // A build signed with another key (a store or dev build) can't be updated in place.
  if (!tryAdb('-s', serial, 'install', '-r', apk).ok) {
    tryAdb('-s', serial, 'uninstall', 'app.splitpro');
    adb('-s', serial, 'install', apk);
  }
};

const simctl = (...args) => run('xcrun', ['simctl', ...args], { quiet: true });

/** The SplitPro Smoke simulator, created and booted if needed. Returns { udid, name, runtime, stop }. */
export const iosDevice = () => {
  const list = JSON.parse(simctl('list', 'devices', 'available', '--json')).devices;
  const iosRuntimes = Object.keys(list)
    .filter((runtime) => runtime.includes('iOS'))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  let found = iosRuntimes
    .flatMap((runtime) => list[runtime].map((device) => ({ ...device, runtime })))
    .find((device) => SIMULATOR_NAME === device.name);
  if (!found) {
    const runtime = iosRuntimes[0];
    if (!runtime) {
      throw new Error('No iOS simulator runtime. Install one in Xcode > Settings > Components.');
    }
    log(`ios: creating the "${SIMULATOR_NAME}" simulator (${SIMULATOR_TYPE}, ${runtime})`);
    const udid = simctl('create', SIMULATOR_NAME, SIMULATOR_TYPE, runtime).trim();
    found = { udid, name: SIMULATOR_NAME, runtime, state: 'Shutdown' };
  }
  const wasBooted = 'Booted' === found.state;
  if (!wasBooted) {
    log(`ios: booting "${SIMULATOR_NAME}"`);
    tryRun('xcrun', ['simctl', 'boot', found.udid]);
  }
  simctl('bootstatus', found.udid, '-b');
  return {
    udid: found.udid,
    name: SIMULATOR_NAME,
    runtime: found.runtime.split('.').pop(),
    stop: () => (wasBooted ? null : tryRun('xcrun', ['simctl', 'shutdown', found.udid])),
  };
};

export const installIos = (udid, app) => {
  tryRun('xcrun', ['simctl', 'uninstall', udid, 'app.splitpro']);
  simctl('install', udid, app);
};
