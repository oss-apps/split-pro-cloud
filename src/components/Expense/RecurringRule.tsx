import { EmptyState } from '~/components/EmptyState';
import Router from 'next/router';
import { RecurringStatus } from '@prisma/client';
import { Pause, Play, Repeat, Trash2 } from 'lucide-react';
import React from 'react';
import { toast } from 'sonner';

import { type RouterOutputs, api } from '~/utils/api';
import { toSignedUIString } from '~/utils/numbers';
import { type TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { fromDbDate } from '~/utils/recurrence';
import { translateSchedule, translateScheduleDate } from '~/utils/i18nMessages';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../ui/alert-dialog';
import { Button } from '../ui/button';

type RuleView = RouterOutputs['recurring']['getRule'];

const getStatusLine = (t: TFunction, language: string, rule: RuleView) => {
  if (RecurringStatus.ACTIVE === rule.status) {
    return t('recurrence.next_on', {
      date: translateScheduleDate(language, fromDbDate(rule.nextOccurrenceDate)),
    });
  }
  const isPaused = RecurringStatus.PAUSED === rule.status;
  const status = isPaused ? t('recurrence.paused') : t('recurrence.stopped');
  if (!rule.statusReason) {
    return status;
  }
  // E.g. "Paused by Sam" says it all. The reason comes from the server, in English.
  return rule.statusReason.startsWith(isPaused ? 'Paused' : 'Stopped')
    ? rule.statusReason
    : t('recurrence.status_reason', { status, reason: rule.statusReason });
};

/** How an expense repeats, and pausing, resuming or stopping it for people in it. */
export const RecurringRule: React.FC<{ rule: RuleView; showExpense?: boolean }> = ({
  rule,
  showExpense,
}) => {
  const { t, i18n } = useTranslation();
  const utils = api.useUtils();
  const setPausedMutation = api.recurring.setPaused.useMutation();
  const deleteMutation = api.recurring.delete.useMutation();
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  const onChanged = async () => {
    await Promise.all([
      utils.recurring.invalidate(),
      utils.group.invalidate(),
      utils.user.invalidate(),
    ]);
  };

  const setPaused = (paused: boolean) =>
    setPausedMutation.mutate(
      { ruleId: rule.id, paused },
      {
        onSuccess: () => {
          toast.success(paused ? t('recurrence.paused') : t('recurrence.resumed'));
          onChanged().catch(console.error);
        },
        onError: (error) => toast.error(error.message),
      },
    );

  const onDelete = () =>
    deleteMutation.mutate(
      { ruleId: rule.id },
      {
        onSuccess: () => {
          setConfirmOpen(false);
          toast.success(t('recurrence.stopped_repeating'));
          onChanged().catch(console.error);
        },
        onError: (error) => toast.error(error.message),
      },
    );

  const isStopped = RecurringStatus.STOPPED === rule.status;

  return (
    <div className="flex flex-col gap-1" data-testid="recurring-rule">
      {showExpense && rule.latest ? (
        <p className="truncate">
          {rule.latest.name}{' '}
          <span className="text-sm text-muted-foreground">
            {rule.latest.currency} {toSignedUIString(rule.latest.amount)}
          </span>
        </p>
      ) : null}
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Repeat className="h-4 w-4 shrink-0 text-brand" />
        {translateSchedule(t, i18n.language, rule.frequency, fromDbDate(rule.startDate))}
      </p>
      <p
        className={`text-sm ${RecurringStatus.ACTIVE === rule.status ? 'text-muted-foreground' : 'text-negative'}`}
      >
        {getStatusLine(t, i18n.language, rule)}
      </p>
      {rule.canManage && !isStopped ? (
        <div className="flex items-center gap-4">
          <Button
            variant="ghost"
            size="sm"
            className="justify-start px-0 text-brand"
            loading={setPausedMutation.isLoading}
            onClick={() => setPaused(RecurringStatus.ACTIVE === rule.status)}
          >
            {RecurringStatus.ACTIVE === rule.status ? (
              <>
                <Pause className="mr-1 h-4 w-4" /> {t('recurrence.pause')}
              </>
            ) : (
              <>
                <Play className="mr-1 h-4 w-4" /> {t('recurrence.resume')}
              </>
            )}
          </Button>
          <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
            <AlertDialogTrigger asChild>
              <Button variant="ghost" size="sm" className="justify-start px-0 text-destructive">
                <Trash2 className="mr-1 h-4 w-4" /> {t('recurrence.stop_repeating')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="max-w-xs rounded-lg">
              <AlertDialogHeader>
                <AlertDialogTitle>{t('recurrence.stop_title')}</AlertDialogTitle>
                <AlertDialogDescription>{t('recurrence.stop_description')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={onDelete}
                  loading={deleteMutation.isLoading}
                >
                  {t('recurrence.stop_repeating')}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      ) : null}
    </div>
  );
};

/** The schedule of the expense's series, on its detail page. */
export const ExpenseRecurringRule: React.FC<{ ruleId: number }> = ({ ruleId }) => {
  const ruleQuery = api.recurring.getRule.useQuery({ ruleId }, { retry: false });
  return ruleQuery.data ? <RecurringRule rule={ruleQuery.data} /> : null;
};

/** The group's recurring expenses, in its settings. */
export const GroupRecurringRules: React.FC<{ groupId: number; archived: boolean }> = ({
  groupId,
  archived,
}) => {
  const { t } = useTranslation();
  const rulesQuery = api.recurring.getGroupRules.useQuery({ groupId });
  const rules = rulesQuery.data ?? [];

  return (
    <div className="mt-8">
      <p className="font-semibold">{t('recurrence.group_title')}</p>
      {rules.length ? (
        <div className="mt-2 flex flex-col gap-5">
          {rules.map((rule) => (
            <RecurringRule key={rule.id} rule={rule} showExpense />
          ))}
        </div>
      ) : rulesQuery.isLoading ? (
        '…'
      ) : rulesQuery.isError ? (
        <EmptyState
          id={rulesQuery.isPaused ? 'offline' : 'group-expenses-error'}
          onAction={() => void rulesQuery.refetch()}
        />
      ) : (
        <EmptyState
          compact
          id="group-recurring"
          onAction={archived ? undefined : () => void Router.push(`/add?groupId=${groupId}`)}
        />
      )}
    </div>
  );
};
