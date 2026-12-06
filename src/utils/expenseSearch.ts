import { SplitType } from '@prisma/client';
import { getCategoryLabelKey } from '~/lib/categories';

/** The category filter that keeps only settlements. No stored category has this key. */
export const SETTLEMENTS_FILTER = 'settlements';

export type ExpenseFilter = {
  query: string;
  /** A category key, `SETTLEMENTS_FILTER`, or null for everything. */
  category: string | null;
};

export type SearchableExpense = {
  name: string;
  category: string;
  amount: number;
  splitType: SplitType;
};

/** Lowercase without accents, so "cafe" finds "Café". */
const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** The filter key of an expense: its category, or `SETTLEMENTS_FILTER` for a settlement. */
export const getFilterKey = (expense: SearchableExpense) =>
  expense.splitType === SplitType.SETTLEMENT ? SETTLEMENTS_FILTER : expense.category;

/** Translates a message key, e.g. i18next's `t`. */
export type Translate = (key: string) => string;

/** The name shown for a filter key, e.g. "Dining Out" for `diningOut`. */
export const getFilterLabel = (key: string, t: Translate) => {
  if (SETTLEMENTS_FILTER === key) {
    return t('expense_search.settlements');
  }
  const labelKey = getCategoryLabelKey(key);
  return labelKey ? t(labelKey) : key;
};

/**
 * Whether a number typed in the search matches an amount in cents, whatever its sign. "45" matches
 * 45.00 to 45.99, "45.5" matches 45.50 to 45.59 and "45,50" matches 45.50. Thousands may be
 * grouped with either mark: "1,200", "1.200" and "1200" all match 1,200.xx, and "1,200.50" or
 * "1.200,50" match 1,200.50. A mark followed by exactly three digits groups thousands.
 */
const matchesAmount = (term: string, amount: number) => {
  const match = /^(\d{1,3}(?:([.,])\d{3})+|\d+)(?:([.,])(\d{0,2}))?$/.exec(term);
  // The same mark can't both group thousands and start the cents ("1,200,50")
  if (!match || (match[2] && match[2] === match[3])) {
    return false;
  }

  const typedUnits = (match[1] ?? '').replace(/[.,]/g, '');
  const [units, cents] = (Math.abs(amount) / 100).toFixed(2).split('.');
  return units === String(Number(typedUnits)) && (cents ?? '').startsWith(match[4] ?? '');
};

const getSearchTerms = (query: string) => normalize(query).split(/\s+/).filter(Boolean);

/** The text a query is matched against: the name, the category and `otherText`, normalized. */
const getSearchText = (
  expense: SearchableExpense,
  t: Translate,
  otherText: (string | null | undefined)[] = [],
) =>
  normalize(
    [expense.name, getFilterLabel(getFilterKey(expense), t), ...otherText]
      .filter(Boolean)
      .join('\n'),
  );

const matchesTerms = (terms: string[], text: string, amount: number) =>
  terms.every((term) => text.includes(term) || matchesAmount(term, amount));

/**
 * Whether every word of the query is found in the expense name, its category, one of `otherText`
 * (payer, group…) or its amount.
 */
export const matchesExpenseQuery = (
  expense: SearchableExpense,
  query: string,
  t: Translate,
  otherText: (string | null | undefined)[] = [],
) => matchesTerms(getSearchTerms(query), getSearchText(expense, t, otherText), expense.amount);

/**
 * Prepares a list for searching: each expense's text is normalized once, so a keystroke only
 * compares strings.
 */
export const createExpenseFilter = <T extends SearchableExpense>(
  expenses: T[],
  t: Translate,
  getOtherText?: (expense: T) => (string | null | undefined)[],
) => {
  const texts = expenses.map((expense) => getSearchText(expense, t, getOtherText?.(expense)));

  return (filter: ExpenseFilter) => {
    const terms = getSearchTerms(filter.query);
    return expenses.filter(
      (expense, index) =>
        (null === filter.category || getFilterKey(expense) === filter.category) &&
        matchesTerms(terms, texts[index] ?? '', expense.amount),
    );
  };
};

export const filterExpenses = <T extends SearchableExpense>(
  expenses: T[],
  filter: ExpenseFilter,
  t: Translate,
  getOtherText?: (expense: T) => (string | null | undefined)[],
) => createExpenseFilter(expenses, t, getOtherText)(filter);

/** The filter keys found in a list, most used first, for the category chips. */
export const getFilterOptions = (expenses: SearchableExpense[], t: Translate) => {
  const counts = new Map<string, number>();
  for (const expense of expenses) {
    const key = getFilterKey(expense);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort(([keyA, countA], [keyB, countB]) => countB - countA || keyA.localeCompare(keyB))
    .map(([key]) => ({ key, label: getFilterLabel(key, t) }));
};
