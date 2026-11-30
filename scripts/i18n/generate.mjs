#!/usr/bin/env node
/**
 * Builds each language's catalogs from two sources, and checks them:
 *
 * 1. The self-hosted app's Weblate translations (public/locales, synced by sync-upstream.mjs),
 *    reused through a map from our keys to theirs where the meaning is the same.
 * 2. Our own translations of everything else, src/locales/<lng>/cloud.json (web) and
 *    mobile/src/i18n/locales/cloud/<lng>.json (app). The sync never touches these.
 *
 *   node scripts/i18n/generate.mjs           # write the generated files
 *   node scripts/i18n/generate.mjs --check   # fail if they're stale or a language is incomplete
 *
 * Map entries are an upstream key (`ns:key` outside `common`), or
 * `{ key, select?, vars?, literals?, plural?, approx?, stripPrefix? }`:
 * - select: which branch of an ICU `select` to keep, e.g. `{ "actor": "other" }`
 * - vars: upstream variable (or `<tag/>`) name -> ours
 * - literals: upstream variables to fill with fixed text, e.g. `{ "provider": "Google" }`
 * - plural: (app) our key has `_one`/`_other` forms; the upstream message is an ICU plural
 * - approx: our English is worded differently but means the same; otherwise it must match
 * - stripPrefix: text to drop from the start of a translation (a slip upstream)
 *
 * A key in a cloud file wins over the map, so a reviewed override is possible. Every language
 * must end up with every English key (with its own plural forms) and the same placeholders.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { parse, TYPE } = require('@formatjs/icu-messageformat-parser');
const { printAST } = require('@formatjs/icu-messageformat-parser/printer');

const check = process.argv.includes('--check');
const config = JSON.parse(await readFile(path.join(ROOT, 'scripts/i18n/upstream.json'), 'utf8'));
const LANGUAGES = config.languages.filter((lng) => 'en' !== lng);

/** Where each platform keeps its English, map, drafts, and generated catalogs. */
const TARGETS = [
  {
    name: 'web',
    format: 'icu',
    english: 'src/locales/en/cloud.json',
    map: 'src/locales/upstream-map.json',
    cloud: (lng) => `src/locales/${lng}/cloud.json`,
    drafted: 'src/locales/drafted.json',
    // One file per language, fetched by the web app: upstream-derived plus ours
    output: (lng) => `public/locales/${lng}/web.json`,
    mergeCloudIntoOutput: true,
  },
  {
    name: 'app',
    format: 'i18next',
    english: 'mobile/src/i18n/locales/en.json',
    map: 'mobile/scripts/i18n/upstream-map.json',
    cloud: (lng) => `mobile/src/i18n/locales/cloud/${lng}.json`,
    drafted: 'mobile/src/i18n/locales/cloud/drafted.json',
    // Upstream-derived only; the app merges its cloud file at runtime
    output: (lng) => `mobile/src/i18n/locales/upstream/${lng}.json`,
    mergeCloudIntoOutput: false,
  },
].filter((target) => existsSync(path.join(ROOT, target.map)));

const readJson = async (file) => JSON.parse(await readFile(path.join(ROOT, file), 'utf8'));
const readJsonIfExists = async (file) =>
  existsSync(path.join(ROOT, file)) ? readJson(file) : undefined;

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
  Object.entries(flat)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .reduce((out, [key, value]) => {
      const parts = key.split('.');
      let node = out;
      parts.slice(0, -1).forEach((part) => {
        node[part] ??= {};
        node = node[part];
      });
      node[parts.at(-1)] = value;
      return out;
    }, {});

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
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/** The plural forms i18next asks for in a language (Intl.PluralRules, as the apps use). */
const pluralCategories = (lng) => new Intl.PluralRules(lng).resolvedOptions().pluralCategories;

/* ---------- ICU conversion ---------- */

