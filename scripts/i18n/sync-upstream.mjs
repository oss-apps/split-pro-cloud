#!/usr/bin/env node
/**
 * Copies the translation catalogs from the self-hosted app (oss-apps/split-pro, translated on
 * its Weblate) into public/locales, at the commit pinned in scripts/i18n/upstream.json.
 *
 *   node scripts/i18n/sync-upstream.mjs                 # copy the pinned commit's catalogs
 *   node scripts/i18n/sync-upstream.mjs --commit <sha>  # move the pin, then copy
 *   node scripts/i18n/sync-upstream.mjs --report        # coverage of every upstream language, writes nothing
 *
 * Files are copied byte for byte; we never edit them here. Our own strings and translations live
 * elsewhere (see README.md). Coverage is the share of the upstream keys we reuse (the web's and
 * the app's maps) that have a translation. After syncing, run generate.mjs.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CONFIG_PATH = path.join(ROOT, 'scripts/i18n/upstream.json');
const LOCALES_DIR = path.join(ROOT, 'public/locales');
const WEB_MAP = path.join(ROOT, 'src/locales/upstream-map.json');
const MOBILE_MAP = path.join(ROOT, 'mobile/scripts/i18n/upstream-map.json');

const args = process.argv.slice(2);
const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));

const commitArg = args.indexOf('--commit');
if (-1 !== commitArg) {
  const commit = args[commitArg + 1];
  if (!commit || !/^[0-9a-f]{40}$/.test(commit)) {
    throw new Error('--commit needs a full 40-character commit SHA');
  }
  config.commit = commit;
  await writeFile(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
}

const report = args.includes('--report');

const rawUrl = (lng, ns) =>
  `https://raw.githubusercontent.com/${config.repo}/${config.commit}/public/locales/${encodeURIComponent(lng)}/${ns}.json`;

const fetchText = async (url) => {
  const res = await fetch(url);
  if (404 === res.status) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`${url}: ${res.status}`);
  }
  return res.text();
};

const flatten = (obj, prefix = '', out = {}) => {
  Object.entries(obj).forEach(([key, value]) => {
    if (value && 'object' === typeof value) {
      flatten(value, `${prefix}${key}.`, out);
    } else {
      out[`${prefix}${key}`] = value;
    }
  });
  return out;
};

/** Upstream keys the cloud reuses (the web's and the app's maps), as `ns:key`. */
const usedKeys = async () => {
  const keys = new Set();
  for (const file of [WEB_MAP, MOBILE_MAP]) {
    if (!existsSync(file)) continue;
    const map = JSON.parse(await readFile(file, 'utf8'));
    Object.values(map).forEach((entry) => {
      const key = 'string' === typeof entry ? entry : entry.key;
      keys.add(key.includes(':') ? key : `common:${key}`);
    });
  }
  return [...keys].sort();
};

const listUpstreamLanguages = async () => {
  const res = await fetch(
    `https://api.github.com/repos/${config.repo}/contents/public/locales?ref=${config.commit}`,
    { headers: { Accept: 'application/vnd.github+json' } },
  );
  if (!res.ok) {
    throw new Error(`Listing upstream languages failed: ${res.status}`);
  }
  return (await res.json()).filter((e) => 'dir' === e.type).map((e) => e.name);
};

const languages = report ? await listUpstreamLanguages() : config.languages;

// { lng: { ns: text } }
const catalogs = Object.fromEntries(
  await Promise.all(
    languages.map(async (lng) => [
      lng,
      Object.fromEntries(
        await Promise.all(
          config.namespaces.map(async (ns) => [ns, await fetchText(rawUrl(lng, ns))]),
        ),
      ),
    ]),
  ),
);

const keys = await usedKeys();
const flatCatalog = (lng) =>
  Object.fromEntries(
    config.namespaces.map((ns) => [ns, flatten(JSON.parse(catalogs[lng]?.[ns] ?? '{}'))]),
  );
const english = flatCatalog('en');

const missingInEnglish = keys.filter((k) => {
  const [ns, key] = k.split(':');
  return undefined === english[ns]?.[key];
});
if (0 < missingInEnglish.length) {
  console.warn(
    `Keys the cloud uses that upstream English doesn't have:\n  ${missingInEnglish.join('\n  ')}`,
  );
}

const rows = languages
  .map((lng) => {
    const flat = flatCatalog(lng);
    const translated = keys.filter((k) => {
      const [ns, key] = k.split(':');
      const value = flat[ns]?.[key];
      return 'string' === typeof value && '' !== value.trim();
    }).length;
    return { lng, coverage: translated / keys.length };
  })
  .sort((a, b) => b.coverage - a.coverage);

console.log(
  `Upstream ${config.repo}@${config.commit.slice(0, 7)}, ${keys.length} keys used by the cloud`,
);
rows.forEach(({ lng, coverage }) => {
  const ships = config.minCoverage <= coverage;
  console.log(
    `  ${lng.padEnd(12)} ${(coverage * 100).toFixed(1).padStart(5)}%${ships ? '' : '  (below minCoverage)'}`,
  );
});

if (report) {
  process.exit(0);
}

const below = rows.filter((r) => r.coverage < config.minCoverage).map((r) => r.lng);
if (0 < below.length) {
  throw new Error(`Below minCoverage, remove from upstream.json first: ${below.join(', ')}`);
}

await Promise.all(
  languages.flatMap((lng) =>
    config.namespaces.map(async (ns) => {
      const text = catalogs[lng][ns];
      if (null === text) {
        throw new Error(`Upstream has no ${lng}/${ns}.json at ${config.commit}`);
      }
      await mkdir(path.join(LOCALES_DIR, lng), { recursive: true });
      await writeFile(path.join(LOCALES_DIR, lng, `${ns}.json`), text);
    }),
  ),
);
console.log(`Wrote ${languages.length} languages to public/locales`);
