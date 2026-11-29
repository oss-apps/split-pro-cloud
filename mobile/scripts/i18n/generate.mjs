#!/usr/bin/env node
/**
 * Builds the app's translations from the self-hosted app's Weblate catalogs.
 *
 *   node mobile/scripts/i18n/generate.mjs           # write src/i18n/locales/<lng>.json and generated.ts
 *   node mobile/scripts/i18n/generate.mjs --check   # fail if those files are out of date
 *
 * Input: the upstream catalogs in public/locales (copied by scripts/i18n/sync-upstream.mjs at a
 * pinned commit) and upstream-map.json, which says which upstream string each app key reuses.
 * English stays the app's own en.json; only other languages come from upstream. A key with no
 * mapping, or no translation in a language, falls back to English at runtime.
 *
 * Map entries are an upstream key (`ns:key` for a namespace other than common), or
 * `{ key, select?, vars?, literals?, plural?, approx?, stripPrefix? }`:
 * - select: which branch of an ICU `select` to keep, e.g. `{ "actor": "other" }`
 * - vars: upstream variable (or `<tag/>`) name -> the app's variable name
 * - literals: upstream variables to fill with fixed text, e.g. `{ "provider": "Google" }`
 * - plural: the app key has `_one`/`_other` forms; the upstream message is an ICU plural
 * - approx: the English wording differs but means the same; otherwise it must match
 * - stripPrefix: text to drop from the start of a translation (a translator's slip upstream)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ROOT = path.resolve(MOBILE, '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { parse, TYPE } = require('@formatjs/icu-messageformat-parser');

const LOCALES_OUT = path.join(MOBILE, 'src/i18n/locales');
const GENERATED_TS = path.join(MOBILE, 'src/i18n/generated.ts');

const check = process.argv.includes('--check');

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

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

const unflatten = (flat) =>
  Object.entries(flat).reduce((out, [key, value]) => {
    const parts = key.split('.');
    let node = out;
    parts.slice(0, -1).forEach((part) => {
      node[part] ??= {};
      node = node[part];
    });
    node[parts.at(-1)] = value;
    return out;
  }, {});

const placeholders = (text) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

const normalize = (text) =>
  text
    .toLowerCase()
    .replace(/\.\.\./g, '…')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[.!…]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();

const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];

/** One ICU message as an i18next string; ICU plurals as `{ one, other, ... }`. */
const convert = (message, entry, where) => {
  const vars = entry.vars ?? {};
  const literals = entry.literals ?? {};
  const varName = (name) => vars[name] ?? name;

  const print = (nodes) =>
    nodes
      .map((node) => {
        switch (node.type) {
          case TYPE.literal:
            // Upstream marks React-rendered values as self-closing tags, e.g. <amount/>
            return node.value.replace(/<(\w+)\s*\/>/g, (_, name) => `{{${varName(name)}}}`);
          case TYPE.argument:
          case TYPE.number:
            return node.value in literals ? literals[node.value] : `{{${varName(node.value)}}}`;
          case TYPE.pound:
            return '{{count}}';
          case TYPE.select: {
            const branch = entry.select?.[node.value];
            if (!branch) {
              throw new Error(`${where}: say which branch of select "${node.value}" to keep`);
            }
            const option = node.options[branch] ?? node.options.other;
            return print(option.value);
          }
          default:
            throw new Error(`${where}: unsupported ICU element (type ${node.type})`);
        }
      })
      .join('');

  const prefix = entry.stripPrefix;
  const ast = parse(prefix && message.startsWith(prefix) ? message.slice(prefix.length) : message, {
    ignoreTag: true,
  });

  if (!entry.plural) {
    return print(ast);
  }

  const plural = ast.find((node) => TYPE.plural === node.type);
  if (!plural || 1 !== ast.length) {
    throw new Error(`${where}: expected a message that is one ICU plural`);
  }
  const forms = {};
  Object.entries(plural.options).forEach(([selector, option]) => {
    // `=1` stands in for `one` when a translation has no `one` form
    const category = '=1' === selector && !plural.options.one ? 'one' : selector;
    if (PLURAL_CATEGORIES.includes(category)) {
      forms[category] = print(option.value);
    }
  });
  return forms;
};

