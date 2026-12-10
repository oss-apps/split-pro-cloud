import { randomBytes, scrypt } from 'crypto';

/** The reviewer password's hash (scrypt), without anything else, so the hash script needs no setup. */

export const MIN_REVIEWER_PASSWORD_LENGTH = 24;
const KEY_LENGTH = 64;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export const deriveReviewerKey = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, KEY_LENGTH, SCRYPT, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );

/**
 * `scrypt.<salt>.<hash>` (base64url) for REVIEWER_LOGIN_PASSWORD_HASH. Dots, not `$`: Next.js
 * expands `$NAME` in .env files, which would quietly change a hash written there.
 */
export const hashReviewerPassword = async (password: string) => {
  if (password.length < MIN_REVIEWER_PASSWORD_LENGTH) {
    throw new Error(
      `The reviewer password must be at least ${MIN_REVIEWER_PASSWORD_LENGTH} characters`,
    );
  }
  const salt = randomBytes(32);
  return `scrypt.${salt.toString('base64url')}.${(await deriveReviewerKey(password, salt)).toString('base64url')}`;
};

export const parseReviewerHash = (value: string | undefined) => {
  const [kind, salt, hash, ...rest] = (value ?? '').split('.');
  if ('scrypt' !== kind || !salt || !hash || rest.length) {
    return null;
  }
  const parsed = { salt: Buffer.from(salt, 'base64url'), hash: Buffer.from(hash, 'base64url') };
  return 32 === parsed.salt.length && KEY_LENGTH === parsed.hash.length ? parsed : null;
};
