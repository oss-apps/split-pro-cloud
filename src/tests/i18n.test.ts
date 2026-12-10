/**
 * No screen may show a raw key or crash on a broken message: every key the code uses exists in
 * English, every language is complete and up to date, and every message formats.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { IntlMessageFormat } from 'intl-messageformat';

import upstreamConfig from '../../scripts/i18n/upstream.json';

const ROOT = process.cwd();

const readJson = (file: string) =>
  JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')) as Record<string, unknown>;

const flatten = (obj: Record<string, unknown>, prefix = ''): Record<string, string> =>
  Object.entries(obj).reduce<Record<string, string>>((out, [key, value]) => {
    if (value && 'object' === typeof value) {
      return { ...out, ...flatten(value as Record<string, unknown>, `${prefix}${key}.`) };
    }
    return { ...out, [`${prefix}${key}`]: String(value) };
  }, {});

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
  );

void it('has every key the code uses, in every language, with messages that format', () => {
  const english = flatten(readJson('src/locales/en/cloud.json'));
  const sources = walk(path.join(ROOT, 'src'))
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('/tests/'))
    .map((file) => readFileSync(file, 'utf8'));
  const literal = sources.flatMap((source) =>
    [
      ...source.matchAll(/\bt\(\s*'([a-z][\w.]*)'/g),
      ...source.matchAll(/i18nKey="([a-z][\w.]*)"/g),
      ...source.matchAll(/'((?:errors|add|settle|account|auth|feedback)\.[a-z_]+)'/g),
    ].map(([, key]) => key!),
  );
  // Keys built at runtime
  const dynamic = [
    ...['EQUAL', 'PERCENTAGE', 'EXACT', 'SHARE', 'ADJUSTMENT', 'SETTLEMENT'].map(
      (type) => `split.type.${type}`,
    ),
    ...['DAILY', 'WEEKLY', 'MONTHLY', 'LAST_DAY_OF_MONTH', 'YEARLY'].map(
      (frequency) => `recurrence.short.${frequency}`,
    ),
    ...['not_involved', 'lent', 'owe', 'no_balance'].map((kind) => `share.${kind}`),
    ...['entertainment', 'games', 'food', 'diningOut', 'home', 'rent', 'travel', 'utilities'].map(
      (category) => `categories.${category}`,
    ),
  ];
  const missing = [...new Set([...literal, ...dynamic])].filter((key) => !(key in english));
  assert.deepEqual(missing, []);

  // Fails with the list of missing keys, placeholder mismatches or stale files
  execFileSync('node', ['scripts/i18n/generate.mjs', '--check'], { cwd: ROOT, stdio: 'pipe' });

  // A value for whatever variable a message uses
  const values = new Proxy({}, { has: () => true, get: () => 2 }) as Record<string, number>;
  upstreamConfig.languages
    .filter((lng) => 'en' !== lng)
    .forEach((lng) => {
      Object.entries(flatten(readJson(`public/locales/${lng}/web.json`))).forEach(
        ([key, message]) => {
          assert.doesNotThrow(
            () =>
              new IntlMessageFormat(message, lng, undefined, { ignoreTag: true }).format(values),
            `${lng} ${key}`,
          );
        },
      );
    });
});
