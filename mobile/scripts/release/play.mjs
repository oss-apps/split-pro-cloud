// Google Play releases for app.splitpro.
//
//   node play.mjs internal   --aab app.aab --version 1.0.1 --notes-file notes.txt
//   node play.mjs production --version-code 12 --version 1.0.1 --notes-file notes.txt
//     Releases to everyone (status completed); there are no staged rollouts.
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

/** A production release to everyone: status completed, no userFraction. */
export const productionTrack = ({ version, versionCode, notes }) => ({
  track: 'production',
  releases: [
    {
      name: `${version} (${versionCode})`,
      versionCodes: [String(versionCode)],
      status: 'completed',
      releaseNotes: releaseNotes(notes),
    },
  ],
});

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
        { name: '1.0.1 (9)', versionCodes: ['9'], status: 'completed' },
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
    const versionCode = String(args['version-code']);
    const result = await withEdit(play, async (edit) => {
      const current = await play.get(`/edits/${edit}/tracks/production`);
      // A re-run must not overwrite a release that is already there (e.g. halted in Play Console).
      if ((current.releases ?? []).some((r) => (r.versionCodes ?? []).includes(versionCode))) {
        return NO_CHANGES;
      }
      return play.put(
        `/edits/${edit}/tracks/production`,
        productionTrack({ version: args.version, versionCode, notes }),
      );
    });
    console.info(
      NO_CHANGES === result
        ? `${args.version} (${versionCode}) is already on production; nothing changed.`
        : `Released ${args.version} (${versionCode}) to everyone on Google Play production.`,
    );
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
