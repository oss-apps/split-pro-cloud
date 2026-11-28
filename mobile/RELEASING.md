# Releasing the SplitPro apps

How the iOS and Android apps get built, tested and shipped, and where things stand. Keep the status
section up to date when it changes.

Keys, account emails and other private details are not in this repo. They live on the maintainer's
machine in `~/.appstore/` (see `~/.appstore/README.md` there).

## Status (2026-11-28)

Both apps are submitted for store release and still in public beta. The web app links to both
betas: the landing hero has "iOS (beta)" and "Android (beta)" buttons, the Balances page has a
dismissible card, and the "Download App" drawer lists both. The links live in
`src/components/Site/constants.ts`.

**iOS**

- 1.0.0 (9) was submitted to App Store review on 2026-11-16 and is still "Waiting for Review".
  Release is set to automatic after approval.
- Build 9 is in the public TestFlight beta: https://testflight.apple.com/join/FURvpmbH (no cap).
  64 testers, 0 crashes.

**Android**

- versionCode 4 (1.0.0) adds Firebase push via the `GOOGLE_SERVICES_JSON` EAS file env. It is on
  internal and closed testing. Push works: 11 devices registered, no Expo errors.
- The 14-day / 12-tester closed test is done. Production access was granted on 2026-11-28
  (applied 2026-11-25).
- 1.0.0 (4) was submitted on 2026-11-28 as a full production rollout to 178 countries and is in
  Google's review. The first release on a Play track can't be staged; later updates can.
- The closed test uses the Google Group `splitpro-beta@googlegroups.com`
  (https://groups.google.com/g/splitpro-beta, open to anyone).
- To join:
  1. Join the group.
  2. Open https://play.google.com/apps/testing/app.splitpro and tap "Become a tester", with the
     same Google account.
  3. Install from Play.

## Next

1. When iOS is approved, swap the website's iOS beta links for the App Store link.
2. When the Play review passes, swap the web app's "Android (beta)" links for the Play listing.
3. Play trader status declaration, due Feb 2027. The owner needs to decide.
4. Polish for a later update:
   - retake the store screenshots with realistic demo data;
   - use native Android confirm dialogs;
   - fix the split selector wrapping at font scale 1.3.
5. Later: in-app purchases. This needs a Play merchant profile and Apple's Paid Apps agreement,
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

## Building and shipping

Run from `mobile/`, with the EAS env vars loaded (`set -a; . ~/.appstore/splitpro.env; set +a`).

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
- `node ~/.appstore/scripts/asc/play-prod-release.mjs <fraction>` releases to production. A
  fraction below 1 is a staged (`inProgress`) rollout; 1 is a full (`completed`) one. It hardcodes
  versionCode 4 and the release name and notes, so edit those for the next release.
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
