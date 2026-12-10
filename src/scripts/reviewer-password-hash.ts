/**
 * Prints the REVIEWER_LOGIN_PASSWORD_HASH for a password read from stdin (never an argument, so it
 * stays out of shell history):
 *
 *   openssl rand -base64 33 | tee /dev/tty | pnpm reviewer:hash
 */
import { hashReviewerPassword } from '~/server/reviewerPassword';

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) {
  chunks.push(chunk as Buffer);
}
const password = Buffer.concat(chunks)
  .toString('utf8')
  .replace(/\r?\n$/, '');
console.log(await hashReviewerPassword(password));