/** Upstream's AST with `select` branches resolved and variables renamed, as ICU elements. */
const transformAst = (nodes, entry, where) =>
  nodes.flatMap((node) => {
    const rename = (name) => entry.vars?.[name] ?? name;
    switch (node.type) {
      case TYPE.literal: {
        // Upstream marks React-rendered values as self-closing tags, e.g. <amount/>
        const parts = node.value.split(/(<\w+\s*\/>)/);
        return parts
          .filter((part) => '' !== part)
          .map((part) => {
            const tag = /^<(\w+)\s*\/>$/.exec(part);
            return tag
              ? { type: TYPE.argument, value: rename(tag[1]) }
              : { type: TYPE.literal, value: part };
          });
      }
      case TYPE.argument:
      case TYPE.number:
        return entry.literals && node.value in entry.literals
          ? [{ type: TYPE.literal, value: entry.literals[node.value] }]
          : [{ ...node, value: rename(node.value) }];
      case TYPE.select: {
        const branch = entry.select?.[node.value];
        if (!branch) {
          throw new Error(`${where}: say which branch of select "${node.value}" to keep`);
        }
        const option = node.options[branch] ?? node.options.other;
        return transformAst(option.value, entry, where);
      }
      case TYPE.plural:
        return [
          {
            ...node,
            value: rename(node.value),
            options: Object.fromEntries(
              Object.entries(node.options).map(([key, option]) => [
                key,
                { ...option, value: transformAst(option.value, entry, where) },
              ]),
            ),
          },
        ];
      case TYPE.pound:
        return [node];
      default:
        throw new Error(`${where}: unsupported ICU element (type ${node.type})`);
    }
  });

const parseMessage = (message, entry) => {
  const prefix = entry.stripPrefix;
  return parse(prefix && message.startsWith(prefix) ? message.slice(prefix.length) : message, {
    ignoreTag: true,
  });
};

/** ICU -> ICU, for the web. */
const toIcu = (message, entry, where) =>
  printAST(transformAst(parseMessage(message, entry), entry, where));

