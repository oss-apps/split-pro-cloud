// Which commit a built app is from, in a file next to it: the commit and a hash of the app. So
// --skip-build only tests, and records a result for, an app built from the checked-out commit.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const stampFile = (artifact) => `${artifact}.smoke-commit`;

/** Hash of the app: the .apk file, or every file in the .app folder. */
const hashOf = (artifact) => {
  const files = statSync(artifact).isDirectory()
    ? readdirSync(artifact, { recursive: true }).sort()
    : [''];
  const hash = createHash('sha256');
  files
    .map((name) => [name, path.join(artifact, name)])
    .filter(([, file]) => statSync(file).isFile())
    .forEach(([name, file]) => hash.update(`${name}\0`).update(readFileSync(file)));
  return hash.digest('hex');
};

const stampFor = (artifact, commit) => `${commit} ${hashOf(artifact)}\n`;

export const stampBuild = (artifact, commit) =>
  writeFileSync(stampFile(artifact), stampFor(artifact, commit));

export const clearStamp = (artifact) => rmSync(stampFile(artifact), { force: true });

/** Whether `artifact` is, unchanged, the app that was built from `commit`. */
export const isBuildOf = (artifact, commit) =>
  existsSync(artifact) &&
  existsSync(stampFile(artifact)) &&
  stampFor(artifact, commit) === readFileSync(stampFile(artifact), 'utf8');
