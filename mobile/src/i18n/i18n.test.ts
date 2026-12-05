import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';

import { createInstance } from 'i18next';

import { activitySentenceKey } from '../components/activity/activitySentence';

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

/** All four "you" lines, word for word: [paid for, deleted, settled up, settled up in]. */
const YOU_LINES: Record<string, [string, string, string, string]> = {
  es: [
    'Pagaste <b>Dinner</b>',
    'Eliminaste el gasto <s>Dinner</s>',
    'Liquidaste la deuda',
    'Liquidaste la deuda en <b>Trip</b>',
  ],
  'es-AR': [
    'Pagaste <b>Dinner</b>',
    'Eliminaste el gasto <s>Dinner</s>',
    'Liquidaste',
    'Liquidaste en <b>Trip</b>',
  ],
  'es-MX': [
    'Pagaste <b>Dinner</b>',
    'Eliminaste el gasto <s>Dinner</s>',
    'Liquidaste',
    'Liquidaste en <b>Trip</b>',
  ],
  'pt-PT': [
    'Tu pagaste <b>Dinner</b>',
    'Tu eliminaste a despesa <s>Dinner</s>',
    'Tu acertaste contas',
    'Tu acertaste contas em <b>Trip</b>',
  ],
  de: [
    'Du hast <b>Dinner</b> bezahlt',
    'Du hast die Ausgabe <s>Dinner</s> gelöscht',
    'Du hast ausgeglichen',
    'Du hast in <b>Trip</b> ausgeglichen',
  ],
  fr: [
    'Tu as payé <b>Dinner</b>',
    'Tu as supprimé la dépense <s>Dinner</s>',
    'Tu as remboursé',
    'Tu as remboursé dans <b>Trip</b>',
  ],
};

describe('activity lines about you', () => {
  // The "you" sentence and the one for everyone else, as activitySentenceKey picks them
  const lines = [
    ['activity.you_paid_for', 'activity.paid_for'],
    ['activity.you_deleted', 'activity.deleted'],
    ['activity.you_settled_up', 'activity.settled_up'],
    ['activity.you_settled_up_in', 'activity.settled_up_in'],
  ] as const;
  const values = { name: 'Ana', expense: 'Dinner', group: 'Trip' };
  const textOf = (s: string) => s.replace(/<[^>]+>/g, '');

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

    it(`should have clean "you" lines in ${lng}`, async () => {
      const i18n = await createI18n(lng);
      lines.forEach(([youKey]) => {
        const marked = i18n.t(youKey, values);
        const text = textOf(marked);
        const where = `${lng} ${youKey}: ${JSON.stringify(text)}`;
        // A sentence: starts with a capital letter, no leftover single-letter stand-ins
        assert.match(text, /^\p{Lu}/u, where);
        assert.ok(!/(^|\s)[A-Z](\s|$)/.test(text), where);
        // Words don't run into the inserted names
        assert.ok(!/<\/[bs]>\p{L}|\p{L}<[bs]>/u.test(marked), where);
        // No word twice in a row, one script (Latin) only
        assert.ok(!/\b(\p{L}+)\s+\1\b/iu.test(text), where);
        assert.ok(!/(?=\p{L})\P{Script=Latin}/u.test(text), where);
      });
    });
  });

  Object.entries(YOU_LINES).forEach(([lng, expected]) => {
    it(`should say every "you" line word for word in ${lng}`, async () => {
      const i18n = await createI18n(lng);
      assert.deepEqual(
        lines.map(([youKey]) => i18n.t(youKey, values)),
        expected,
      );
    });
  });

  it('should read "Tu pagaste" in Portuguese (Portugal), as reviewed', async () => {
    const pt = await createI18n('pt-PT');
    assert.equal(pt.t('activity.you_paid_for', values), 'Tu pagaste <b>Dinner</b>');
    assert.equal(pt.t('activity.paid_for', values), '<b>Ana</b> pagou <b>Dinner</b>');
  });
});

describe('activitySentenceKey', () => {
  const ANA = 1;
  const BOB = 2;
  const paid = { splitType: 'EQUAL', paidBy: ANA, deletedBy: null, group: null };

  it('should pick the "you" sentence when the current user paid, and the name otherwise', async () => {
    assert.equal(activitySentenceKey(paid, ANA), 'activity.you_paid_for');
    assert.equal(activitySentenceKey(paid, BOB), 'activity.paid_for');
    const pt = await createI18n('pt-PT');
    const values = { name: 'Ana', expense: 'Dinner' };
    assert.equal(pt.t(activitySentenceKey(paid, ANA), values), 'Tu pagaste <b>Dinner</b>');
    assert.equal(pt.t(activitySentenceKey(paid, BOB), values), '<b>Ana</b> pagou <b>Dinner</b>');
  });

  it('should go by who deleted it, not who paid', () => {
    const deleted = { ...paid, deletedBy: BOB };
    assert.equal(activitySentenceKey(deleted, BOB), 'activity.you_deleted');
    assert.equal(activitySentenceKey(deleted, ANA), 'activity.deleted');
  });

  it('should word settlements, in a group or not', () => {
    const settled = { ...paid, splitType: 'SETTLEMENT' };
    const inGroup = { ...settled, group: { name: 'Trip' } };
    assert.equal(activitySentenceKey(settled, ANA), 'activity.you_settled_up');
    assert.equal(activitySentenceKey(settled, BOB), 'activity.settled_up');
    assert.equal(activitySentenceKey(inGroup, ANA), 'activity.you_settled_up_in');
    assert.equal(activitySentenceKey(inGroup, BOB), 'activity.settled_up_in');
  });
});
