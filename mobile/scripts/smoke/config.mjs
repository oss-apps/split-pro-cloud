// Fixed values the smoke test's server, seed, app build and Maestro flows share.
import { readFileSync } from 'node:fs';

export const SMOKE = {
  /** The local web app the app under test talks to. Baked into the test build's bundle. */
  port: 18317,
  /** Postgres for that server, in a throwaway Docker container (locally; CI uses a service). */
  dbPort: 54317,
  dbContainer: 'splitpro-smoke-db',
  /** Signs in with the store reviewers' fixed-code login (REVIEW_LOGIN_*): no email is sent. */
  email: 'smoke@splitpro.test',
  code: 'SMK7Q2',
  userName: 'Smoke Tester',
  friendName: 'Riley Friend',
  friendEmail: 'riley@splitpro.test',
  otherName: 'Sam Rivera',
  otherEmail: 'sam@splitpro.test',
  groupName: 'Smoke Trip',
  groupPublicId: 'smoke-trip',
  inviteGroupName: 'Beach House',
  inviteGroupPublicId: 'beach-house',
};

export const SMOKE_URL = `http://localhost:${SMOKE.port}`;
export const PLATFORMS = ['android', 'ios'];

/** Every flow, in the order flows/config.yaml runs them. */
export const FLOWS = [
  ...readFileSync(new URL('./flows/config.yaml', import.meta.url), 'utf8').matchAll(
    /^ +- (\d\d-\S+)$/gm,
  ),
].map(([, flow]) => flow);

/**
 * CI runs the flows on two emulators at once (`--part 1`, `--part 2`), each from its own seeded
 * server; every flow is in at least one part. Each part signs in first. Flow 07 is in both, so
 * every expense's effect on the balance is still checked and settled.
 */
export const PARTS = {
  1: [
    '01-sign-in',
    '04-split-types',
    '07-friend-settle-up',
    '08-activity-search',
    '09-stats',
    '10-account-settings',
    '11-invite-link',
  ],
  2: [
    '01-sign-in',
    '02-tabs',
    '03-groups',
    '05-multiple-payers',
    '06-edit-delete',
    '07-friend-settle-up',
    '12-lifecycle',
    '13-quick-action',
  ],
};

/** The values the flows read as ${NAME}. `owed` is in cents. */
export const flowEnv = (owed) => ({
  OWED: `${Math.floor(owed / 100)}\\.${String(owed % 100).padStart(2, '0')}`,
  EMAIL: SMOKE.email,
  CODE: SMOKE.code,
  USER_NAME: SMOKE.userName,
  FRIEND: SMOKE.friendName,
  OTHER: SMOKE.otherName,
  GROUP: SMOKE.groupName,
  INVITE_GROUP: SMOKE.inviteGroupName,
  INVITE_LINK: `splitpro://join-group?groupId=${SMOKE.inviteGroupPublicId}`,
});