const config = await readJson(path.join(ROOT, 'scripts/i18n/upstream.json'));
const map = await readJson(path.join(MOBILE, 'scripts/i18n/upstream-map.json'));
const english = flatten(await readJson(path.join(LOCALES_OUT, 'en.json')));

const loadUpstream = async (lng) => {
  const catalogs = {};
  await Promise.all(
    config.namespaces.map(async (ns) => {
      catalogs[ns] = flatten(await readJson(path.join(ROOT, 'public/locales', lng, `${ns}.json`)));
    }),
  );
  return (ref) => {
    const [ns, key] = ref.includes(':') ? ref.split(':') : ['common', ref];
    return catalogs[ns]?.[key];
  };
};

const entries = Object.entries(map).map(([appKey, value]) => [
  appKey,
  'string' === typeof value ? { key: value } : value,
]);

const errors = [];

// The app's English for an entry, as { suffix: text } ('' for a plain key)
const appEnglish = (appKey, entry) => {
  if (!entry.plural) {
    return 'string' === typeof english[appKey] ? { '': english[appKey] } : null;
  }
  const forms = Object.fromEntries(
    PLURAL_CATEGORIES.filter((c) => undefined !== english[`${appKey}_${c}`]).map((c) => [
      `_${c}`,
      english[`${appKey}_${c}`],
    ]),
  );
  return 0 < Object.keys(forms).length ? forms : null;
};

const asForms = (converted, entry) =>
  entry.plural
    ? Object.fromEntries(Object.entries(converted).map(([c, text]) => [`_${c}`, text]))
    : { '': converted };

// English first: a mapping must point at a string that says the same thing
const upstreamEnglish = await loadUpstream('en');
entries.forEach(([appKey, entry]) => {
  const app = appEnglish(appKey, entry);
  if (!app) {
    errors.push(`${appKey}: not in en.json`);
    return;
  }
  const message = upstreamEnglish(entry.key);
  if ('string' !== typeof message) {
    errors.push(`${appKey}: upstream has no ${entry.key}`);
    return;
  }
  const forms = asForms(convert(message, entry, appKey), entry);
  Object.entries(app).forEach(([suffix, text]) => {
    const theirs = forms[suffix] ?? forms._other;
    if (undefined === theirs) {
      errors.push(`${appKey}${suffix}: upstream has no such plural form`);
    } else if (placeholders(theirs).join() !== placeholders(text).join()) {
      errors.push(`${appKey}${suffix}: placeholders differ: "${text}" vs upstream "${theirs}"`);
    } else if (!entry.approx && normalize(theirs) !== normalize(text)) {
      errors.push(
        `${appKey}${suffix}: "${text}" vs upstream "${theirs}" (mark approx if same meaning)`,
      );
    }
  });
});

