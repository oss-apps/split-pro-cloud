import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType } from '@prisma/client';

import english from '~/locales/en/cloud.json';
import {
  SETTLEMENTS_FILTER,
  filterExpenses,
  getFilterLabel,
  getFilterOptions,
  MAX_AMOUNT_LENGTH,
  MAX_SEARCH_LENGTH,
  MAX_SEARCH_TERMS,
  createExpenseFilter,
  getSearchTerms,
  matchesExpenseQuery,
  parseSearchAmount,
} from '~/utils/expenseSearch';

/** English as the app shows it: the key path looked up in en/cloud.json. */
const t = (key: string) =>
  key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], english) as string;

const expense = (
  name: string,
  category: string,
  amount: number,
  splitType: SplitType = SplitType.EQUAL,
) => ({ name, category, amount, splitType });

const expenses = [
  expense('Café de Flore', 'diningOut', 4550),
  expense('Weekly groceries', 'groceries', 12000),
  expense('Taxi to airport', 'taxi', 4500),
  expense('Settle up', 'general', 3000, SplitType.SETTLEMENT),
  expense('Supermarket', 'groceries', -800),
];

const names = (list: { name: string }[]) => list.map((e) => e.name);

void describe('expense search', () => {
  void it('matches the name ignoring case and accents', () => {
    assert.ok(matchesExpenseQuery(expenses[0]!, 'cafe', t));
    assert.ok(matchesExpenseQuery(expenses[0]!, 'FLORE', t));
    assert.ok(!matchesExpenseQuery(expenses[0]!, 'taxi', t));
  });

  void it('needs every word, each found in the name, category or other text', () => {
    assert.ok(matchesExpenseQuery(expenses[1]!, 'weekly groceries', t));
    assert.ok(matchesExpenseQuery(expenses[0]!, 'dining flore', t));
    assert.ok(matchesExpenseQuery(expenses[2]!, 'alice taxi', t, ['Alice', 'Trip to Rome']));
    assert.ok(matchesExpenseQuery(expenses[2]!, 'rome', t, ['Alice', 'Trip to Rome']));
    assert.ok(!matchesExpenseQuery(expenses[2]!, 'bob taxi', t, ['Alice', null, undefined]));
  });

  void it('matches typed amounts against the whole units and the cents typed', () => {
    assert.deepEqual(names(filterExpenses(expenses, { query: '45', category: null }, t)), [
      'Café de Flore',
      'Taxi to airport',
    ]);
    assert.deepEqual(names(filterExpenses(expenses, { query: '45.5', category: null }, t)), [
      'Café de Flore',
    ]);
    assert.deepEqual(names(filterExpenses(expenses, { query: '45,00', category: null }, t)), [
      'Taxi to airport',
    ]);
    assert.deepEqual(names(filterExpenses(expenses, { query: '8', category: null }, t)), [
      'Supermarket',
    ]);
  });

  void describe('amounts typed in the search', () => {
    const NBSP = '\u00A0';
    const NNBSP = '\u202F';
    // [typed, language, amounts in cents it finds, amounts in cents it doesn't]
    const cases: [string, string, number[], number[]][] = [
      ['1200', 'en', [120000, 120099], [12000, 120]],
      ['1,200', 'en', [120000], [120]],
      ['1,200', 'de', [120000, 120], [12000]],
      ['1,200', 'fr', [120000, 120], [12000]],
      ['1.200', 'en', [120000, 120], [12000]],
      ['1.200', 'de', [120000], [120]],
      ['1.200', 'fr', [120000], [120]],
      ['1 200', 'en', [120000], [120]],
      ['1 200', 'fr', [120000], [120]],
      [`1${NBSP}200`, 'en', [120000], [120]],
      [`1${NNBSP}200`, 'fr', [120000], [120]],
      ['1 200,50', 'fr', [120050], [120000, 12050]],
      [`1${NNBSP}200,50`, 'fr', [120050], [120000]],
      ['1.200,50', 'de', [120050], [120000]],
      ['1.200,50', 'en', [120050], [120000]],
      ['1,200.50', 'en', [120050], [120000]],
      ['1,200.50', 'de', [120050], [120000]],
      ["1'200.50", 'en', [120050], [120000]],
      ['45,50', 'en', [4550], [4500, 455000]],
      ['45,50', 'de', [4550], [4500]],
      ['45.5', 'en', [4550, 4559], [4500, 455000]],
      ['1,234.567', 'en', [], [123456700, 123456, 123400]],
      ['1,234.567', 'de', [], [123456700, 123456]],
      ['12,3456', 'en', [], [1234560000, 1234, 123456]],
      ['12,3456', 'de', [], [1234560000, 1234]],
      ['0,99', 'en', [99], [9900]],
      ['.99', 'en', [99], [9900]],
      ['-45', 'en', [4500, -4599], [450]],
      ['1,200,00', 'en', [], [120000]],
      ['1.200.00', 'de', [], [120000]],
      ['1,20,0', 'en', [], [120000]],
      ["1'20", 'en', [], [120, 12000]],
      ['1,234,567.89', 'en', [123456789], [123456700]],
      ['1.234.567,89', 'de', [123456789], [123456700]],
      ['1,200.', 'en', [120000], [120]],
      ['.99.', 'en', [], [99, 9900]],
      ['.99,', 'en', [], [99]],
      [',.99', 'en', [], [99]],
      ['..99', 'en', [], [99]],
      ['99..', 'en', [], [9900]],
      ['.45.50', 'en', [], [4550]],
      ['1,200..', 'en', [], [120000]],
    ];

    cases.forEach(([typed, locale, finds, misses]) => {
      void it(`"${typed}" in ${locale}`, () => {
        finds.forEach((amount) =>
          assert.ok(
            matchesExpenseQuery(expense('X', 'general', amount), typed, t, [], locale),
            `should find ${amount}`,
          ),
        );
        misses.forEach((amount) =>
          assert.ok(
            !matchesExpenseQuery(expense('X', 'general', amount), typed, t, [], locale),
            `should not find ${amount}`,
          ),
        );
      });
    });

    void it('reads malformed grouping as text, not a number', () => {
      ['1,234.567', '12,3456', '1,200,00', "1'20", '1..2', '12a', '.99.', ',.99', '.'].forEach(
        (typed) => assert.deepEqual(parseSearchAmount(typed, 'en'), [], typed),
      );
      assert.ok(matchesExpenseQuery(expense('Order 1,234.567', 'general', 100), '1,234.567', t));
    });

    void it('stays fast on very long searches', () => {
      const elapsed = (run: () => unknown) => {
        const start = performance.now();
        run();
        return performance.now() - start;
      };
      const longDigits = '1'.repeat(100_000) + 'x';
      assert.ok(elapsed(() => parseSearchAmount(longDigits)) < 50, '100k digits + "x"');
      assert.deepEqual(parseSearchAmount(longDigits), []);
      assert.ok(elapsed(() => parseSearchAmount('1,'.repeat(50_000) + 'x')) < 50, '"1," × 50k');
      const spaced = '1' + ' 000'.repeat(25_000);
      const anExpense = expense('X', 'general', 100);
      assert.ok(elapsed(() => matchesExpenseQuery(anExpense, spaced, t)) < 50, 'spaced groups');
      assert.ok(elapsed(() => matchesExpenseQuery(anExpense, longDigits, t)) < 50, 'query');
    });

    void it('uses at most 8 different terms from the first 100 characters', () => {
      assert.deepEqual(getSearchTerms('45 45 taxi TAXI 45'), ['45', 'taxi']);
      // Spaced digit groups stay one term, so repeated groups inside it aren't merged
      assert.deepEqual(getSearchTerms('1 000 000 rent'), ['1 000 000', 'rent']);
      const many = Array.from({ length: 50 }, (_, i) => `w${i}`).join(' ');
      assert.equal(getSearchTerms(many).length, MAX_SEARCH_TERMS);
      assert.deepEqual(getSearchTerms(many).slice(0, 2), ['w0', 'w1']);
      assert.deepEqual(getSearchTerms(`${'a'.repeat(MAX_SEARCH_LENGTH)} b`), [
        'a'.repeat(MAX_SEARCH_LENGTH),
      ]);
      // 100 characters of it end in a cut-off "1.23"
      assert.deepEqual(getSearchTerms('1.234 '.repeat(10_000)), ['1.234', '1.23']);
    });

    void it('filters 4,000 expenses with a worst-case 100-character search in < 50 ms', () => {
      const list = Array.from({ length: 4000 }, (_, i) =>
        expense(`Expense ${i} café`, 'groceries', 100 + ((i * 7919) % 500000)),
      );
      const filter = createExpenseFilter(list, t, () => ['Alice Example', 'Bob Example'], 'de');
      // Distinct ambiguous amounts and spaced groups: every term is read as numbers and text
      const worst = Array.from({ length: 20 }, (_, i) => `1,${String(100 + i)}`)
        .join(' ')
        .padEnd(MAX_SEARCH_LENGTH, ' 1 000')
        .slice(0, MAX_SEARCH_LENGTH);
      assert.equal(worst.length, MAX_SEARCH_LENGTH);
      assert.equal(getSearchTerms(worst).length, MAX_SEARCH_TERMS);
      filter({ query: worst, category: null }); // warm up
      const start = performance.now();
      filter({ query: worst, category: null });
      assert.ok(performance.now() - start < 50, `took ${performance.now() - start} ms`);
      // Far longer queries cost the same: only the first 100 characters count
      const huge = '4 '.repeat(10_000) + worst;
      const hugeStart = performance.now();
      filter({ query: huge, category: null });
      assert.ok(performance.now() - hugeStart < 50);
    });

    void it('reads only short words as amounts', () => {
      assert.deepEqual(parseSearchAmount('1'.repeat(MAX_AMOUNT_LENGTH)), [
        { units: '1'.repeat(MAX_AMOUNT_LENGTH), cents: '' },
      ]);
      assert.deepEqual(parseSearchAmount('1'.repeat(MAX_AMOUNT_LENGTH + 1)), []);
      // Spaced groups join while the result stays within the limit
      assert.ok(matchesExpenseQuery(expense('X', 'general', 100000000000), '1 000 000 000', t));
    });

    void it('reads both meanings when the language makes a number ambiguous', () => {
      assert.deepEqual(parseSearchAmount('1.234', 'en'), [
        { units: '1234', cents: '' },
        { units: '1', cents: '23' },
      ]);
      assert.deepEqual(parseSearchAmount('1.234', 'de'), [{ units: '1234', cents: '' }]);
      assert.deepEqual(parseSearchAmount('1,234', 'de'), [
        { units: '1234', cents: '' },
        { units: '1', cents: '23' },
      ]);
    });

    void it('keeps spaced digits as separate words too', () => {
      const room = expense('Room 120', 'general', 4500);
      assert.ok(matchesExpenseQuery(room, '45 120', t));
      assert.ok(matchesExpenseQuery(expense('X', 'general', 4512000), '45 120', t));
      assert.ok(matchesExpenseQuery(expense('Taxi', 'taxi', 4500), 'taxi 45', t));
    });
  });

  void it('filters by category, with settlements as their own filter', () => {
    assert.deepEqual(names(filterExpenses(expenses, { query: '', category: 'groceries' }, t)), [
      'Weekly groceries',
      'Supermarket',
    ]);
    assert.deepEqual(
      names(filterExpenses(expenses, { query: '', category: SETTLEMENTS_FILTER }, t)),
      ['Settle up'],
    );
    assert.deepEqual(
      names(filterExpenses(expenses, { query: 'weekly', category: 'groceries' }, t)),
      ['Weekly groceries'],
    );
    assert.equal(
      filterExpenses(expenses, { query: '  ', category: null }, t).length,
      expenses.length,
    );
  });

  void it('lists the categories found, most used first', () => {
    assert.deepEqual(getFilterOptions(expenses, t), [
      { key: 'groceries', label: 'Groceries' },
      { key: 'diningOut', label: 'Dining Out' },
      { key: SETTLEMENTS_FILTER, label: 'Settlements' },
      { key: 'taxi', label: 'Taxi' },
    ]);
  });

  void it('matches the category name in the language shown', () => {
    const portuguese = (key: string) => ('categories.diningOut' === key ? 'Jantar fora' : t(key));
    assert.ok(matchesExpenseQuery(expenses[0]!, 'jantar', portuguese));
    assert.ok(!matchesExpenseQuery(expenses[0]!, 'jantar', t));
  });

  void it('labels group categories and unknown keys', () => {
    assert.equal(getFilterLabel('food', t), 'Food & Drinks');
    assert.equal(getFilterLabel('general', t), 'General');
    assert.equal(getFilterLabel('somethingNew', t), 'somethingNew');
  });
});
