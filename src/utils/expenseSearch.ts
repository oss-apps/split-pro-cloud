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

/** Lowercase without accents, so "cafe" finds "Café", and no-break spaces as plain ones. */
const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[\u00A0\u202F]/g, ' ')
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

/** One way to read a number typed in the search: whole units, and how the cents start. */
export type AmountReading = { units: string; cents: string };

const decimalMarks = new Map<string, string>();

/** The decimal mark of a language, e.g. "," for de and fr, "." for en. */
const getDecimalMark = (locale: string) => {
  const cached = decimalMarks.get(locale);
  if (cached) {
    return cached;
  }
  let mark = '.';
  try {
    mark =
      new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => 'decimal' === part.type)
        ?.value ?? '.';
  } catch {
    // An unknown language reads numbers as English does
  }
  decimalMarks.set(locale, mark);
  return mark;
};

const withoutLeadingZeros = (digits: string) => digits.replace(/^0+(?=\d)/, '');

/** The longest word read as an amount, e.g. "1,000,000,000.00" with room to spare. */
export const MAX_AMOUNT_LENGTH = 32;

/** Digit groups that form a whole number: one group, or thousands all split by the same mark. */
const isWholeNumber = (groups: string[], marks: string[]) =>
  0 === marks.length ||
  (1 === new Set(marks).size &&
    /^\d{1,3}$/.test(groups[0] ?? '') &&
    groups.slice(1).every((group) => /^\d{3}$/.test(group)));

/**
 * The amounts a word of the search can mean, or none when it isn't a number. Thousands can be
 * grouped with a space, a no-break space, ",", "." or "'". The last mark starts the cents when one
 * or two digits follow it; otherwise every group after the first must have three digits, all split
 * by the same mark. Anything else is read as text only. When the language's decimal mark is
 * followed by three digits, "1.234" in English, both readings count: 1,234 and 1.23.
 */
