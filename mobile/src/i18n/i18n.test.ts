import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';

import { createInstance } from 'i18next';

import { LANGUAGES, loaders } from './generated';
import { matchLanguage } from './languages';
import en from './locales/en.json';

type Catalog = { [key: string]: string | Catalog };

const flatten = (obj: object, prefix = ''): Record<string, string> =>
  Object.entries(obj).reduce<Record<string, string>>((out, [key, value]) => {
    if (value && 'object' === typeof value) {
      return { ...out, ...flatten(value as object, `${prefix}${key}.`) };
    }
    return { ...out, [`${prefix}${key}`]: String(value) };
  }, {});

const unflatten = (flat: Record<string, string>) =>
  Object.entries(flat).reduce<Catalog>((out, [key, value]) => {
    const parts = key.split('.');
    let node = out;
    parts.slice(0, -1).forEach((part) => {
      node = (node[part] ??= {}) as Catalog;
    });
    node[parts.at(-1)!] = value;
    return out;
  }, {});

const english = flatten(en);
const PLURAL = /_(zero|one|two|few|many|other)$/;
const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

/** A language as the app loads it: upstream's translations with ours on top. */
const catalogOf = (lng: string) => {
  const entry = loaders[lng]!();
  return { ...flatten(entry.upstream), ...flatten(entry.cloud) };
};

