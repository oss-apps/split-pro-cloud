import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { type TFunction, createInstance } from 'i18next';

import { loaders } from '@/i18n/generated';
import en from '@/i18n/locales/en.json';

import { formatPayersPaid, payersActivitySentence } from './payersText';

type Catalog = { [key: string]: string | Catalog };

const merge = (a: Catalog, b: Catalog): Catalog =>
  Object.entries(b).reduce<Catalog>(
    (out, [key, value]) => ({
      ...out,
      [key]:
        'object' === typeof value && 'object' === typeof out[key]
          ? merge(out[key] as Catalog, value)
          : value,
    }),
    a,
  );

/** A language as the app loads it: upstream's translations with ours on top. */
const tFor = async (lng: string): Promise<TFunction> => {
  const instance = createInstance();
  const entry = 'en' === lng ? null : loaders[lng]!();
  await instance.init({
    lng,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    resources: {
      en: { translation: en },
      ...(entry
        ? { [lng]: { translation: merge(entry.upstream as Catalog, entry.cloud as Catalog) } }
        : {}),
    },
  });
  return instance.t;
};

const row = (userId: number, name: string, paid: number | null) => ({
  userId,
  paid,
  user: { name, email: null },
});
// Ana paid the most, then Ben, then Cy; Dee paid nothing.
const two = [row(1, 'Ana', 8_000), row(2, 'Ben', 4_000), row(3, 'Cy', 0)];
const three = [row(1, 'Ana', 5_000), row(2, 'Ben', 3_000), row(3, 'Cy', 1_000), row(4, 'Dee', 0)];
const four = [...three.slice(0, 3), row(4, 'Dee', 500)];

describe('who paid, when several people paid', () => {
  it('says nothing special for one payer', async () => {
    const t = await tFor('en');
    assert.equal(formatPayersPaid(t, [row(1, 'Ana', null), row(2, 'Ben', null)], 9, 'X'), null);
    assert.equal(payersActivitySentence([row(1, 'Ana', null)], 9), null);
  });

  it('names two payers, or the first and how many others, in English', async () => {
    const t = await tFor('en');
    assert.equal(formatPayersPaid(t, two, 9, 'EUR 120.00'), 'Ana and Ben paid EUR 120.00');
    assert.equal(formatPayersPaid(t, two, 2, 'EUR 120.00'), 'You and Ana paid EUR 120.00');
    assert.equal(formatPayersPaid(t, three, 9, 'EUR 90.00'), 'Ana and 2 others paid EUR 90.00');
    assert.equal(formatPayersPaid(t, three, 1, 'EUR 90.00'), 'You and 2 others paid EUR 90.00');

    const line = payersActivitySentence(three, 9)!;
    assert.equal(
      t(line.key, { ...line.values, expense: 'Groceries' }),
      '<b>Ana</b> and 2 others paid for <b>Groceries</b>',
    );
    const yours = payersActivitySentence(two, 1)!;
    assert.equal(
      t(yours.key, { ...yours.values, expense: 'Dinner' }),
      'You and <b>Ben</b> paid for <b>Dinner</b>',
    );
  });

  it('conjugates for you and pluralizes in Portuguese (Portugal)', async () => {
    const t = await tFor('pt-PT');
    assert.equal(formatPayersPaid(t, two, 9, 'EUR 120,00'), 'Ana e Ben pagaram EUR 120,00');
    assert.equal(formatPayersPaid(t, two, 2, 'EUR 120,00'), 'Tu e Ana pagaram EUR 120,00');
    assert.equal(
      formatPayersPaid(t, three, 9, 'EUR 90,00'),
      'Ana e mais 2 pessoas pagaram EUR 90,00',
    );
  });

  it("uses each language's plural forms (Polish few and many)", async () => {
    const t = await tFor('pl');
    assert.equal(formatPayersPaid(t, four, 9, 'X'), 'Ana i 3 inne osoby płacą X');
    const many = [...four, ...[5, 6, 7].map((id) => row(id, `P${id}`, 100))];
    assert.equal(formatPayersPaid(t, many, 9, 'X'), 'Ana i 6 innych osób płacą X');
  });

  it('has the sentences in every language', async () => {
    for (const lng of Object.keys(loaders)) {
      const t = await tFor(lng);
      for (const rows of [two, three]) {
        for (const userId of [1, 9]) {
          const text = formatPayersPaid(t, rows, userId, 'X');
          assert.ok(text && !text.includes('{{') && !text.includes('balances.'), `${lng}: ${text}`);
          const line = payersActivitySentence(rows, userId)!;
          const sentence = t(line.key, { ...line.values, expense: 'E' });
          assert.ok(!sentence.includes('{{') && !sentence.startsWith('activity.'), lng);
        }
      }
    }
  });
});
