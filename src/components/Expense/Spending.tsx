import { EmptyState } from '~/components/EmptyState';
import Router from 'next/router';
import { BarChartHorizontal, ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getCategoryLabelKey } from '~/lib/categories';
import { api } from '~/utils/api';
import { dateLocale, formatMonthDayYear } from '~/utils/i18nMessages';
import { formatSpending, spendingMonth } from '~/utils/spending';
import { Button } from '../ui/button';
import { CategoryIcon } from '../ui/categoryIcons';
import { AppDrawer } from '../ui/drawer';
import { LoadingSpinner } from '../ui/spinner';

type Props = { groupId?: number; firstExpenseAt?: Date; archived?: boolean };

export const SpendingDrawer = (props: Props) => {
  const { t } = useTranslation();
  const title = props.groupId ? t('group.statistics') : t('activity.your_share');
  return (
    <AppDrawer
      title={title}
      className="h-[85vh]"
      trigger={
        <button type="button" aria-label={title}>
          <BarChartHorizontal className="h-6 w-6" />
        </button>
      }
    >
      <Spending {...props} />
    </AppDrawer>
  );
};

const Spending = ({ groupId, firstExpenseAt, archived }: Props) => {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const [selected, setSelected] = useState<string>();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const group = api.group.getSpending.useQuery(
    { groupId: groupId ?? 0, timeZone },
    { enabled: !!groupId },
  );
  const personal = api.user.getSpending.useQuery({ timeZone }, { enabled: !groupId });
  const { data, isError, refetch, isPaused } = groupId ? group : personal;
  if (!data && (isError || isPaused))
    return (
      <EmptyState id={isPaused ? 'offline' : 'spending-error'} onAction={() => void refetch()} />
    );
  if (!data) return <LoadingSpinner className="mx-auto text-primary" />;
  const month = spendingMonth(data, selected, locale);
  if (!month)
    return (
      <EmptyState
        id="spending-new"
        onAction={
          archived
            ? undefined
            : () => void Router.push(groupId ? `/add?groupId=${groupId}` : '/add')
        }
      />
    );

  return (
    <>
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('activity.previous_month')}
          disabled={!month.previous}
          onClick={() => setSelected(month.previous)}
        >
          <ChevronLeft size={20} />
        </Button>
        <h2 className="text-lg font-semibold" aria-live="polite">
          {month.label}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('activity.next_month')}
          disabled={!month.next}
          onClick={() => setSelected(month.next)}
        >
          <ChevronRight size={20} />
        </Button>
      </div>
      {!month.currencies.length && (
        <EmptyState
          id="spending-month"
          onAction={() => setSelected(month.previous ?? month.next)}
        />
      )}
      {month.currencies.map(({ currency, total, categories }) => (
        <section key={currency} className="mt-5 tabular-nums">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h3 className="text-sm text-muted-foreground">{t('activity.by_category')}</h3>
            <span className="text-lg font-semibold">
              {currency} {total}
            </span>
          </div>
          <ul className="mt-4 space-y-4">
            {categories.map(({ category, amount, width }) => (
              <li key={category} className="flex items-center gap-3">
                <CategoryIcon category={category} className="h-5 w-5 text-muted-foreground" />
                <div className="flex-1">
                  <div className="flex justify-between gap-2">
                    <span>{t(getCategoryLabelKey(category) ?? 'categories.general')}</span>
                    <span>{amount}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-muted" aria-hidden>
                    <div className="h-full min-w-px rounded-full bg-primary" style={{ width }} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {groupId && (
        <div className="mt-8 space-y-2 text-sm text-muted-foreground">
          <div className="flex justify-between gap-2">
            <p>{t('group.total_expenses')}</p>
            <div className="text-right tabular-nums">
              {data.totals.map(({ currency, amount }) => (
                <p key={currency}>
                  {currency} {formatSpending(amount, locale)}
                </p>
              ))}
            </div>
          </div>
          {firstExpenseAt && (
            <div className="flex justify-between">
              <p>{t('group.first_expense')}</p>
              <p>{formatMonthDayYear(i18n.language, firstExpenseAt)}</p>
            </div>
          )}
        </div>
      )}
    </>
  );
};
