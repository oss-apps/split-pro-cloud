// Release builds of the app for the smoke test, built on this machine (never EAS): `expo prebuild`
// into the gitignored mobile/android and mobile/ios, a few test-only changes to those generated
// files, then a Gradle / Xcode Release build that bundles the current JS like a store build.
//
// Test-only changes (generated native files only; app code, app config and the runtime
// fingerprint are untouched):
// - expo-updates never checks for updates, so the build runs the JS it was built with instead of
//   downloading the production update;
// - Android allows plain HTTP, to reach the local server.
// The API URL is the local server's (EXPO_PUBLIC_API_URL at bundle time).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { SMOKE } from './config.mjs';
import { log, run, tryRun } from './util.mjs';

/** Bump to force a fresh prebuild when the changes below change. */
const PATCH_VERSION = 1;

/** The emulator reaches the host as 10.0.2.2; the simulator shares the host's localhost. */
export const apiUrl = (platform) =>
  `http://${'android' === platform ? '10.0.2.2' : 'localhost'}:${SMOKE.port}`;

const fingerprint = (mobileDir, platform) => {
  const out = run('npx', ['expo-updates', 'fingerprint:generate', '--platform', platform], {
    cwd: mobileDir,
    quiet: true,
  });
  return JSON.parse(out.slice(out.indexOf('{'))).hash;
};

const patchAndroid = (mobileDir) => {
  const manifest = path.join(mobileDir, 'android/app/src/main/AndroidManifest.xml');
  let xml = readFileSync(manifest, 'utf8');
  xml = xml.replace(/(EXPO_UPDATES_CHECK_ON_LAUNCH" android:value=")[A-Z_]+"/, '$1NEVER"');
  if (!xml.includes('android:usesCleartextTraffic="true"')) {
    xml = xml.replace('<application ', '<application android:usesCleartextTraffic="true" ');
  }
  if (!xml.includes('"NEVER"') || !xml.includes('usesCleartextTraffic="true"')) {
    throw new Error(`Couldn't apply the smoke test's changes to ${manifest}.`);
  }
  writeFileSync(manifest, xml);
};

const patchIos = (mobileDir) => {
  const plist = path.join(mobileDir, 'ios/SplitPro/Supporting/Expo.plist');
  run('/usr/libexec/PlistBuddy', ['-c', 'Set :EXUpdatesCheckOnLaunch NEVER', plist], {
    quiet: true,
  });
};

/**
 * Generates the native project unless it's already there for this native code (same fingerprint
 * and same test changes), so later runs only rebuild what changed.
 */
const prebuild = (mobileDir, platform) => {
  const hash = fingerprint(mobileDir, platform);
  const stampFile = path.join(mobileDir, platform, '.smoke-stamp');
  const stamp = `${hash}:${PATCH_VERSION}`;
  if (existsSync(stampFile) && stamp === readFileSync(stampFile, 'utf8').trim()) {
    log(`${platform}: native project is current (fingerprint ${hash.slice(0, 10)})`);
    return hash;
  }
  log(`${platform}: generating the native project (expo prebuild)`);
  run('npx', ['expo', 'prebuild', '--clean', '--platform', platform], {
    cwd: mobileDir,
    env: { ...process.env, CI: '1' },
    quiet: true,
  });
  ('android' === platform ? patchAndroid : patchIos)(mobileDir);
  writeFileSync(stampFile, `${stamp}\n`);
  return hash;
};

const buildEnv = (platform) => ({
  ...process.env,
  EXPO_PUBLIC_API_URL: apiUrl(platform),
  NODE_ENV: 'production',
});

const buildAndroid = (mobileDir, { abi, logFile }) => {
  log(`android: Release build (${abi}), log: ${logFile}`);
  // The bundle task doesn't see env or ../src changes as inputs, so always re-run it.
  run(
    '/bin/sh',
    [
      '-c',
      `./gradlew createBundleReleaseJsAndAssets --rerun assembleRelease -PreactNativeArchitectures=${abi} -x lintVitalRelease -x lintVitalAnalyzeRelease -x lintVitalReportRelease --console=plain > "${logFile}" 2>&1`,
    ],
    { cwd: path.join(mobileDir, 'android'), env: buildEnv('android'), quiet: true },
  ).trim();
  const apk = path.join(mobileDir, 'android/app/build/outputs/apk/release/app-release.apk');
  if (!existsSync(apk)) {
    throw new Error(`The Android build didn't produce ${apk}; see ${logFile}.`);
  }
  return apk;
};

const buildIos = (mobileDir, { logFile }) => {
  log(`ios: Release build for the simulator, log: ${logFile}`);
  // Signed to run locally ("-"), like Xcode does for simulators: without a signature the app has
  // no keychain, so it can't keep the session.
  const result = tryRun(
    '/bin/sh',
    [
      '-c',
      `xcodebuild -workspace ios/SplitPro.xcworkspace -scheme SplitPro -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/build CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= > "${logFile}" 2>&1`,
    ],
    { cwd: mobileDir, env: buildEnv('ios') },
  );
  const app = path.join(mobileDir, 'ios/build/Build/Products/Release-iphonesimulator/SplitPro.app');
  if (!result.ok || !existsSync(app)) {
    throw new Error(`The iOS build failed; see ${logFile}.`);
  }
  return app;
};

/** Builds the release app for `platform` from the current checkout. Returns { artifact, fingerprint }. */
export const buildApp = (mobileDir, platform, { abi = 'arm64-v8a', logFile }) => {
  const hash = prebuild(mobileDir, platform);
  const artifact =
    'android' === platform
      ? buildAndroid(mobileDir, { abi, logFile })
      : buildIos(mobileDir, { logFile });
  // The bundle must talk to the local server, or the test would sign in against production.
  const bundle =
    'android' === platform
      ? run('unzip', ['-p', artifact, 'assets/index.android.bundle'], { quiet: true })
      : readFileSync(path.join(artifact, 'main.jsbundle'), 'latin1');
  if (!bundle.includes(apiUrl(platform).replace('http://', ''))) {
    throw new Error(`The ${platform} bundle doesn't use ${apiUrl(platform)}; not testing it.`);
  }
  return { artifact, fingerprint: hash };
};
