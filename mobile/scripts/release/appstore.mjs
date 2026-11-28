// App Store Connect steps for SplitPro (iOS).
//
//   node appstore.mjs testflight --version 1.0.1 --build-number 12 --notes-file notes.txt [--group-id <id>]
//     Waits for the build to finish processing and sets TestFlight's "What to Test". With
//     --group-id it also adds the build to that external group and submits it for beta review.
//   node appstore.mjs submit --version 1.0.1 --build-number 12 --notes-file notes.txt
//     Creates (or reuses) the App Store version, sets "What's New", attaches the build and
//     submits it for review, released automatically after approval.
//
// Add --dry-run to print the requests without calling Apple. Needs ASC_KEY_ID, ASC_ISSUER_ID and
// ASC_API_KEY_P8.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { ascClient, sleep } from './api.mjs';
import { validateNotes } from './notes.mjs';

/** "SplitPro: Split Expenses" in App Store Connect (also `ascAppId` in eas.json). */
export const APP_ID = '6829118222';
const LOCALE = 'en-US';

/** Version states in which the version and its metadata can still be edited. */
const EDITABLE_STATES = [
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
];

const stateOf = (version) =>
  version.attributes.appVersionState ?? version.attributes.appStoreState ?? 'UNKNOWN';

/**
 * What to do with the App Store version: reuse the one with this number, rename the editable one
 * Apple allows at a time, create a new one, or stop because this version is already past review.
 */
export const planVersion = (versions, versionString) => {
  const match = versions.find((v) => versionString === v.attributes.versionString);
  if (match) {
    return EDITABLE_STATES.includes(stateOf(match))
      ? { action: 'reuse', id: match.id }
      : { action: 'done', id: match.id, state: stateOf(match) };
  }
  const editable = versions.find((v) => EDITABLE_STATES.includes(stateOf(v)));
  return editable
    ? { action: 'rename', id: editable.id, from: editable.attributes.versionString }
    : { action: 'create' };
};

export const createVersionBody = (versionString) => ({
  data: {
    type: 'appStoreVersions',
    attributes: { platform: 'IOS', versionString, releaseType: 'AFTER_APPROVAL' },
    relationships: { app: { data: { type: 'apps', id: APP_ID } } },
  },
});

export const updateVersionBody = (id, versionString) => ({
  data: {
    type: 'appStoreVersions',
    id,
    attributes: { versionString, releaseType: 'AFTER_APPROVAL' },
  },
});

const buildsPath = (version, buildNumber) =>
  `/v1/builds?filter[app]=${APP_ID}&filter[version]=${encodeURIComponent(buildNumber)}` +
  `&filter[preReleaseVersion.version]=${encodeURIComponent(version)}&limit=1`;

/** Waits until Apple has processed the build, then returns it. */
const waitForBuild = async (asc, { version, buildNumber, timeoutMinutes, dryRun }) => {
  const deadline = Date.now() + timeoutMinutes * 60_000;
  for (;;) {
    const build = (await asc.get(buildsPath(version, buildNumber))).data?.[0];
    const state = build?.attributes.processingState;
    if ('VALID' === state) {
      return build;
    }
    if (['FAILED', 'INVALID'].includes(state)) {
      throw new Error(`Apple marked build ${version} (${buildNumber}) as ${state}. Check App Store Connect.`);
    }
    if (Date.now() > deadline) {
      throw new Error(
        `Build ${version} (${buildNumber}) wasn't ready after ${timeoutMinutes} minutes ` +
          `(state: ${state ?? 'not uploaded yet'}). Re-run this job once it shows in TestFlight.`,
      );
    }
    console.info(`Waiting for Apple to process ${version} (${buildNumber}): ${state ?? 'not visible yet'}`);
    await sleep(dryRun ? 0 : 30_000);
  }
};

const tolerate = (statuses) => (error) => {
  if (!statuses.includes(error.status)) {
    throw error;
  }
  console.info(`Already done (${error.status}).`);
};

const testflight = async (asc, args) => {
  const notes = validateNotes(readFileSync(args['notes-file'], 'utf8').trim());
  const build = await waitForBuild(asc, args);
  const localizations = (await asc.get(`/v1/builds/${build.id}/betaBuildLocalizations`)).data ?? [];
  const existing = localizations.find((l) => LOCALE === l.attributes.locale);
  if (existing) {
    await asc.patch(`/v1/betaBuildLocalizations/${existing.id}`, {
      data: { type: 'betaBuildLocalizations', id: existing.id, attributes: { whatsNew: notes } },
    });
  } else {
    await asc.post('/v1/betaBuildLocalizations', {
      data: {
        type: 'betaBuildLocalizations',
        attributes: { locale: LOCALE, whatsNew: notes },
        relationships: { build: { data: { type: 'builds', id: build.id } } },
      },
    });
  }
  console.info(`Set TestFlight "What to Test" for ${args.version} (${args.buildNumber}).`);
  if (!args.groupId) {
    return;
  }
  await asc.post(`/v1/betaGroups/${args.groupId}/relationships/builds`, {
    data: [{ type: 'builds', id: build.id }],
  });
  await asc
    .post('/v1/betaAppReviewSubmissions', {
      data: {
        type: 'betaAppReviewSubmissions',
        relationships: { build: { data: { type: 'builds', id: build.id } } },
      },
    })
    .catch(tolerate([409]));
  console.info('Added the build to the external TestFlight group and submitted it for beta review.');
};