export const parseSearchAmount = (word: string, locale = 'en'): AmountReading[] => {
  // Longer words are text: no amount is written with this many characters, and every step
  // below stays cheap however long the search is
  if (MAX_AMOUNT_LENGTH < word.length) {
    return [];
  }
  const text = word.replace(/^[-−+]/, '').replace(/[\u00A0\u202F]/g, ' ');
  // Two linear checks: only digits and marks, with at least one digit
  if (!/^[\d,.' ]+$/.test(text) || !/\d/.test(text)) {
    return [];
  }

  // "45," while the cents are still being typed
  const typingMark = /\d[.,]$/.test(text) ? text.slice(-1) : null;
  const body = typingMark ? text.slice(0, -1) : text;
  const groups = body.split(/[,.' ]/);
  const marks: string[] = body.match(/[,.' ]/g) ?? [];
  const last = groups.at(-1) ?? '';
  const lastMark = marks.at(-1);
  const whole = (digits: string[]) => withoutLeadingZeros(digits.join(''));

  // ".99" or ",99", but not ".99." or ",.99"
  if ('' === groups[0]) {
    return !typingMark &&
      2 === groups.length &&
      /^[.,]$/.test(lastMark ?? '') &&
      /^\d{1,2}$/.test(last)
      ? [{ units: '0', cents: last }]
      : [];
  }
  if (groups.some((group) => '' === group)) {
    return [];
  }
  if (typingMark) {
    return isWholeNumber(groups, marks) && !marks.includes(typingMark)
      ? [{ units: whole(groups), cents: '' }]
      : [];
  }
  if (!lastMark) {
    return [{ units: whole(groups), cents: '' }];
  }

  // "45,50", "1.200,50", "1 200,50": the last mark starts the cents
  if (/^\d{1,2}$/.test(last)) {
    const unitGroups = groups.slice(0, -1);
    const unitMarks = marks.slice(0, -1);
    return /^[.,]$/.test(lastMark) &&
      isWholeNumber(unitGroups, unitMarks) &&
      !unitMarks.includes(lastMark)
      ? [{ units: whole(unitGroups), cents: last }]
      : [];
  }

  if (!isWholeNumber(groups, marks)) {
    return [];
  }
  const grouped = { units: whole(groups), cents: '' };
  // "1.234" in English, "1,234" in German: thousands, or the decimal mark
  return 1 === marks.length && lastMark === getDecimalMark(locale)
    ? [grouped, { units: whole(groups.slice(0, -1)), cents: last.slice(0, 2) }]
    : [grouped];
};

const matchesReading = (reading: AmountReading, amount: number) => {
  const [units, cents] = (Math.abs(amount) / 100).toFixed(2).split('.');
  return units === reading.units && (cents ?? '').startsWith(reading.cents);
};

type SearchTerm = { text: string; amounts: AmountReading[] };

/** Ways to match one part of the query; each way needs all of its terms. */
type SearchClause = SearchTerm[][];

const toTerm = (text: string, locale: string): SearchTerm => ({
  text,
  amounts: parseSearchAmount(text, locale),
});

/**
 * Whether `word` continues digit groups split by spaces, as in "1 200" or "1 200,50". Checks only
 * the run's first and last words, which is enough as the run is built one word at a time.
 */
const continuesSpacedNumber = (run: string[], word: string) => {
  const first = run[0] ?? '';
  const last = run.at(-1) ?? '';
  return (
    /^[-−+]?\d{1,3}$/.test(first) &&
    (1 === run.length || /^\d{3}$/.test(last)) &&
    /^\d{3}(?:[.,]\d{0,2})?$/.test(word) &&
    // The joined words, with their spaces, stay short enough to be read as an amount
    run.length * 4 + word.length <= MAX_AMOUNT_LENGTH
  );
};

/** The longest search read, as the search box allows. */
export const MAX_SEARCH_LENGTH = 100;

/** The most search terms used; more would only make each keystroke slower. */
export const MAX_SEARCH_TERMS = 8;

/**
 * The query's terms, as typed: words, with digit groups split by spaces kept together ("1 200,50").
 * Only the first `MAX_SEARCH_LENGTH` characters count, repeated terms count once, and only the
 * first `MAX_SEARCH_TERMS` are used, so the work per expense stays small whatever is typed.
 */
export const getSearchTerms = (query: string) =>
  [
    ...new Set(
      normalize(query.slice(0, MAX_SEARCH_LENGTH))
        .split(/\s+/)
        .filter(Boolean)
        .reduce<string[][]>((runs, word) => {
          const run = runs.at(-1);
          if (run && continuesSpacedNumber(run, word)) {
            run.push(word);
          } else {
            runs.push([word]);
          }
          return runs;
        }, [])
        .map((run) => run.join(' ')),
    ),
  ].slice(0, MAX_SEARCH_TERMS);

/**
 * The query's terms, ready to match. Digit groups split by spaces are read both as one number and
 * as separate words, so "1 200,50" finds 1,200.50 and "45 120" still finds 45.00 in "Room 120".
 */
const parseQuery = (query: string, locale: string): SearchClause[] =>
  getSearchTerms(query).map((term) => {
    const words = term.split(' ');
    const separate = words.map((word) => toTerm(word, locale));
    return 1 < words.length ? [separate, [toTerm(term, locale)]] : [separate];
  });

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

const matchesQuery = (clauses: SearchClause[], text: string, amount: number) =>
  clauses.every((ways) =>
    ways.some((terms) =>
      terms.every(
        (term) =>
          text.includes(term.text) ||
          term.amounts.some((reading) => matchesReading(reading, amount)),
      ),
    ),
  );

/**
 * Whether every word of the query is found in the expense name, its category, one of `otherText`
 * (payer, group…) or its amount, with numbers read as in `locale`.
 */
export const matchesExpenseQuery = (
  expense: SearchableExpense,
  query: string,
  t: Translate,
  otherText: (string | null | undefined)[] = [],
  locale = 'en',
) => matchesQuery(parseQuery(query, locale), getSearchText(expense, t, otherText), expense.amount);

/**
 * Prepares a list for searching: each expense's text is normalized once, so a keystroke only
 * compares strings.
 */
export const createExpenseFilter = <T extends SearchableExpense>(
  expenses: T[],
  t: Translate,
  getOtherText?: (expense: T) => (string | null | undefined)[],
  locale = 'en',
) => {
  const texts = expenses.map((expense) => getSearchText(expense, t, getOtherText?.(expense)));

  return (filter: ExpenseFilter) => {
    const clauses = parseQuery(filter.query, locale);
    return expenses.filter(
      (expense, index) =>
        (null === filter.category || getFilterKey(expense) === filter.category) &&
        matchesQuery(clauses, texts[index] ?? '', expense.amount),
    );
  };
};

export const filterExpenses = <T extends SearchableExpense>(
  expenses: T[],
  filter: ExpenseFilter,
  t: Translate,
  getOtherText?: (expense: T) => (string | null | undefined)[],
  locale = 'en',
) => createExpenseFilter(expenses, t, getOtherText, locale)(filter);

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
