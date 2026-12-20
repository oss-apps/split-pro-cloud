// Fixed values the smoke test's server, seed, app build and Maestro flows share.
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

/** The values the flows read as ${NAME}. */
export const flowEnv = () => ({
  EMAIL: SMOKE.email,
  CODE: SMOKE.code,
  USER_NAME: SMOKE.userName,
  FRIEND: SMOKE.friendName,
  OTHER: SMOKE.otherName,
  GROUP: SMOKE.groupName,
  INVITE_GROUP: SMOKE.inviteGroupName,
  INVITE_LINK: `splitpro://join-group?groupId=${SMOKE.inviteGroupPublicId}`,
});
