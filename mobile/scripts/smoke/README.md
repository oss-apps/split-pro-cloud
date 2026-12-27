# Smoke test

Every main flow of the app, tapped through with [Maestro](https://maestro.dev) on an Android
emulator and an iOS simulator, in release builds of the current commit, against a seeded local
server. Nothing is published without a pass on both platforms for the exact commit (see
`../release/smoke-gate.mjs` and RELEASING.md, "Smoke test").

```sh
node mobile/scripts/smoke/smoke.mjs            # both platforms; --platform android|ios for one
```

## What it covers

| Flow                  | What it does                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| `01-sign-in`          | Fresh install: launch, force-stop, launch again, sign in (store reviewers' fixed code, no email)              |
| `02-tabs`             | Balances, Groups, Activity and Account                                                                        |
| `03-groups`           | Create a group, add a member, share its invite link (system share sheet), open a group                        |
| `04-split-types`      | An expense split each way: equally, exact amounts, percentages, shares, adjustments (through the split sheet) |
| `05-multiple-payers`  | An expense paid by two people                                                                                 |
| `06-edit-delete`      | Edit an expense, add one and delete it                                                                        |
| `07-friend-settle-up` | A friend's page from Balances, settle up                                                                      |
| `08-activity-search`  | Activity, and searching it                                                                                    |
| `09-stats`            | Stats: week, month, year, tap a day's bar                                                                     |
| `10-account-settings` | Default currency (sheet), language (German and back)                                                          |
| `11-invite-link`      | Open an invite link to another group: the app joins it and opens it                                           |
| `12-lifecycle`        | Background and foreground, force-stop and relaunch signed in                                                  |
| `13-quick-action`     | The home screen quick action (long-press the icon) opens a new expense                                        |

After the flows pass, `expectations.mjs` checks what the server stored: each expense's amount,
split type, payers and shares, the deleted one, the settlement, group members and the currency.

## How it runs

1. **Release builds, locally.** `expo prebuild` into the gitignored `mobile/android` and
   `mobile/ios`, then Gradle `assembleRelease` / Xcode Release for the simulator, which bundle the
   current JS like a store build (Hermes, minified, R8). Never EAS. The only changes are to the
   generated native files: expo-updates doesn't check for updates (so the build runs its own JS,
   not production's update), and Android allows plain HTTP to the local server. App code, app
   config and the runtime fingerprint are untouched. The native project is regenerated only when
   the fingerprint changes; later runs rebuild the JS in about a minute.
2. **A local server.** Postgres in Docker (or `SMOKE_DATABASE_URL`), migrated and seeded
   (`seed.mjs`: you, two friends, a group, a friend's group to join), and `next dev` on port 18317
   with `REVIEW_LOGIN_EMAIL`/`CODE` and multiple payers on. Each platform starts from the same seed.
3. **Dedicated devices.** The `SplitPro_Smoke` emulator (Pixel 9) and `SplitPro Smoke` simulator
   (iPhone 17 Pro), created on first use, so your everyday devices' app data is never touched.
4. **The flows** in `flows/`, in the order of `flows/config.yaml`; a failure stops the run. Logs,
   Maestro's screenshots of the failing step and a JUnit report land in
   `$TMPDIR/splitpro-smoke/<commit>-<time>/`.
   `--skip-build` reuses the last build, but on a clean checkout only if it's from this commit:
   each build leaves the commit and the app's hash in `<app>.smoke-commit` next to it.
   On CI the flows run in two parts on two emulators at once (`--part`, `PARTS` in `config.mjs`),
   each with its own server. Only when both pass does the workflow post the result; a part alone
   never records one. A new flow goes in at least one part (`release.test.mjs` checks).
5. **The record.** A pass on a clean checkout writes
   `$(git rev-parse --git-common-dir)/splitpro-smoke/<commit>.json` and posts the
   `mobile-smoke/<platform>` commit status to GitHub (`--no-report` to skip).

## Needs

macOS with Xcode (iOS), the Android SDK with an emulator system image, Java 17
(`brew install openjdk@17`), Docker, `pnpm install` in the repo root and in `mobile/`, and Maestro:

```sh
curl -fsSL https://get.maestro.mobile.dev | MAESTRO_VERSION=2.14.0 bash
```

## Writing flows

- Select by what's on screen (text and accessibility labels). On Android, check with
  `maestro hierarchy`.
- On iOS, the rows of the Groups, Balances and group expense lists are accessible elements without
  a label (iOS doesn't build one from the row's text the way Android does), so Maestro can't find
  them by text. The flows tap those rows by position on the fixed simulator model and then check
  the screen that opened; the server check makes up for what can't be read there.
- iOS quick actions open from Spotlight (`common/ios-icon-press.yaml`): the home screen icon moves
  whenever Maestro reinstalls its runner app, and Maestro's long press (3s) starts editing the
  home screen, so it presses the Top Hit icon for 1.2s instead.
- Keep flows independent of each other's screens: each starts with `common/launch.yaml` (cold
  launch to Balances), and later flows only rely on data earlier ones created.
