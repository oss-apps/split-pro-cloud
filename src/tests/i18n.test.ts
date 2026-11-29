import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';
import { IntlMessageFormat } from 'intl-messageformat';
import i18next, { type i18n as I18n } from 'i18next';
// @ts-expect-error The CommonJS entry ships an ambient module declaration instead of its own types.
import ICUModule from 'i18next-icu/cjs';

import upstreamConfig from '../../scripts/i18n/upstream.json';

const ROOT = process.cwd();
const LOCALES = path.join(ROOT, 'public/locales');

// window.localStorage for the code that saves the picked language
const store = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    },
  },
});

const readCatalog = (lng: string) =>
  JSON.parse(readFileSync(path.join(LOCALES, lng, 'common.json'), 'utf8')) as Record<
    string,
    unknown
  >;

const flatten = (obj: Record<string, unknown>, prefix = ''): Record<string, unknown> =>
  Object.entries(obj).reduce<Record<string, unknown>>((out, [key, value]) => {
    if (value && 'object' === typeof value) {
      return { ...out, ...flatten(value as Record<string, unknown>, `${prefix}${key}.`) };
    }
    return { ...out, [`${prefix}${key}`]: value };
  }, {});

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)],
  );

/** An i18next set up like the app's, with every shipped catalog loaded up front. */
const createI18n = async (lng: string): Promise<I18n> => {
  const { englishResources } = await import('~/utils/i18n');
  const ICU = ((ICUModule as { default?: unknown }).default ?? ICUModule) as never;
  const instance = i18next.createInstance();
  await instance.use(ICU).init({
    lng,
    fallbackLng: 'en',
    ns: ['common'],
    defaultNS: 'common',
    returnEmptyString: false,
    interpolation: { escapeValue: false },
    resources: {
      en: { common: englishResources },
      [lng]: { common: 'en' === lng ? englishResources : readCatalog(lng) },
    },
  });
  return instance;
};

void describe('translation catalogs', () => {
  void it('ships a catalog for every language in the picker', async () => {
    const { SUPPORTED_LANGUAGES } = await import('~/utils/i18n');
    assert.deepEqual(
      SUPPORTED_LANGUAGES.map((l) => l.code).sort(),
      [...upstreamConfig.languages].sort(),
    );
    upstreamConfig.languages.forEach((lng) => {
      assert.ok(existsSync(path.join(LOCALES, lng, 'common.json')), `${lng}/common.json`);
    });
    assert.ok(upstreamConfig.languages.includes('pt-PT'));
    assert.ok(upstreamConfig.languages.includes('de'));
  });

  void it('has a valid ICU message for every key the web app uses, in every language', async () => {
    const { englishResources } = await import('~/utils/i18n');
    const english = flatten(englishResources);
    const keys = [
      ...new Set(
        walk(path.join(ROOT, 'src'))
          .filter((file) => /\.tsx?$/.test(file) && !file.includes('/tests/'))
          .flatMap((file) =>
            [...readFileSync(file, 'utf8').matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)].map(
              ([, key]) => key!,
            ),
          ),
      ),
    ];
    assert.ok(50 < keys.length, `found ${keys.length} keys`);

    // A key missing in English would render as the raw key
    const missing = keys.filter((key) => 'string' !== typeof english[key]);
    assert.deepEqual(missing, []);

    upstreamConfig.languages.forEach((lng) => {
      const catalog = 'en' === lng ? english : flatten(readCatalog(lng));
      keys.forEach((key) => {
        const message = catalog[key];
        if ('string' === typeof message && '' !== message) {
          assert.doesNotThrow(() => new IntlMessageFormat(message, lng), `${lng} ${key}`);
        }
      });
    });
  });
});

void describe('i18n runtime', () => {
  let pt: I18n;
  let de: I18n;
  let pl: I18n;

  before(async () => {
    [pt, de, pl] = await Promise.all([createI18n('pt-PT'), createI18n('de'), createI18n('pl')]);
  });

  void it('translates into Portuguese (Portugal) and German', () => {
    assert.equal(pt.t('navigation.balances'), 'Saldos');
    assert.equal(de.t('navigation.groups'), 'Gruppen');
  });

  void it('applies ICU plural rules per language', () => {
    const key = 'expense_details.add_expense_details.split_type_section.split_equally_with_count';
    assert.equal(pt.t(key, { count: 1 }), 'divide em partes iguais por 1 pessoa');
    assert.equal(pt.t(key, { count: 3 }), 'divide em partes iguais por 3 pessoas');
    assert.equal(de.t('balance_summary.member_count', { count: 1 }), '1 Mitglied');
    assert.equal(de.t('balance_summary.member_count', { count: 4 }), '4 Mitglieder');
    // Polish has separate few and many forms
    assert.equal(pl.t(key, { count: 3 }), 'podzielone równo na 3 osoby');
    assert.equal(pl.t(key, { count: 5 }), 'podzielone równo na 5 osób');
  });

  void it('falls back to English for cloud-only strings and untranslated ones', async () => {
    assert.equal(pt.t('cloud.app_download.get_app'), 'Get the app');
    assert.equal(
      pt.t('cloud.delete_account.code_hint', { email: 'a@b.c' }),
      "We'll email a code to a@b.c to confirm.",
    );

    // Weblate leaves untranslated strings empty
    const empty = await createI18n('pt-PT');
    empty.addResource('pt-PT', 'common', 'navigation.balances', '');
    assert.equal(empty.t('navigation.balances'), 'Balances');
  });
});

void describe('language picker storage', () => {
  void it('saves the picked language and reads it back', async () => {
    const { changeLanguage, getStoredLanguage } = await import('~/utils/i18n');
    assert.equal(getStoredLanguage(), 'en');

    // Only the fetch of the catalog would fail in node; the choice is saved before that matters
    await changeLanguage('pt-PT').catch(() => undefined);
    assert.equal(store.get('splitpro-language'), 'pt-PT');
    assert.equal(getStoredLanguage(), 'pt-PT');
  });

  void it('ignores a saved language the app no longer ships', async () => {
    const { getStoredLanguage } = await import('~/utils/i18n');
    store.set('splitpro-language', 'xx');
    assert.equal(getStoredLanguage(), 'en');
  });
});
