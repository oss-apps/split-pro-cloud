# Releasing the SplitPro apps

How the iOS and Android apps get built, tested and shipped, and where things stand. Keep the status
section up to date when it changes.

Keys, account emails and other private details are not in this repo. They live on the maintainer's
machine in `~/.appstore/` (see `~/.appstore/README.md` there).

## Status (2026-11-28)

Both apps are live in the stores. The web app links to them: the landing hero has App Store and
Google Play buttons, the Balances page has a dismissible card, and the "Download App" drawer lists
both. The links live in `src/components/Site/constants.ts`.

**iOS**

- 1.0.0 (9) was approved on 2026-11-28 and released automatically:
  https://apps.apple.com/app/id6829118222
- TestFlight stays for testing future builds: https://testflight.apple.com/join/FURvpmbH (no cap).

**Android**

- 1.0.0 (4) went live on Google Play on 2026-11-28:
  https://play.google.com/store/apps/details?id=app.splitpro
- It adds Firebase push via the `GOOGLE_SERVICES_JSON` EAS file env. Push works.
- Production releases go to everyone at once; we don't use staged rollouts.
- The closed track stays for testing future builds. It uses the Google Group
  `splitpro-beta@googlegroups.com` (https://groups.google.com/g/splitpro-beta, open to anyone).
- To join:
  1. Join the group.
  2. Open https://play.google.com/apps/testing/app.splitpro and tap "Become a tester", with the
     same Google account.
  3. Install from Play.

## Next

1. Play trader status declaration, due Feb 2027. The owner needs to decide.
2. Polish for a later update:
   - retake the store screenshots with realistic demo data;
   - use native Android confirm dialogs;
   - fix the split selector wrapping at font scale 1.3.
3. Later: in-app purchases. This needs a Play merchant profile and Apple's Paid Apps agreement,
   with billing through something like RevenueCat.

## Accounts

- Expo: owner `koushikdotdev`, project `@koushikdotdev/splitpro`. The project ID is in
  `app.config.ts`.
- Bundle ID and package name: `app.splitpro`.
- App Store Connect app: "SplitPro: Split Expenses" (`ascAppId` in `eas.json`). TestFlight external
  group: "Friends".
- Google Play: the Free app `app.splitpro`, rated 18+, category Finance, with no ads and no
  advertising ID.
- Store reviewers sign in as `review@splitpro.app` with a fixed code. The server reads it from
  `REVIEW_LOGIN_EMAIL` / `REVIEW_LOGIN_CODE`, and no email is sent.

## Releasing an update

App changes merge to `main` whenever they're ready, but they only reach phones when you release.
The server and web app still deploy on every merge.

1. **Merge app PRs with the `mobile` label.** Fill in the PR's "What's new" section with one short
   line per change, written for app users, or leave it empty or "none".
2. **The draft fills itself.** After each merge, the _Mobile release draft_ workflow adds the
   lines of every app PR merged since the last app release that the draft doesn't list yet, in
   merge order, to a draft GitHub release named "SplitPro &lt;next&gt;" (tag `mobile-v<next>`, the
   last app release's patch + 1). An app PR is one labelled `mobile` or one that changes files
   under `mobile/` (not counting `mobile/scripts/release/` and the docs directly in `mobile/`);
   the run log says "touches mobile/ but had no label" for the latter. It keeps your edits, and a
   skipped run is caught up by the next one. The draft's tag is also kept in its HTML comment, so
   it survives GitHub showing a draft as `untagged-…`; if duplicate drafts appear, the next run
   folds them into the newest one and deletes the rest. Its "rebuild" option starts the draft
   over and discards edits.
3. **Edit the draft.** Its description is exactly what the App Store and Google Play show under
   "What's new", so keep it to plain sentences, at most 500 characters (Google Play's limit). The
   HTML comment at the end only tracks the included PRs and is removed. For a minor or major
   version, change the tag (e.g. `mobile-v1.1.0`) and the title.
4. **Test before you publish.** Publishing ships: there is no approval step after it. Check the
   changes on `main` first, e.g. with a `preview` build or a local run.
5. **Publish the release.** The _Mobile release_ workflow builds both apps on EAS with that version,
   puts them on TestFlight and Play internal testing with the notes, then submits iOS for App
   Review (released automatically once Apple approves) and releases Android to everyone on Google
   Play (live once Google's review finishes). There are no staged rollouts.
6. **Watch** App Review and Play Console. If an Android release turns out badly broken, halt it in
   Play Console (Test and release > Production), fix the problem and ship a new release.

If a job fails, its summary says what happened. Fix the cause and re-run the failed job, or run
_Mobile release_ by hand with the tag. Re-running a production job is safe: iOS resumes an unsent
review submission and stops if the version was already sent; Android leaves a release that is
already on production alone.

Only one app release runs at a time. Publishing another while one is still running fails at once
and links the run in the way; finish or cancel that run, then run
_Mobile release_ by hand with the new tag. The two jobs that write to Google Play (the internal
upload and the production release) run one at a time, because Play allows one open edit per app.

### If a run fails after the builds

Re-running _Build and test tracks_ builds again with new build numbers. To ship the builds that
already finished instead, do the remaining steps by hand from the repo root. Skip what the run
already did; its job summaries say what that was.

```sh
# The notes, exactly as the workflow sends them.
gh release view mobile-v<version> --json body --jq .body > /tmp/body.md
node mobile/scripts/release/prepare-notes.mjs /tmp/body.md /tmp/notes.txt

# The finished builds for that version. appBuildVersion is the iOS build number / Android
# versionCode; artifacts.buildUrl is the file. Run from mobile/.
npx eas-cli@latest build:list --build-profile production --status finished \
  --app-version <version> --limit 2 --json

# iOS, if the build isn't on TestFlight yet (EAS uses its stored ASC key, or EXPO_ASC_API_KEY_PATH,
# EXPO_ASC_KEY_ID and EXPO_ASC_ISSUER_ID). Run from mobile/.
npx eas-cli@latest submit -p ios --id <iOS EAS build id> --profile production --non-interactive

# Android. Needs PLAY_SERVICE_ACCOUNT_JSON (the key file's contents). Skip `internal` if that
# versionCode is already uploaded; Play rejects the same versionCode twice.
curl -fsSL "<Android buildUrl>" -o /tmp/app.aab
node mobile/scripts/release/play.mjs internal --aab /tmp/app.aab --version <version> \
  --notes-file /tmp/notes.txt
node mobile/scripts/release/play.mjs production --version <version> \
  --version-code <versionCode> --notes-file /tmp/notes.txt

# iOS App Review. Needs ASC_KEY_ID, ASC_ISSUER_ID and ASC_API_KEY_P8 (the .p8 file's contents).
node mobile/scripts/release/appstore.mjs submit --version <version> \
  --build-number <build number> --notes-file /tmp/notes.txt
```

Add `--dry-run` to any `play.mjs` / `appstore.mjs` command to see the requests first. All of them
are safe to repeat: `production` leaves a release that's already there alone, and `submit`
resumes or skips a submission.

The scripts the workflows use live in `mobile/scripts/release/` and run with plain Node (no
install). Add `--dry-run` to print the API requests without sending them. Their tests run with
`node --test mobile/scripts/release/release.test.mjs`.

### Setup for the workflows

- Label `mobile` on the repo.
- Environment `app-stores`, used by the production jobs. It has no required reviewers; it only
  restricts those jobs to the `main` branch and `mobile-v*` tags.
- **Repository** secrets (not environment secrets: the build and test-track jobs don't use the
  `app-stores` environment, so they couldn't see its secrets):
  - `EXPO_TOKEN`: an Expo access token for `koushikdotdev`;
  - `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_API_KEY_P8` (the `.p8` file's contents): an App Store
    Connect API key with the App Manager role;
  - `PLAY_SERVICE_ACCOUNT_JSON`: the Play service account's JSON key.
- Optional variable `TESTFLIGHT_GROUP_ID`: also adds each build to that external TestFlight group
  and submits it for beta review.
- `GOOGLE_SERVICES_JSON` stays in EAS; the `production` profile uses the `production` EAS
  environment.

The app version comes from the tag: the workflow sets `APP_VERSION`, which `app.config.ts` reads
(falling back to `1.0.0` for local builds). EAS still increments build numbers remotely.

## Building and shipping by hand

Run from `mobile/`, with the EAS env vars loaded (`set -a; . ~/.appstore/splitpro.env; set +a`).
For a version other than 1.0.0, add `APP_VERSION` to the `production` profile's `env` in `eas.json`
for that build; a shell variable doesn't reach the EAS builder.

**iOS**

```sh
npx eas-cli@latest build -p ios --profile production --non-interactive
npx eas-cli@latest submit -p ios --id <buildId> --profile production --non-interactive
~/.appstore/scripts/asc/testflight-friends.sh <buildNumber> "<what to test>"
```

- EAS's `--auto-submit` has failed before, so submit by hand.
- `testflight-friends.sh` waits for Apple to process the build. Then it sets the "What to test"
  note, adds the build to the Friends group and submits it for beta review.

**Android**

```sh
npx eas-cli@latest build -p android --profile production --non-interactive
node ~/.appstore/scripts/asc/play-release.mjs <file.aab> "<release notes>"
```

- `play-release.mjs` uploads the bundle once and releases it to internal and closed testing.
- `node ~/.appstore/scripts/asc/play-prod-release.mjs 1` releases to production for everyone
  (`completed`); we don't use staged rollouts. It hardcodes versionCode 4 and the release name and
  notes, so edit those for the next release.
- Production countries are set in Play Console (Test and release > Production > Countries /
  regions). The API refuses a release with no countries.
- versionCode is incremented remotely by EAS.

### Android Firebase push setup

- EAS must have an FCM V1 service account credential assigned to `app.splitpro`.
- `GOOGLE_SERVICES_JSON` is an EAS **file** environment variable with **secret** visibility in
  both `production` and `preview`. `app.config.ts` reads its path; keep the file out of git.
- Local builds may omit the variable, but Android push requires it. To test push locally, set it
  to the path of the maintainer's `google-services.json`.
- The notification plugin uses `assets/notification-icon.png`, a white-on-transparent logo mark.
- Android emulators need Google Play services to receive remote notifications.
- For an **internal-only** release, do not run `play-release.mjs` or `ship-builds.sh`: they also
  publish to closed testing. Use `play-upload.mjs <file.aab> internal "<notes>"` for an internal
  draft, then complete only that track through Play Console or the publishing API.

**Both at once**

```sh
npx eas-cli@latest build --platform all --profile production --non-interactive --no-wait
~/.appstore/scripts/asc/ship-builds.sh <iosBuildId> <androidBuildId>
```

`ship-builds.sh` waits for both builds, then submits iOS and releases Android.

## Play API limits

The Play publishing API can upload and release builds, but some things only work in Play Console in
a browser:

- store listing edits return 403;
- the closed test's testers return 403 ("upgraded to closed testing");
- the opted-in tester count isn't exposed.

`~/.appstore/scripts/play-driver/` drives the maintainer's Chrome over CDP for these.

- Chrome needs "Allow remote debugging" turned on at `chrome://inspect/#remote-debugging`.
- Chrome asks to Allow every new connection, so someone has to click it within about 2 minutes.
- Changes to tester settings go to Google for review, which usually takes a few hours.

## Server side

- The mobile auth endpoints live in `src/server/mobileAuth.ts` and `src/pages/api/mobile/auth/*`.
  Account deletion lives in `src/server/api/services/accountDeletion.ts`.
- Production runs on Railway and deploys from `main`, which takes about 7 minutes.
- `/api/mobile/auth/start` intentionally has no cross-site check. Android Custom Tabs arrive as a
  cross-site navigation with no Referer, so a check blocked every Android Google sign-in. The
  trade-off: another site can sign someone out of the web app.
