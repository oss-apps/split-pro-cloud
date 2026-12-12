import React, { startTransition, useCallback, useMemo, useRef, useState } from 'react';
import { SearchIcon, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '~/lib/utils';
import { Input } from '~/components/ui/input';
import { Button } from '~/components/ui/button';
import {
  MAX_SEARCH_LENGTH,
  type ExpenseFilter,
  type SearchableExpense,
  createExpenseFilter,
  getFilterOptions,
} from '~/utils/expenseSearch';

/**
 * Search and category filter state for an expense list, kept on the page while it is open.
 * Pass a stable `expenses` array and `getOtherText` (useMemo/useCallback): the search text is
 * rebuilt when either changes.
 */
export const useExpenseSearch = <T extends SearchableExpense>(
  expenses: T[] | undefined,
  getOtherText?: (expense: T) => (string | null | undefined)[],
) => {
  const { t, i18n } = useTranslation();
  // Numbers in the search are read as in the language shown ("1.234" is 1,234 in German)
  const locale = i18n.language;
  // The filter the list shows. The search box updates it in a transition, so a long list
  // re-renders in the background while typing stays instant.
  const [filter, setFilter] = useState<ExpenseFilter>({ query: '', category: null });
  // Changing it remounts the search box, emptying its own text and chip
  const [resetKey, setResetKey] = useState(0);

  const options = useMemo(() => getFilterOptions(expenses ?? [], t), [expenses, t]);
  // Built once per list and language; each search then only compares strings
  const applyFilter = useMemo(
    () => (expenses ? createExpenseFilter(expenses, t, getOtherText, locale) : undefined),
    [expenses, t, getOtherText, locale],
  );
  const filtered = useMemo(() => applyFilter?.(filter), [applyFilter, filter]);

  const clear = useCallback(() => {
    setFilter({ query: '', category: null });
    setResetKey((key) => key + 1);
  }, []);

  return {
    filter,
    setFilter,
    clear,
    resetKey,
    options,
    filtered,
    isFiltering: '' !== filter.query.trim() || null !== filter.category,
  };
};

/**
 * The search box and category chips. They keep their own state, so typing re-renders only them;
 * the list gets each change through `onChange` in a transition.
 */
export const ExpenseSearch: React.FC<{
  onChange: (filter: ExpenseFilter) => void;
  options: { key: string; label: string }[];
  className?: string;
}> = ({ onChange, options, className }) => {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<ExpenseFilter>({ query: '', category: null });
  const inputRef = useRef<HTMLInputElement>(null);

  const update = (next: ExpenseFilter) => {
    setFilter(next);
    startTransition(() => onChange(next));
  };

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="search"
          inputMode="search"
          maxLength={MAX_SEARCH_LENGTH}
          placeholder={t('expense_search.placeholder')}
          aria-label={t('expense_search.placeholder')}
          value={filter.query}
          onChange={(e) => update({ ...filter, query: e.target.value })}
          className="h-9 pl-9 pr-11 text-base [&::-webkit-search-cancel-button]:hidden"
        />
        {filter.query ? (
          <button
            type="button"
            aria-label={t('expense_search.clear')}
            onClick={() => {
              update({ ...filter, query: '' });
              inputRef.current?.focus();
            }}
            className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {1 < options.length ? (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {options.map((option) => {
            const isSelected = option.key === filter.category;
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => update({ ...filter, category: isSelected ? null : option.key })}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1 text-xs',
                  isSelected
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'text-muted-foreground',
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

export const NoMatchingExpenses: React.FC<{ onClear: () => void }> = ({ onClear }) => {
  const { t } = useTranslation();
  return (
    <div className="mt-10 flex flex-col items-center gap-2 text-sm text-muted-foreground">
      {t('expense_search.no_matches')}
      <Button size="sm" variant="secondary" onClick={onClear}>
        {t('expense_search.clear')}
      </Button>
    </div>
  );
};
