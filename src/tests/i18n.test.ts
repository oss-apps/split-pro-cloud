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
import { I18nextProvider, Trans, useTranslation } from 'react-i18next';

import upstreamConfig from '../../scripts/i18n/upstream.json';
import { ActivitySentence } from '~/components/Activity/ActivitySentence';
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

/** Stands in for fetch: `respond` gets the URL and the abort signal. */
const stubFetch = (respond: (url: string, signal?: AbortSignal) => Promise<Response>) => {
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    respond(String(input), init?.signal ?? undefined)) as typeof fetch;
};

/** The generated catalog the URL asks for, as a response. */
const catalogResponse = (url: string) =>
  new Response(readFileSync(path.join(ROOT, 'public', url), 'utf8'), { status: 200 });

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

  void it('says who owes whom correctly (receivable vs lent)', async () => {
    const pt = await createI18n('pt-PT');
    const de = await createI18n('de');
    const pl = await createI18n('pl');
    assert.equal(pt.t('balances.you_get'), 'Tens a receber');
    assert.equal(pt.t('share.lent'), 'Emprestaste');
    assert.equal(pt.t('balances.you_owe'), 'Tu deves');
    assert.equal(pt.t('auth.sign_in_failed'), 'Falha ao iniciar sessão. Tenta novamente.');
    assert.equal(de.t('balances.you_get'), 'Du bekommst');
    assert.equal(de.t('share.lent'), 'Du hast verliehen');
    assert.equal(pl.t('share.lent'), 'Pożyczyłeś(-aś)');
  });

  void it('formats English dates in the browser locale, others in the chosen language', async () => {
    const { dateLocale } = await import('~/utils/i18nMessages');
    assert.equal(dateLocale('en'), undefined);
    assert.equal(dateLocale('pt-PT'), 'pt-PT');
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
    assert.equal(pt.t('activity.paid_for', { actor: 'other' }), '<name/> pagou <expense/>');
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

/** The activity line for "you paid for Dinner" in each language: the verb agrees with "you". */
const YOU_PAID_FOR: Record<string, string> = {
  en: 'You paid for Dinner',
  'pt-PT': 'Tu pagaste Dinner',
  'pt-BR': 'Você pagou Dinner',
  es: 'Pagaste Dinner',
  'es-AR': 'Pagaste Dinner',
  'es-MX': 'Pagaste Dinner',
  fr: 'Tu as payé Dinner',
  it: 'Hai pagato Dinner',
  de: 'Du hast Dinner bezahlt',
  nl: 'Je hebt Dinner betaald',
  sv: 'Du betalade Dinner',
  id: 'Anda membayar Dinner',
  cs: 'Zaplatili jste Dinner',
  pl: 'Zapłaciłeś(-aś) za Dinner',
  hu: 'Kifizetted ezt: Dinner',
};

/** All four "you" lines, word for word: [paid for, deleted, settled up, settled up in]. */
const YOU_LINES: Record<string, [string, string, string, string]> = {
  es: [
    'Pagaste Dinner',
    'Eliminaste el gasto Dinner',
    'Liquidaste la deuda',
    'Liquidaste la deuda en Trip',
  ],
  'es-AR': ['Pagaste Dinner', 'Eliminaste el gasto Dinner', 'Liquidaste', 'Liquidaste en Trip'],
  'es-MX': ['Pagaste Dinner', 'Eliminaste el gasto Dinner', 'Liquidaste', 'Liquidaste en Trip'],
  'pt-PT': [
    'Tu pagaste Dinner',
    'Tu eliminaste a despesa Dinner',
    'Tu acertaste contas',
    'Tu acertaste contas em Trip',
  ],
  de: [
    'Du hast Dinner bezahlt',
    'Du hast die Ausgabe Dinner gelöscht',
    'Du hast ausgeglichen',
    'Du hast in Trip ausgeglichen',
  ],
  fr: [
    'Tu as payé Dinner',
    'Tu as supprimé la dépense Dinner',
    'Tu as remboursé',
    'Tu as remboursé dans Trip',
  ],
};

const ACTIVITY_KEYS = [
  'activity.paid_for',
  'activity.deleted_expense',
  'activity.settled_up',
  'activity.settled_up_in',
] as const;

/** Renders an activity line's message with stand-in components. */
const renderActivity = (i18n: I18n, i18nKey: string, actor: 'you' | 'other') =>
  renderToString(
    createElement(Trans, {
      i18n,
      t: i18n.t,
      i18nKey,
      values: { actor },
      components: {
        name: createElement('b', null, 'Ana'),
        expense: createElement('i', null, 'Dinner'),
        group: createElement('i', null, 'Trip'),
      },
    }),
  );

const textOf = (html: string) => html.replace(/<[^>]+>/g, '');

void describe('activity lines about you', () => {
  void it('has a "you" sentence for every language', () => {
    assert.deepEqual(Object.keys(YOU_PAID_FOR).sort(), [...upstreamConfig.languages].sort());
  });

  ['en', ...LANGUAGES].forEach((lng) => {
    void it(`conjugates for you in ${lng}, and names everyone else`, async () => {
      const i18n = await createI18n(lng);
      ACTIVITY_KEYS.forEach((key) => {
        const you = renderActivity(i18n, key, 'you');
        const other = renderActivity(i18n, key, 'other');
        // Your line is its own sentence: no name slot filled with "You" before a 3rd-person verb
        assert.ok(!you.includes('Ana'), `${lng} ${key} (you): ${you}`);
        assert.ok(!/<\/?name|<\/?expense|<\/?group|\{/.test(you), `${lng} ${key} (you): ${you}`);
        assert.ok(other.includes('<b>Ana</b>'), `${lng} ${key} (other): ${other}`);
        assert.notEqual(you, other.replace('<b>Ana</b>', ''), `${lng} ${key}`);
        if (key.endsWith('settled_up_in')) {
          assert.ok(you.includes('<i>Trip</i>'), `${lng} ${key} (you): ${you}`);
        } else if (!key.endsWith('settled_up')) {
          assert.ok(you.includes('<i>Dinner</i>'), `${lng} ${key} (you): ${you}`);
        }
      });
      assert.equal(textOf(renderActivity(i18n, 'activity.paid_for', 'you')), YOU_PAID_FOR[lng]);
    });

    void it(`has clean "you" lines in ${lng}`, async () => {
      const i18n = await createI18n(lng);
      ACTIVITY_KEYS.forEach((key) => {
        const html = renderActivity(i18n, key, 'you');
        const text = textOf(html);
        const where = `${lng} ${key}: ${JSON.stringify(text)}`;
        // A sentence: starts with a capital letter, no leftover single-letter stand-ins
        assert.match(text, /^\p{Lu}/u, where);
        assert.ok(!/(^|\s)[A-Z](\s|$)/.test(text), where);
        // Words don't run into the inserted names
        assert.ok(!/<\/i>\p{L}|\p{L}<i>/u.test(html), where);
        // No word twice in a row, one script (Latin) only
        assert.ok(!/\b(\p{L}+)\s+\1\b/iu.test(text), where);
        assert.ok(!/(?=\p{L})\P{Script=Latin}/u.test(text), where);
      });
    });
  });

  Object.entries(YOU_LINES).forEach(([lng, lines]) => {
    void it(`says every "you" line word for word in ${lng}`, async () => {
      const i18n = await createI18n(lng);
      assert.deepEqual(
        ACTIVITY_KEYS.map((key) => textOf(renderActivity(i18n, key, 'you'))),
        lines,
      );
    });
  });

  void it('reads "Tu pagaste" in Portuguese (Portugal), as reviewed', async () => {
    const pt = await createI18n('pt-PT');
    assert.equal(renderActivity(pt, 'activity.paid_for', 'you'), 'Tu pagaste <i>Dinner</i>');
    assert.equal(
      renderActivity(pt, 'activity.paid_for', 'other'),
      '<b>Ana</b> pagou <i>Dinner</i>',
    );
  });
});

void describe('ActivitySentence', () => {
  const ana = { id: 1, name: 'Ana', email: null };
  const bob = { id: 2, name: 'Bob', email: null };
  const base = {
    name: 'Dinner',
    splitType: 'EQUAL' as const,
    paidBy: ana.id,
    deletedBy: null,
    paidByUser: ana,
    deletedByUser: null,
    group: null,
  };
  type Expense = Parameters<typeof ActivitySentence>[0]['expense'];
  const render = async (lng: string, expense: Expense, userId: number) => {
    const i18n = await createI18n(lng);
    return textOf(
      renderToString(
        createElement(
          I18nextProvider,
          { i18n },
          createElement(ActivitySentence, { expense, userId }),
        ),
      ),
    );
  };

  void it('uses the "you" sentence when the current user paid, and the name otherwise', async () => {
    assert.equal(await render('pt-PT', base, ana.id), 'Tu pagaste Dinner');
    assert.equal(await render('pt-PT', base, bob.id), 'Ana pagou Dinner');
    assert.equal(await render('es', base, ana.id), 'Pagaste Dinner');
    assert.equal(await render('es', base, bob.id), 'Ana pagó Dinner');
    assert.equal(await render('en', base, ana.id), 'You paid for Dinner');
    assert.equal(await render('en', base, bob.id), 'Ana paid for Dinner');
  });

  void it('goes by who deleted it, not who paid', async () => {
    const deleted = { ...base, deletedBy: bob.id, deletedByUser: bob };
    assert.equal(await render('es', deleted, bob.id), 'Eliminaste el gasto Dinner');
    assert.equal(await render('es', deleted, ana.id), 'Bob eliminó el gasto Dinner');
    assert.equal(await render('pt-PT', deleted, bob.id), 'Tu eliminaste a despesa Dinner');
  });

  void it('words settlements, in a group or not', async () => {
    const settled = { ...base, splitType: 'SETTLEMENT' as const };
    const inGroup = { ...settled, group: { name: 'Trip' } };
    assert.equal(await render('pt-PT', settled, ana.id), 'Tu acertaste contas');
    assert.equal(await render('pt-PT', settled, bob.id), 'Ana acertou contas');
    assert.equal(await render('de', inGroup, ana.id), 'Du hast in Trip ausgeglichen');
    assert.equal(await render('de', inGroup, bob.id), 'Ana hat in Trip ausgeglichen');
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
    const {
      default: i18n,
      getPreferredLanguage,
      getSavedLanguage,
      setLanguageSetting,
    } = await import('~/utils/i18n');
    stubFetch((url) => Promise.resolve(catalogResponse(url)));
    store.clear();
    assert.equal(getPreferredLanguage(), 'pt-PT');

    await setLanguageSetting('de');
    assert.equal(store.get('splitpro-language'), 'de');
    assert.equal(getPreferredLanguage(), 'de');
    assert.equal(i18n.t('nav.groups'), 'Gruppen');

    await setLanguageSetting('browser');
    assert.equal(getSavedLanguage(), null);
    assert.equal(getPreferredLanguage(), 'pt-PT');
    assert.equal(i18n.language, 'pt-PT');

    store.set('splitpro-language', 'xx');
    assert.equal(getSavedLanguage(), null);
    await i18n.changeLanguage('en');
  });

  void it('stays in English when the catalog is slow, then never blocks', async () => {
    const { default: i18n, applyLanguage } = await import('~/utils/i18n');
    await i18n.changeLanguage('en');
    // Answers after 500 ms, but gives up when aborted
    stubFetch(
      (url, signal) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(catalogResponse(url)), 500);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          });
        }),
    );
    const started = Date.now();
    assert.equal(await applyLanguage('fr', 50), false);
    assert.ok(Date.now() - started < 400, 'gave up at the timeout');
    assert.equal(i18n.language, 'en');
    assert.equal(i18n.t('nav.groups'), 'Groups');
  });

  void it('stays in English when the catalog fails', async () => {
    const { default: i18n, applyLanguage } = await import('~/utils/i18n');
    await i18n.changeLanguage('en');
    stubFetch(() => Promise.reject(new Error('offline')));
    assert.equal(await applyLanguage('it'), false);
    stubFetch(() => Promise.resolve(new Response('nope', { status: 500 })));
    assert.equal(await applyLanguage('it'), false);
    assert.equal(i18n.language, 'en');
  });

  void it('switches once the catalog arrives', async () => {
    const { default: i18n, applyLanguage } = await import('~/utils/i18n');
    stubFetch((url) => Promise.resolve(catalogResponse(url)));
    assert.equal(await applyLanguage('pt-PT'), true);
    assert.equal(i18n.t('balances.you_get'), 'Tens a receber');
    await i18n.changeLanguage('en');
  });

  void it('renders English at once on the server and the client, so hydration matches', async () => {
    const { useAppLanguage } = await import('~/utils/i18n');
    store.set('splitpro-language', 'pt-PT');
    const Probe = () => {
      useAppLanguage();
      const { t } = useTranslation();
      return createElement('p', null, t('nav.balances'));
    };
    // Nothing waits: English renders straight away; the saved language is applied after mount
    assert.equal(renderToString(createElement(Probe)), '<p>Balances</p>');
  });
});
