// Decides whether an app release can go out as an over-the-air update (Expo Update) or needs new
// store builds. No dependencies.
//
// The app uses the `fingerprint` runtime version policy, so a build's runtime version is the hash
// of its native code and config. An update only reaches builds with the same runtime version, so
// the release goes out as an update only when, on both platforms, the latest production store
// build has the runtime version the release's code would have.
//
// Usage (in the workflow):
//   node ota.mjs decide --builds builds.json --ios <hash> --android <hash> [--force-store-build]
//   node ota.mjs message --version 1.0.3 --notes-file notes.txt
//   node ota.mjs env --eas-json eas.json
// `decide` prints `mode=update|build` and `reason=...` lines for $GITHUB_OUTPUT.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PLATFORMS = ['IOS', 'ANDROID'];
export const CHANNEL = 'production';

const NAMES = { IOS: 'iOS', ANDROID: 'Android' };

/**
 * The newest finished production store build per platform, from `eas build:list --json`.
 * Returns `{ IOS?: build, ANDROID?: build }`.
 */
export const latestStoreBuilds = (builds) => {
  const latest = {};
  (Array.isArray(builds) ? builds : [])
    .filter(
      (b) =>
        b &&
        'FINISHED' === b.status &&
        'STORE' === b.distribution &&
        'production' === b.buildProfile &&
        PLATFORMS.includes(b.platform),
    )
    .forEach((b) => {
      const current = latest[b.platform];
      if (!current || Date.parse(b.createdAt) > Date.parse(current.createdAt)) {
        latest[b.platform] = b;
      }
    });
  return latest;
};

/** A build's runtime version and update channel, as `eas build:list --json` reports them. */
export const buildRuntime = (build) => build?.runtime?.version ?? build?.runtimeVersion ?? null;
export const buildChannel = (build) => build?.updateChannel?.name ?? build?.channel ?? null;

/**
 * Whether the release can ship as an update. `local` maps platform to the fingerprint (runtime
 * version) of the release's code; `builds` is the output of latestStoreBuilds. Any doubt means a
 * store build: that's always safe, while an update for the wrong native code could break the app.
 */
export const decideRelease = ({ force = false, local = {}, builds = {} }) => {
  if (force) {
    return { mode: 'build', reasons: ['A store build was requested (force_store_build).'] };
  }
  const reasons = PLATFORMS.flatMap((platform) => {
    const name = NAMES[platform];
    const build = builds[platform];
    const fingerprint = local[platform];
    if (!fingerprint) {
      return [`${name}: couldn't compute the fingerprint of this release.`];
    }
    if (!build) {
      return [`${name}: there is no finished production store build to update.`];
    }
    const label = `${build.appVersion ?? '?'} (${build.appBuildVersion ?? '?'})`;
    const runtime = buildRuntime(build);
    if (!runtime) {
      return [`${name}: the store build ${label} predates over-the-air updates.`];
    }
    if (CHANNEL !== buildChannel(build)) {
      return [`${name}: the store build ${label} isn't on the "${CHANNEL}" update channel.`];
    }
    if (fingerprint !== runtime) {
      return [
        `${name}: the native code changed since the store build ${label} (fingerprint ${short(runtime)} -> ${short(fingerprint)}).`,
      ];
    }
    return [];
  });
  if (reasons.length > 0) {
    return { mode: 'build', reasons };
  }
  return {
    mode: 'update',
    reasons: PLATFORMS.map(
      (platform) =>
        `${NAMES[platform]}: same native code as the store build ${builds[platform].appVersion} (${builds[platform].appBuildVersion}), fingerprint ${short(local[platform])}.`,
    ),
  };
};

/**
 * decideRelease for the workflow, reading `eas build:list --json` output from a file. A forced
 * store build doesn't look at anything. A missing, unreadable or malformed list (e.g. when
 * `eas build:list` failed) means a store build, never an error that would skip both paths.
 */
export const decideFromBuildsFile = ({
  force = false,
  buildsPath,
  local,
  readFile = readFileSync,
}) => {
  if (force) {
    return decideRelease({ force: true });
  }
  let builds;
  try {
    builds = JSON.parse(readFile(buildsPath, 'utf8'));
  } catch {
    builds = null;
  }
  if (!Array.isArray(builds)) {
    return {
      mode: 'build',
      reasons: [
        "Couldn't read the list of EAS store builds, so this release takes the store path.",
      ],
    };
  }
  return decideRelease({ local, builds: latestStoreBuilds(builds) });
};

const short = (hash) => String(hash ?? '').slice(0, 10);

/** The update message: "<version>: <first line of the notes>", one line, at most ~200 chars. */
export const updateMessage = (version, notes) => {
  const first =
    String(notes ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) =>
        line
          .trim()
          .replace(/^([-*+•]|\d+[.)])\s+/, '')
          .trim(),
      )
      .find((line) => '' !== line) ?? '';
  const message = first ? `${version}: ${first}` : version;
  return [...message].length > 200 ? `${[...message].slice(0, 199).join('')}…` : message;
};

/**
 * The env the production build profile gives the app (its own and inherited `env`), so the update
 * bundles the same EXPO_PUBLIC_* values as a store build. `eas update` doesn't read build profiles.
 */
export const profileEnv = (easJson, profileName = 'production') => {
  const profiles = easJson?.build ?? {};
  const resolve = (name, seen = new Set()) => {
    const profile = profiles[name];
    if (!profile || seen.has(name)) {
      return {};
    }
    seen.add(name);
    return { ...(profile.extends ? resolve(profile.extends, seen) : {}), ...profile.env };
  };
  return resolve(profileName);
};

const arg = (args, name) => {
  const index = args.indexOf(`--${name}`);
  return -1 === index ? undefined : args[index + 1];
};

const output = (lines) => {
  const text = `${lines.join('\n')}\n`;
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, text);
  }
  process.stdout.write(text);
};

const main = (argv) => {
  const [command, ...args] = argv;
  if ('decide' === command) {
    const decision = decideFromBuildsFile({
      force: args.includes('--force-store-build'),
      buildsPath: arg(args, 'builds'),
      local: { IOS: arg(args, 'ios'), ANDROID: arg(args, 'android') },
    });
    output([`mode=${decision.mode}`, `reason=${decision.reasons.join(' ')}`]);
    return;
  }
  if ('message' === command) {
    output([
      `message=${updateMessage(arg(args, 'version'), readFileSync(arg(args, 'notes-file'), 'utf8'))}`,
    ]);
    return;
  }
  if ('env' === command) {
    const env = profileEnv(JSON.parse(readFileSync(arg(args, 'eas-json'), 'utf8')));
    if (process.env.GITHUB_ENV) {
      appendFileSync(
        process.env.GITHUB_ENV,
        Object.entries(env)
          .map(([key, value]) => `${key}=${value}\n`)
          .join(''),
      );
    }
    console.info(`Build profile env: ${Object.keys(env).join(', ') || '(none)'}`);
    return;
  }
  throw new Error(`Unknown command "${command}". Use decide, message or env.`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
