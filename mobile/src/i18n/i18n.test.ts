import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';

import { createInstance } from 'i18next';

import { LANGUAGES, translations } from './generated';
import { matchLanguage } from './languages';
import en from './locales/en.json';

const flatten = (obj: object, prefix = ''): Record<string, string> =>
  Object.entries(obj).reduce<Record<string, string>>((out, [key, value]) => {
    if (value && 'object' === typeof value) {
      return { ...out, ...flatten(value as object, `${prefix}${key}.`) };
    }
    return { ...out, [`${prefix}${key}`]: String(value) };
  }, {});

const english = flatten(en);
const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
const PLURAL = /_(zero|one|two|few|many|other)$/;

const createI18n = async (lng: string) => {
  const instance = createInstance();
  await instance.init({
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: {
      en: { translation: en },
      ...Object.fromEntries(
        Object.entries(translations).map(([code, catalog]) => [code, { translation: catalog }]),
      ),
    },
  });
  return instance;
};

/** Like expo-localization: the language's region, else the phone's region setting. */
const locale = (languageTag: string, regionSetting = 'US') => {
  const [languageCode, languageRegion] = languageTag.split('-');
  return {
    languageTag,
    languageCode: languageCode ?? null,
    languageRegionCode: languageRegion ?? regionSetting,
  };
};

describe('matchLanguage', () => {
  it('should pick the phone language, with the right Portuguese and Spanish', () => {
    assert.equal(matchLanguage([locale('pt-PT')]), 'pt-PT');
    assert.equal(matchLanguage([locale('pt-AO')]), 'pt-PT');
    assert.equal(matchLanguage([locale('pt-BR')]), 'pt-BR');
    assert.equal(matchLanguage([locale('de-AT')]), 'de');
    assert.equal(matchLanguage([locale('de-DE')]), 'de');
    assert.equal(matchLanguage([locale('es-MX')]), 'es-MX');
    assert.equal(matchLanguage([locale('es-CO')]), 'es');
    assert.equal(matchLanguage([locale('en-IN')]), 'en');
  });

  it("should use the language's own region over the phone's region setting", () => {
    assert.equal(matchLanguage([locale('pt-PT', 'AU')]), 'pt-PT');
    assert.equal(matchLanguage([locale('pt', 'PT')]), 'pt-PT');
    assert.equal(matchLanguage([locale('pt', 'US')]), 'pt-BR');
    assert.equal(matchLanguage([locale('es', 'MX')]), 'es-MX');
  });

  it('should go down the phone list to a language the app has, or none', () => {
    assert.equal(matchLanguage([locale('ja-JP'), locale('de-CH')]), 'de');
    assert.equal(matchLanguage([locale('ja-JP')]), undefined);
    assert.equal(matchLanguage([]), undefined);
  });
});

describe('generated catalogs', () => {
  it('should offer Portuguese (Portugal) and German, with a catalog per language', () => {
    const codes = LANGUAGES.map((l) => l.code);
    assert.ok(codes.includes('pt-PT'));
    assert.ok(codes.includes('de'));
    assert.deepEqual(Object.keys(translations).sort(), codes.filter((c) => 'en' !== c).sort());
  });

  it('should only use English keys, with the same placeholders', () => {
    Object.entries(translations).forEach(([lng, catalog]) => {
      Object.entries(flatten(catalog)).forEach(([key, text]) => {
        const englishText = english[key] ?? english[key.replace(PLURAL, '_other')];
        assert.ok(undefined !== englishText, `${lng}: ${key} isn't in en.json`);
        const want = placeholders(englishText).filter((p) => !PLURAL.test(key) || 'count' !== p);
        const got = placeholders(text).filter((p) => !PLURAL.test(key) || 'count' !== p);
        assert.deepEqual(got, want, `${lng}: ${key}`);
      });
    });
  });

  it('should be up to date with the upstream catalogs and the map', () => {
    // Fails with the list of stale files when they need generating again
    execFileSync('node', [path.join(__dirname, '../../scripts/i18n/generate.mjs'), '--check'], {
      stdio: 'pipe',
    });
  });
});

describe('translations at runtime', () => {
  it('should translate the tabs into Portuguese (Portugal) and German', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    assert.equal(pt.t('tabs.balances'), 'Saldos');
    assert.equal(de.t('tabs.groups'), 'Gruppen');
  });

  it('should apply each language’s plural rules', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    const pl = await createI18n('pl');
    assert.equal(pt.t('expense.member_count', { count: 1 }), '1 membro');
    assert.equal(pt.t('expense.member_count', { count: 3 }), '3 membros');
    assert.equal(de.t('expense.member_count', { count: 1 }), '1 Mitglied');
    assert.equal(de.t('expense.member_count', { count: 4 }), '4 Mitglieder');
    // Polish has few and many forms; this one comes from upstream's few form
    assert.equal(pl.t('expense.member_count', { count: 3 }), '3 członków');
    assert.equal(pl.t('expense.member_count', { count: 1 }), '1 członek');
  });

  it('should fill in values from a select branch', async () => {
    const de = await createI18n('de');
    const pt = await createI18n('pt-PT');
    assert.match(de.t('balances.expense.paid', { name: 'Ana', amount: '€5' }), /^Ana .*€5/);
    assert.match(pt.t('expense.detail.added_by', { name: 'Rui', date: '1 dez' }), /Rui/);
  });

  it('should fall back to English for strings upstream doesn’t have', async () => {
    const pt = await createI18n('pt-PT');
    assert.equal(pt.t('common.discard'), 'Discard');
    assert.equal(pt.t('account.language_system'), 'Phone language');
    // Never the raw key
    assert.notEqual(pt.t('groups.recurring'), 'groups.recurring');
  });
});
