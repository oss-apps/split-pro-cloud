// Turns a GitHub release body into store-ready notes and checks the length.
// Usage: node prepare-notes.mjs <release-body.md> <notes.txt>
import { readFileSync, writeFileSync } from 'node:fs';

import { MAX_NOTES_LENGTH, storeNotes, validateNotes } from './notes.mjs';

const [input, output] = process.argv.slice(2);
try {
  const notes = validateNotes(storeNotes(readFileSync(input, 'utf8')));
  writeFileSync(output, notes);
  console.info(`Release notes: ${[...notes].length}/${MAX_NOTES_LENGTH} characters.`);
} catch (error) {
  console.error(`::error::${error.message}`);
  process.exit(1);
}