const submit = async (asc, args) => {
  const notes = validateNotes(readFileSync(args['notes-file'], 'utf8').trim());
  const versions =
    (await asc.get(`/v1/apps/${APP_ID}/appStoreVersions?filter[platform]=IOS&limit=50`)).data ?? [];
  const plan = planVersion(versions, args.version);
  if ('done' === plan.action) {
    console.info(`App Store version ${args.version} is already ${plan.state}; nothing to submit.`);
    return;
  }
  let versionId = plan.id;
  if ('create' === plan.action) {
    versionId = (await asc.post('/v1/appStoreVersions', createVersionBody(args.version))).data.id;
    console.info(`Created App Store version ${args.version}.`);
  } else {
    await asc.patch(`/v1/appStoreVersions/${versionId}`, updateVersionBody(versionId, args.version));
    console.info(
      'rename' === plan.action
        ? `Renamed the editable App Store version ${plan.from} to ${args.version}.`
        : `Reusing App Store version ${args.version}.`,
    );
  }

  const localizations =
    (await asc.get(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`)).data ?? [];
  const localization = localizations.find((l) => LOCALE === l.attributes.locale);
  if (localization) {
    await asc.patch(`/v1/appStoreVersionLocalizations/${localization.id}`, {
      data: { type: 'appStoreVersionLocalizations', id: localization.id, attributes: { whatsNew: notes } },
    });
  } else {
    await asc.post('/v1/appStoreVersionLocalizations', {
      data: {
        type: 'appStoreVersionLocalizations',
        attributes: { locale: LOCALE, whatsNew: notes },
        relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: versionId } } },
      },
    });
  }
  console.info(`Set "What's New" (${LOCALE}).`);

  const build = await waitForBuild(asc, args);
  await asc.patch(`/v1/appStoreVersions/${versionId}/relationships/build`, {
    data: { type: 'builds', id: build.id },
  });
  console.info(`Attached build ${args.buildNumber}.`);

  const open =
    (
      await asc.get(
        `/v1/reviewSubmissions?filter[app]=${APP_ID}&filter[platform]=IOS&filter[state]=READY_FOR_REVIEW`,
      )
    ).data ?? [];
  const submissionId =
    open[0]?.id ??
    (
      await asc.post('/v1/reviewSubmissions', {
        data: {
          type: 'reviewSubmissions',
          attributes: { platform: 'IOS' },
          relationships: { app: { data: { type: 'apps', id: APP_ID } } },
        },
      })
    ).data.id;
  await asc
    .post('/v1/reviewSubmissionItems', {
      data: {
        type: 'reviewSubmissionItems',
        relationships: {
          reviewSubmission: { data: { type: 'reviewSubmissions', id: submissionId } },
          appStoreVersion: { data: { type: 'appStoreVersions', id: versionId } },
        },
      },
    })
    .catch(tolerate([409]));
  await asc.patch(`/v1/reviewSubmissions/${submissionId}`, {
    data: { type: 'reviewSubmissions', id: submissionId, attributes: { submitted: true } },
  });
  console.info(`Submitted ${args.version} (${args.buildNumber}) for App Review; it releases after approval.`);
};

const dryRunResponse = (method, url) => {
  if ('GET' === method && url.includes('/v1/builds?')) {
    return { data: [{ id: 'dry-run-build', attributes: { processingState: 'VALID' } }] };
  }
  if ('POST' === method) {
    return { data: { id: `dry-run-${url.split('/').at(-1)}` } };
  }
  return { data: [] };
};

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      version: { type: 'string' },
      'build-number': { type: 'string' },
      'notes-file': { type: 'string' },
      'group-id': { type: 'string' },
      'timeout-minutes': { type: 'string' },
      'dry-run': { type: 'boolean' },
    },
  });
  const commands = { testflight, submit };
  const command = commands[positionals[0]];
  if (!command || !values.version || !values['build-number'] || !values['notes-file']) {
    throw new Error(
      'Usage: node appstore.mjs <testflight|submit> --version X --build-number N --notes-file F',
    );
  }
  const dryRun = Boolean(values['dry-run']);
  await command(ascClient({ dryRun, dryRunResponse }), {
    ...values,
    buildNumber: values['build-number'],
    groupId: values['group-id'],
    timeoutMinutes: Number(values['timeout-minutes'] ?? 60),
    dryRun,
  });
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
