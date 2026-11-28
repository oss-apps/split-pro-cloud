// Google Play releases for app.splitpro.
//
//   node play.mjs internal   --aab app.aab --version 1.0.1 --notes-file notes.txt
//   node play.mjs production --version-code 12 --version 1.0.1 --notes-file notes.txt --fraction 0.2
//   node play.mjs rollout    --fraction 0.5        (1 = everyone)
//
// Add --dry-run to print the requests without calling Google. Needs PLAY_SERVICE_ACCOUNT_JSON.
import { Buffer } from 'node:buffer';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { playClient } from './api.mjs';
import { validateNotes } from './notes.mjs';

export const PACKAGE_NAME = 'app.splitpro';

const releaseNotes = (notes) => [{ language: 'en-US', text: notes }];

export const parseFraction = (value) => {
  const fraction = Number(value);
  if (!(fraction > 0 && fraction <= 1)) {
    throw new Error(`Rollout fraction must be above 0 and at most 1, got "${value}".`);
  }
  return fraction;
};

export const internalTrack = ({ version, versionCode, notes }) => ({
  track: 'internal',
  releases: [
    {
      name: `${version} (${versionCode})`,
      versionCodes: [String(versionCode)],
      status: 'completed',
      releaseNotes: releaseNotes(notes),
    },
  ],
});

const rolloutStatus = (fraction) =>
  fraction >= 1 ? { status: 'completed' } : { status: 'inProgress', userFraction: fraction };

export const productionTrack = ({ version, versionCode, notes, fraction }) => ({
  track: 'production',
  releases: [
    {
      name: `${version} (${versionCode})`,
      versionCodes: [String(versionCode)],
      ...rolloutStatus(fraction),
      releaseNotes: releaseNotes(notes),
    },
  ],
});

/** The production track with its staged release moved to `fraction`, and that release. */
export const rolloutTrack = (track, fraction) => {
  const releases = track.releases ?? [];
  const staged = releases.find((release) => ['inProgress', 'halted'].includes(release.status));
  if (!staged) {
    throw new Error('There is no staged production release to change. Nothing was changed.');
  }
  const { userFraction: _old, ...rest } = staged;
  const updated = { ...rest, ...rolloutStatus(fraction) };
  return {
    release: updated,
    track: {
      track: 'production',
      // A completed rollout replaces the release it was staged over.
      releases:
        fraction >= 1 ? [updated] : releases.map((release) => (release === staged ? updated : release)),
    },
  };
};

const NO_CHANGES = Symbol('no changes');

/**
 * Runs `work(editId)` inside a Play edit and commits it. Deletes the edit instead when `work` fails
 * or returns NO_CHANGES.
 */
const withEdit = async (play, work) => {
  const { id } = await play.post('/edits');
  try {
    const result = await work(id);
    if (NO_CHANGES === result) {
      await play.delete(`/edits/${id}`);
      return result;
    }
    await play.post(`/edits/${id}:validate`);
    await play.post(`/edits/${id}:commit`);
    return result;
  } catch (error) {
    await play.delete(`/edits/${id}`).catch(() => {});
    throw error;
  }
};

const readNotes = (file) => validateNotes(readFileSync(file, 'utf8').trim());

const setOutput = (name, value) => {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  }
};

const dryRunResponse = (method, url) => {
  if (url.endsWith('/edits')) {
    return { id: 'dry-run-edit' };
  }
  if (url.includes('/bundles')) {
    return { versionCode: 999 };
  }
  if (url.endsWith('/tracks/production')) {
    return {
      track: 'production',
      releases: [
        { name: '1.0.0 (4)', versionCodes: ['4'], status: 'completed' },
        { name: '1.0.1 (9)', versionCodes: ['9'], status: 'inProgress', userFraction: 0.2 },
      ],
    };
  }
  return {};
};

const commands = {
  internal: async (play, args) => {
    const notes = readNotes(args['notes-file']);
    const bundle = args['dry-run'] ? Buffer.alloc(0) : readFileSync(args.aab);
    const versionCode = await withEdit(play, async (edit) => {
      const uploaded = await play.upload(
        `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE_NAME}/edits/${edit}/bundles?uploadType=media`,
        bundle,
      );
      await play.put(
        `/edits/${edit}/tracks/internal`,
        internalTrack({ version: args.version, versionCode: uploaded.versionCode, notes }),
      );
      return uploaded.versionCode;
    });
    setOutput('version-code', versionCode);
    console.info(`Released ${args.version} (${versionCode}) to Play internal testing.`);
  },
  production: async (play, args) => {
    const notes = readNotes(args['notes-file']);
    const fraction = parseFraction(args.fraction ?? '0.2');
    const versionCode = String(args['version-code']);
    const result = await withEdit(play, async (edit) => {
      const current = await play.get(`/edits/${edit}/tracks/production`);
      // A re-run must not reset a rollout the owner already raised.
      if ((current.releases ?? []).some((r) => (r.versionCodes ?? []).includes(versionCode))) {
        return NO_CHANGES;
      }
      return play.put(
        `/edits/${edit}/tracks/production`,
        productionTrack({ version: args.version, versionCode, notes, fraction }),
      );
    });
    console.info(
      NO_CHANGES === result
        ? `${args.version} (${versionCode}) is already on production; nothing changed.`
        : `Released ${args.version} (${versionCode}) to production at ${fraction * 100}%.`,
    );
  },
  rollout: async (play, args) => {
    const fraction = parseFraction(args.fraction);
    const release = await withEdit(play, async (edit) => {
      const { track, release: updated } = rolloutTrack(
        await play.get(`/edits/${edit}/tracks/production`),
        fraction,
      );
      await play.put(`/edits/${edit}/tracks/production`, track);
      return updated;
    });
    console.info(`Production release ${release.name} is now at ${fraction * 100}%.`);
  },
};

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      aab: { type: 'string' },
      version: { type: 'string' },
      'version-code': { type: 'string' },
      'notes-file': { type: 'string' },
      fraction: { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const command = commands[positionals[0]];
  if (!command) {
    throw new Error(`Usage: node play.mjs <${Object.keys(commands).join('|')}> [options]`);
  }
  const play = playClient({ packageName: PACKAGE_NAME, dryRun: values['dry-run'], dryRunResponse });
  await command(play, values);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
