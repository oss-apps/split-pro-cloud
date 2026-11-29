import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { IntlMessageFormat } from 'intl-messageformat';
import i18next, { type i18n as I18n } from 'i18next';
// @ts-expect-error The CommonJS entry ships an ambient module declaration instead of its own types.
import ICUModule from 'i18next-icu/cjs';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { useTranslation } from 'react-i18next';

import upstreamConfig from '../../scripts/i18n/upstream.json';
import { matchLanguage, parseLanguageTag } from '~/utils/languageMatch';

const ROOT = process.cwd();

// window.localStorage and navigator for the code that picks and saves the language
const store = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  },
});
Object.defineProperty(globalThis, 'navigator', {
  value: { languages: ['pt-PT', 'en'], language: 'pt-PT' },
  configurable: true,
});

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

const english = flatten(readJson('src/locales/en/cloud.json'));
const LANGUAGES = upstreamConfig.languages.filter((lng) => 'en' !== lng);

/** An i18next set up like the app's, with a language's generated catalog loaded up front. */
const createI18n = async (lng: string): Promise<I18n> => {
  const ICU = ((ICUModule as { default?: unknown }).default ?? ICUModule) as never;
  const instance = i18next.createInstance();
  await instance.use(ICU).init({
    lng,
    fallbackLng: 'en',
    returnEmptyString: false,
    interpolation: { escapeValue: false },
    resources: {
      en: { translation: readJson('src/locales/en/cloud.json') },
      ...('en' === lng
        ? {}
        : { [lng]: { translation: readJson(`public/locales/${lng}/web.json`) } }),
    },
  });
  return instance;
};

void describe('translation catalogs', () => {
  void it('ships a generated catalog for every language in the picker', async () => {
    const { SUPPORTED_LANGUAGES } = await import('~/utils/i18n');
    assert.deepEqual(
      SUPPORTED_LANGUAGES.map((l) => l.code).sort(),
      [...upstreamConfig.languages].sort(),
    );
    LANGUAGES.forEach((lng) => {
      assert.ok(existsSync(path.join(ROOT, `public/locales/${lng}/web.json`)), lng);
    });
    assert.ok(LANGUAGES.includes('pt-PT'));
    assert.ok(LANGUAGES.includes('de'));
  });

  void it('has every key the code uses in English, so no raw key ever shows', () => {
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
  });

  void it('is complete in every language and up to date (scripts/i18n/generate.mjs --check)', () => {
    // Fails with the list of missing keys, placeholder mismatches or stale files
    execFileSync('node', ['scripts/i18n/generate.mjs', '--check'], { cwd: ROOT, stdio: 'pipe' });
  });

  void it('has messages that format in every language', () => {
    // A value for whatever variable a message uses
    const values = new Proxy({}, { has: () => true, get: () => 2 }) as Record<string, number>;
    LANGUAGES.forEach((lng) => {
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

  void it("keeps main's English wording", () => {
    assert.equal(english['balances.you_get'], 'You get');
    assert.equal(english['balances.you_get_short'], 'you get');
    assert.equal(english['account.star_github'], 'Star us on Github');
    assert.equal(english['feedback.drawer_title'], 'Submit a feedback');
    assert.equal(english['feedback.submitted'], 'Feedback submitted');
    assert.equal(english['notifications.remind_later'], 'Remind later');
    assert.equal(english['app_download.download_app'], 'Download App');
    assert.equal(english['delete_account.title'], 'Delete your SplitPro account?');
  });
});

void describe('i18n runtime', () => {
  void it('translates into Portuguese (Portugal) and German', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    assert.equal(pt.t('nav.balances'), 'Saldos');
    assert.equal(pt.t('settle.settle_up'), 'Acertar contas');
    assert.equal(de.t('nav.groups'), 'Gruppen');
    assert.equal(pt.t('expense.user_paid', { name: 'Ana', amount: 'EUR 5' }), 'Ana pagou EUR 5');
  });

  void it('applies ICU plural rules per language', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    const pl = await createI18n('pl');
    assert.equal(pt.t('group.share_count', { count: 1 }), '1 quota');
    assert.equal(pt.t('group.share_count', { count: 3 }), '3 quotas');
    assert.equal(de.t('import.members', { count: 1 }), '1 Mitglied');
    assert.equal(de.t('import.members', { count: 4 }), '4 Mitglieder');
    assert.equal(pl.t('group.share_count', { count: 3 }), '3 udziały');
    assert.equal(pl.t('group.share_count', { count: 5 }), '5 udziałów');
  });

  void it('renders component placeholders for <Trans>', async () => {
    const pt = await createI18n('pt-PT');
    assert.equal(pt.t('activity.paid_for'), '<name/> pagou <expense/>');
  });

  void it('keeps English with the old wording and ordinals', async () => {
    const en = await createI18n('en');
    assert.equal(en.t('recurrence.every_month_on', { day: 22 }), 'Every month on the 22nd');
    assert.equal(en.t('import.members', { count: 1 }), '1 members');
    assert.equal(
      en.t('add.default_split_added_equal', { names: 'Ana', count: 1 }),
      "Ana isn't in the default split yet and is included equally.",
    );
  });
});

void describe('language choice', () => {
  void it('matches browser languages, with the right Portuguese and Spanish', () => {
    const codes = upstreamConfig.languages;
    const match = (...tags: string[]) => matchLanguage(tags.map(parseLanguageTag), codes);
    assert.equal(match('pt-PT'), 'pt-PT');
    assert.equal(match('pt'), 'pt-BR');
    assert.equal(match('pt-BR'), 'pt-BR');
    assert.equal(match('es-AR'), 'es-AR');
    assert.equal(match('es-CO'), 'es');
    assert.equal(match('de-CH'), 'de');
    assert.equal(match('ja', 'fr-CA'), 'fr');
    assert.equal(match('ja'), undefined);
  });

  void it('follows the browser until a language is picked, and saves the pick', async () => {
    const { getPreferredLanguage, getSavedLanguage, setLanguageSetting } = await import(
      '~/utils/i18n'
    );
    store.clear();
    assert.equal(getPreferredLanguage(), 'pt-PT');

    // Only fetching the catalog fails in node; the choice is saved either way
    await setLanguageSetting('de').catch(() => undefined);
    assert.equal(store.get('splitpro-language'), 'de');
    assert.equal(getPreferredLanguage(), 'de');

    await setLanguageSetting('browser').catch(() => undefined);
    assert.equal(getSavedLanguage(), null);
    assert.equal(getPreferredLanguage(), 'pt-PT');

    store.set('splitpro-language', 'xx');
    assert.equal(getSavedLanguage(), null);
  });

  void it('renders English first on the server and the client, so hydration matches', async () => {
    const { useAppLanguage } = await import('~/utils/i18n');
    store.set('splitpro-language', 'pt-PT');
    const Probe = () => {
      const ready = useAppLanguage();
      const { t } = useTranslation();
      return createElement('p', null, `${String(ready)} ${t('nav.balances')}`);
    };
    // The saved language is only applied after mount
    assert.equal(renderToString(createElement(Probe)), '<p>false Balances</p>');
  });
});
