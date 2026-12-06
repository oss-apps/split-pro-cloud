import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SplitType } from '@prisma/client';

import english from '~/locales/en/cloud.json';
import {
  SETTLEMENTS_FILTER,
  filterExpenses,
  getFilterLabel,
  getFilterOptions,
  matchesExpenseQuery,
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

  void it('matches amounts typed with thousands grouped by either mark', () => {
    const rent = expense('Rent', 'rent', 120000);
    const deposit = expense('Deposit', 'rent', 120050);
    ['1200', '1,200', '1.200', '1,200.', '1200.00', '1,200.00', '1.200,00'].forEach((term) =>
      assert.ok(matchesExpenseQuery(rent, term, t), term),
    );
    ['1,200.50', '1.200,50', '1200,5', '1,200.5'].forEach((term) =>
      assert.ok(matchesExpenseQuery(deposit, term, t), term),
    );
    ['1,2', '12,00', '1,200,00', '1.200.00', '1,20,0'].forEach((term) =>
      assert.ok(!matchesExpenseQuery(rent, term, t), term),
    );
    assert.ok(matchesExpenseQuery(expense('Big', 'rent', 123456789), '1,234,567.89', t));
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