if (0 < errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

const totalStrings = Object.keys(english).length;
const languages = config.languages.filter((lng) => 'en' !== lng);
const outputs = {};
const report = [];

await Promise.all(
  languages.map(async (lng) => {
    const upstream = await loadUpstream(lng);
    const flat = {};
    const skipped = [];
    entries.forEach(([appKey, entry]) => {
      const message = upstream(entry.key);
      if ('string' !== typeof message || '' === message.trim()) {
        return;
      }
      let forms;
      try {
        forms = asForms(convert(message, entry, `${lng} ${appKey}`), entry);
      } catch (error) {
        skipped.push(`${appKey} (${error.message})`);
        return;
      }
      const app = appEnglish(appKey, entry);
      // A translation that dropped or renamed a placeholder would show the raw {{name}}
      // (A plural form may leave out the count, as in "um membro".)
      const withoutCount = (list) => list.filter((p) => !entry.plural || 'count' !== p).join();
      const wanted = withoutCount(placeholders(app._other ?? app['']));
      const ok = Object.values(forms).every((text) => withoutCount(placeholders(text)) === wanted);
      if (!ok) {
        skipped.push(`${appKey} (placeholders)`);
        return;
      }
      Object.entries(forms).forEach(([suffix, text]) => {
        flat[`${appKey}${suffix}`] = text;
      });
    });
    const translatedKeys = entries.filter(([appKey, entry]) =>
      entry.plural ? undefined !== flat[`${appKey}_other`] : undefined !== flat[appKey],
    ).length;
    outputs[lng] = unflatten(Object.fromEntries(Object.entries(flat).sort()));
    report.push({ lng, mapped: entries.length, translatedKeys, skipped });
  }),
);

const generatedTs = `// Generated by mobile/scripts/i18n/generate.mjs. Don't edit; run it again instead.

// Hermes has no Intl.PluralRules, which i18next needs for plurals. Load it before i18next starts.
import '@formatjs/intl-pluralrules/polyfill.js';
${[...new Set(config.languages.map((lng) => pluralData(lng)))]
  .map((file) => `import '@formatjs/intl-pluralrules/locale-data/${file}.js';`)
  .join('\n')}

${languages.map((lng) => `import ${ident(lng)} from './locales/${lng}.json';`).join('\n')}

/** Translations from the self-hosted app's Weblate (oss-apps/split-pro@${config.commit.slice(0, 7)}). */
export const translations = {
${languages.map((lng) => `  ${/^\w+$/.test(lng) ? lng : `'${lng}'`}: ${ident(lng)},`).join('\n')}
};

/** Every language the app offers, in the picker's order, each named in its own language. */
export const LANGUAGES = [
${config.languages
  .map((lng) => ({ code: lng, name: config.languageNames[lng] ?? lng }))
  .sort((a, b) => a.name.localeCompare(b.name))
  .map(({ code, name }) => `  { code: '${code}', name: '${name}' },`)
  .join('\n')}
] as const;
`;

function ident(lng) {
  return lng.replace(/-(\w)/g, (_, c) => c.toUpperCase());
}

function pluralData(lng) {
  // pt-PT has its own plural rules; other regional variants share their language's
  return 'pt-PT' === lng ? 'pt-PT' : lng.split('-')[0];
}

const files = {
  ...Object.fromEntries(
    languages.map((lng) => [
      path.join(LOCALES_OUT, `${lng}.json`),
      `${JSON.stringify(outputs[lng], null, 2)}\n`,
    ]),
  ),
  [GENERATED_TS]: generatedTs,
};

report.sort((a, b) => a.lng.localeCompare(b.lng));
console.info(
  `${entries.length} of ${totalStrings} app strings reuse an upstream string (${config.repo}@${config.commit.slice(0, 7)})`,
);
report.forEach(({ lng, mapped, translatedKeys, skipped }) => {
  console.info(
    `  ${lng.padEnd(6)} ${translatedKeys}/${mapped} mapped strings translated (${((translatedKeys / mapped) * 100).toFixed(0)}%)${skipped.length ? `, skipped: ${skipped.join('; ')}` : ''}`,
  );
});

if (check) {
  const stale = (
    await Promise.all(
      Object.entries(files).map(async ([file, text]) =>
        (await readFile(file, 'utf8').catch(() => null)) === text ? null : file,
      ),
    )
  ).filter(Boolean);
  if (0 < stale.length) {
    console.error(
      `Out of date, run node mobile/scripts/i18n/generate.mjs:\n  ${stale.join('\n  ')}`,
    );
    process.exit(1);
  }
} else {
  await Promise.all(Object.entries(files).map(([file, text]) => writeFile(file, text)));
}