const createI18n = async (lng: string) => {
  const instance = createInstance();
  await instance.init({
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: {
      en: { translation: en },
      ...('en' === lng ? {} : { [lng]: { translation: unflatten(catalogOf(lng)) } }),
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

describe('catalogs', () => {
  it('should offer Portuguese (Portugal) and German, with catalogs per language', () => {
    const codes = LANGUAGES.map((l) => l.code);
    assert.ok(codes.includes('pt-PT'));
    assert.ok(codes.includes('de'));
    assert.deepEqual(Object.keys(loaders).sort(), codes.filter((c) => 'en' !== c).sort());
  });

  it('should have every English key in every language, with its own plural forms', () => {
    Object.keys(loaders).forEach((lng) => {
      const catalog = catalogOf(lng);
      const categories = new Intl.PluralRules(lng).resolvedOptions().pluralCategories;
      const missing = Object.keys(english).flatMap((key) => {
        if (!PLURAL.test(key)) {
          return undefined === catalog[key] ? [key] : [];
        }
        const base = key.replace(PLURAL, '');
        return categories
          .map((category) => `${base}_${category}`)
          .filter((form) => undefined === catalog[form]);
      });
      assert.deepEqual([...new Set(missing)], [], lng);
    });
  });

  it('should only use English keys, with the same placeholders and tags', () => {
    Object.keys(loaders).forEach((lng) => {
      Object.entries(catalogOf(lng)).forEach(([key, text]) => {
        const englishText = english[key] ?? english[key.replace(PLURAL, '_other')];
        assert.ok(undefined !== englishText, `${lng}: ${key} isn't in en.json`);
        const want = placeholders(englishText).filter((p) => !PLURAL.test(key) || 'count' !== p);
        const got = placeholders(text).filter((p) => !PLURAL.test(key) || 'count' !== p);
        assert.deepEqual(got, want, `${lng}: ${key}`);
        const tags = (s: string) => [...s.matchAll(/<\/?\w+>/g)].map((m) => m[0]).sort();
        assert.deepEqual(tags(text), tags(englishText), `${lng}: ${key} tags`);
      });
    });
  });

  it('should be up to date with upstream, the map and our translations', () => {
    // Fails with the list of missing keys or stale files when they need generating again
    execFileSync('node', [path.join(__dirname, '../../../scripts/i18n/generate.mjs'), '--check'], {
      stdio: 'pipe',
    });
  });
});

describe('translations at runtime', () => {
  it('should translate into Portuguese (Portugal) and German', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    assert.equal(pt.t('tabs.balances'), 'Saldos');
    assert.equal(pt.t('common.discard'), 'Descartar');
    assert.equal(pt.t('account.language_system'), 'Idioma do telemóvel');
    assert.equal(de.t('tabs.groups'), 'Gruppen');
    assert.equal(de.t('balances.empty_title'), 'Noch keine Salden');
  });

  it('should apply each language’s plural rules', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    const pl = await createI18n('pl');
    assert.equal(pt.t('expense.member_count', { count: 1 }), '1 membro');
    assert.equal(pt.t('expense.member_count', { count: 3 }), '3 membros');
    assert.equal(pt.t('groups.members_added', { count: 2 }), '2 membros adicionados');
    assert.equal(de.t('expense.member_count', { count: 1 }), '1 Mitglied');
    assert.equal(de.t('expense.member_count', { count: 4 }), '4 Mitglieder');
    assert.equal(pl.t('groups.share_count', { count: 3 }), '3 udziały');
    assert.equal(pl.t('groups.share_count', { count: 5 }), '5 udziałów');
  });

  it('should fill in values from a select branch', async () => {
    const de = await createI18n('de');
    const pt = await createI18n('pt-PT');
    assert.match(de.t('balances.expense.paid', { name: 'Ana', amount: '€5' }), /^Ana .*€5/);
    assert.match(pt.t('expense.detail.added_by', { name: 'Rui', date: '1 dez' }), /Rui/);
  });

  it('should keep English as it is', async () => {
    const en = await createI18n('en');
    assert.equal(en.t('balances.you_get'), 'You get');
    assert.equal(en.t('account.sign_out'), 'Sign out');
  });

  it('should say who owes whom correctly (receivable vs lent)', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    assert.equal(pt.t('balances.you_get_short'), 'tens a receber');
    assert.equal(pt.t('balances.expense.you_lent'), 'Emprestaste');
    assert.equal(pt.t('activity.you_lent', { amount: '€5' }), 'Emprestaste €5');
    assert.equal(pt.t('auth.sign_in_failed'), 'Falha ao iniciar sessão. Tenta novamente.');
    assert.equal(de.t('balances.you_get'), 'Du bekommst');
  });
});

/** "You paid for Dinner" in each language: the verb agrees with "you". */
const YOU_PAID_FOR: Record<string, string> = {
  en: 'You paid for <b>Dinner</b>',
  'pt-PT': 'Tu pagaste <b>Dinner</b>',
  'pt-BR': 'Você pagou <b>Dinner</b>',
  es: 'Pagaste <b>Dinner</b>',
  'es-AR': 'Pagaste <b>Dinner</b>',
  'es-MX': 'Pagaste <b>Dinner</b>',
  fr: 'Tu as payé <b>Dinner</b>',
  it: 'Hai pagato <b>Dinner</b>',
  de: 'Du hast <b>Dinner</b> bezahlt',
  nl: 'Je hebt <b>Dinner</b> betaald',
  sv: 'Du betalade <b>Dinner</b>',
  id: 'Anda membayar <b>Dinner</b>',
  cs: 'Zaplatili jste <b>Dinner</b>',
  pl: 'Zapłaciłeś(-aś) za <b>Dinner</b>',
  hu: 'Kifizetted ezt: <b>Dinner</b>',
};

describe('activity lines about you', () => {
  // What src/components/activity/ActivityItem.tsx picks when the actor is you, and otherwise
  const lines = [
    ['activity.you_paid_for', 'activity.paid_for'],
    ['activity.you_deleted', 'activity.deleted'],
    ['activity.you_settled_up', 'activity.settled_up'],
    ['activity.you_settled_up_in', 'activity.settled_up_in'],
  ] as const;
  const values = { name: 'Ana', expense: 'Dinner', group: 'Trip' };

  it('should have a "you" sentence for every language', () => {
    assert.deepEqual(Object.keys(YOU_PAID_FOR).sort(), LANGUAGES.map((l) => l.code).sort());
  });

  ['en', ...Object.keys(loaders)].forEach((lng) => {
    it(`should conjugate for you in ${lng}, and name everyone else`, async () => {
      const i18n = await createI18n(lng);
      const own = 'en' === lng ? flatten(en) : catalogOf(lng);
      lines.forEach(([youKey, otherKey]) => {
        // The language has its own "you" sentence, not English's
        assert.ok(undefined !== own[youKey], `${lng}: ${youKey} missing`);
        const you = i18n.t(youKey, values);
        const other = i18n.t(otherKey, values);
        assert.ok(!you.includes('Ana') && !you.includes('{{'), `${lng} ${youKey}: ${you}`);
        assert.ok(other.includes('<b>Ana</b>'), `${lng} ${otherKey}: ${other}`);
        assert.notEqual(you, other.replace('<b>Ana</b>', ''), `${lng} ${youKey}`);
      });
      assert.equal(i18n.t('activity.you_paid_for', values), YOU_PAID_FOR[lng]);
    });
  });

  it('should read "Tu pagaste" in Portuguese (Portugal), as reviewed', async () => {
    const pt = await createI18n('pt-PT');
    assert.equal(pt.t('activity.you_paid_for', values), 'Tu pagaste <b>Dinner</b>');
    assert.equal(pt.t('activity.paid_for', values), '<b>Ana</b> pagou <b>Dinner</b>');
    assert.equal(pt.t('activity.you_deleted', values), 'Tu eliminaste a despesa <s>Dinner</s>');
    assert.equal(pt.t('activity.you_settled_up', values), 'Tu acertaste contas');
    assert.equal(pt.t('activity.you_settled_up_in', values), 'Tu acertaste contas em <b>Trip</b>');
  });
});