/** ICU -> i18next, for the app: `{x}` -> `{{x}}`, plurals -> `{ one, other, ... }`. */
const toI18next = (message, entry, where) => {
  const print = (nodes) =>
    nodes
      .map((node) => {
        switch (node.type) {
          case TYPE.literal:
            return node.value;
          case TYPE.argument:
          case TYPE.number:
            return `{{${node.value}}}`;
          case TYPE.pound:
            return '{{count}}';
          default:
            throw new Error(`${where}: unsupported ICU element (type ${node.type}) for i18next`);
        }
      })
      .join('');
  const ast = transformAst(parseMessage(message, entry), entry, where);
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

/* ---------- placeholders ---------- */

/** Variable names an ICU message uses (plural/select variables included). */
const icuPlaceholders = (message) => {
  const names = new Set();
  const walk = (nodes) =>
    nodes.forEach((node) => {
      if ([TYPE.argument, TYPE.number, TYPE.date, TYPE.time].includes(node.type)) {
        names.add(node.value);
      } else if (TYPE.plural === node.type || TYPE.select === node.type) {
        names.add(node.value);
        Object.values(node.options).forEach((option) => walk(option.value));
      } else if (TYPE.literal === node.type) {
        [...node.value.matchAll(/<(\w+)\s*\/>/g)].forEach(([, tag]) => names.add(`<${tag}/>`));
      }
    });
  walk(parse(message, { ignoreTag: true }));
  return [...names].sort().join();
};

const i18nextPlaceholders = (text, ignoreCount) =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
    .map((m) => m[1])
    .filter((name) => !ignoreCount || 'count' !== name)
    .sort()
    .join() +
  '|' +
  [...text.matchAll(/<\/?(\w+)>/g)]
    .map((m) => m[0])
    .sort()
    .join();

/* ---------- per target ---------- */

/** Static imports for Metro: each language's two catalogs and its plural rules. */
const appIndex = () => {
  // pt-PT has its own plural rules; other regional variants share their language's
  const pluralData = [
    ...new Set(config.languages.map((lng) => ('pt-PT' === lng ? 'pt-PT' : lng.split('-')[0]))),
  ];
  const quote = (lng) => (/^\w+$/.test(lng) ? lng : `'${lng}'`);
  return `// Generated by scripts/i18n/generate.mjs. Don't edit; run it again instead.

// Hermes has no Intl.PluralRules, which i18next needs for plurals. Load it before i18next starts.
import '@formatjs/intl-pluralrules/polyfill.js';
${pluralData.map((file) => `import '@formatjs/intl-pluralrules/locale-data/${file}.js';`).join('\n')}

type Catalog = { [key: string]: string | Catalog };

/**
 * Per language: what reuses the self-hosted app's Weblate (${config.repo}@${config.commit.slice(0, 7)}), and ours.
 * Thunks, so Metro only evaluates the JSON of a language when it's used.
 */
export const loaders: Record<string, () => { upstream: Catalog; cloud: Catalog }> = {
${LANGUAGES.map(
  (lng) =>
    `  ${quote(lng)}: () => ({\n    upstream: require('./locales/upstream/${lng}.json') as Catalog,\n    cloud: require('./locales/cloud/${lng}.json') as Catalog,\n  }),`,
).join('\n')}
};

/** Every language the app offers, in the picker's order, each named in its own language. */
export const LANGUAGES = [
${config.languages
  .map((code) => ({ code, name: config.languageNames[code] ?? code }))
  .sort((a, b) => a.name.localeCompare(b.name))
  .map(({ code, name }) => `  { code: '${code}', name: '${name}' },`)
  .join('\n')}
] as const;
`;
};

const loadUpstream = async (lng) => {
  const catalogs = {};
  await Promise.all(
    config.namespaces.map(async (ns) => {
      catalogs[ns] = flatten(await readJson(`public/locales/${lng}/${ns}.json`));
    }),
  );
  return (ref) => {
    const [ns, key] = ref.includes(':') ? ref.split(':') : ['common', ref];
    return catalogs[ns]?.[key];
  };
};

const upstreamByLanguage = Object.fromEntries(
  await Promise.all(config.languages.map(async (lng) => [lng, await loadUpstream(lng)])),
);

const errors = [];
const files = {};
const report = [];

for (const target of TARGETS) {
  const english = flatten(await readJson(target.english));
  const map = await readJson(target.map);
  const drafted = (await readJsonIfExists(target.drafted)) ?? {};
  const isIcu = 'icu' === target.format;
  const convert = isIcu ? toIcu : toI18next;
  const entries = Object.entries(map).map(([key, value]) => [
    key,
    'string' === typeof value ? { key: value } : value,
  ]);

  // English keys, with an app plural as its base key
  const baseKeys = [
    ...new Set(Object.keys(english).map((key) => (isIcu ? key : key.replace(PLURAL_SUFFIX, '')))),
  ];
  const isAppPlural = (base) => !isIcu && undefined === english[base];
  const englishOf = (base) => (isAppPlural(base) ? english[`${base}_other`] : english[base]);
  const placeholdersOf = (text, base) =>
    isIcu ? icuPlaceholders(text) : i18nextPlaceholders(text, isAppPlural(base));

  // The map must point at strings that say the same thing in English
  const upstreamEnglish = upstreamByLanguage.en;
  entries.forEach(([key, entry]) => {
    const where = `${target.name} ${key}`;
    if (undefined === englishOf(key)) {
      errors.push(`${where}: not one of our English keys`);
      return;
    }
    const message = upstreamEnglish(entry.key);
    if ('string' !== typeof message) {
      errors.push(`${where}: upstream has no ${entry.key}`);
      return;
    }
    try {
      const converted = convert(message, entry, where);
      const ours = isAppPlural(key)
        ? { one: english[`${key}_one`], other: english[`${key}_other`] }
        : { '': english[key] };
      const theirs = 'string' === typeof converted ? { '': converted } : converted;
      Object.entries(ours).forEach(([form, text]) => {
        const their = theirs[form] ?? theirs.other;
        if (undefined === text) return;
        if (undefined === their) {
          errors.push(`${where}: upstream has no ${form} form`);
        } else if (placeholdersOf(their, key) !== placeholdersOf(text, key)) {
          errors.push(
            `${where}: placeholders differ: ${JSON.stringify(text)} vs ${JSON.stringify(their)}`,
          );
        } else if (!entry.approx && normalize(their) !== normalize(text)) {
          errors.push(
            `${where}: ${JSON.stringify(text)} vs upstream ${JSON.stringify(their)} (mark approx if same meaning)`,
          );
        }
      });
    } catch (error) {
      errors.push(error.message);
    }
  });

  for (const lng of LANGUAGES) {
    const upstream = upstreamByLanguage[lng];
    const cloud = flatten((await readJsonIfExists(target.cloud(lng))) ?? {});
    const derived = {};

    entries.forEach(([key, entry]) => {
      const message = upstream(entry.key);
      if ('string' !== typeof message || '' === message.trim()) return;
      const where = `${target.name} ${lng} ${key}`;
      let converted;
      try {
        converted = convert(message, entry, where);
      } catch {
        return; // e.g. a translation that broke the ICU syntax: ours (cloud) must cover it
      }
      if ('string' === typeof converted) {
        if (placeholdersOf(converted, key) === placeholdersOf(englishOf(key), key)) {
          derived[key] = converted;
        }
        return;
      }
      // i18next plural: every form the language needs, `other` standing in for missing ones
      const forms = Object.fromEntries(
        pluralCategories(lng).map((category) => [category, converted[category] ?? converted.other]),
      );
      if (
        Object.values(forms).every(
          (text) =>
            undefined !== text && placeholdersOf(text, key) === placeholdersOf(englishOf(key), key),
        )
      ) {
        Object.entries(forms).forEach(([category, text]) => {
          derived[`${key}_${category}`] = text;
        });
      }
    });

    // Our cloud translations: only our keys, same placeholders, the language's plural forms
    Object.entries(cloud).forEach(([key, text]) => {
      const base = isIcu ? key : key.replace(PLURAL_SUFFIX, '');
      const englishText = englishOf(base);
      if (undefined === englishText) {
        errors.push(`${target.cloud(lng)}: ${key} isn't an English key`);
        return;
      }
      if ('string' !== typeof text || '' === text.trim()) {
        errors.push(`${target.cloud(lng)}: ${key} is empty`);
        return;
      }
      if (isIcu) {
        try {
          if (placeholdersOf(text, base) !== placeholdersOf(englishText, base)) {
            errors.push(`${target.cloud(lng)}: ${key} placeholders differ from English`);
          }
        } catch (error) {
          errors.push(`${target.cloud(lng)}: ${key} is not valid ICU (${error.message})`);
        }
      } else if (placeholdersOf(text, base) !== placeholdersOf(englishText, base)) {
        errors.push(`${target.cloud(lng)}: ${key} placeholders differ from English`);
      } else if (isAppPlural(base) && !pluralCategories(lng).some((c) => key === `${base}_${c}`)) {
        errors.push(`${target.cloud(lng)}: ${key} isn't a plural form ${lng} uses`);
      }
    });

    // Every English key, in every language
    const merged = { ...derived, ...cloud };
    const missing = baseKeys.flatMap((base) =>
      isAppPlural(base)
        ? pluralCategories(lng)
            .map((category) => `${base}_${category}`)
            .filter((key) => undefined === merged[key])
        : undefined === merged[base]
          ? [base]
          : [],
    );
    if (missing.length) {
      errors.push(
        `${target.name} ${lng}: ${missing.length} missing: ${missing.slice(0, 8).join(', ')}${8 < missing.length ? ', …' : ''}`,
      );
    }

    // Drafted keys must be ours
    (drafted[lng] ?? []).forEach((key) => {
      if (undefined === cloud[key]) {
        errors.push(`${target.drafted}: ${lng} ${key} isn't in ${target.cloud(lng)}`);
      }
    });

    const output = target.mergeCloudIntoOutput ? merged : derived;
    files[target.output(lng)] = `${JSON.stringify(unflatten(output), null, 2)}\n`;
    report.push(
      `  ${target.name} ${lng.padEnd(6)} upstream ${Object.keys(derived).length}, ours ${Object.keys(cloud).length} (${(drafted[lng] ?? []).length} drafted, not yet reviewed)`,
    );
  }

  if ('app' === target.name) {
    files['mobile/src/i18n/generated.ts'] = appIndex();
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

console.info(`Generated from ${config.repo}@${config.commit.slice(0, 7)}:`);
report.forEach((line) => console.info(line));

if (check) {
  const stale = [];
  for (const [file, text] of Object.entries(files)) {
    const current = existsSync(path.join(ROOT, file))
      ? await readFile(path.join(ROOT, file), 'utf8')
      : null;
    if (current !== text) stale.push(file);
  }
  if (stale.length) {
    console.error(`Out of date, run node scripts/i18n/generate.mjs:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
} else {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(ROOT, file)), { recursive: true });
    await writeFile(path.join(ROOT, file), text);
  }
}
