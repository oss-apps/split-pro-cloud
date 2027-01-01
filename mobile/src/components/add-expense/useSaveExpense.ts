import { type Expense } from '@prisma/client';
import * as Crypto from 'expo-crypto';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { MAX_AMOUNT_CENTS, isAmountWithinLimit, toUIString } from '~/utils/numbers';
import { fromDbDate } from '~/utils/recurrence';
import { InvalidExpenseError, SETTLEMENT_PARTIES_MESSAGE } from '~/utils/splits';

import { toast } from '@/components/ui';
import { useCurrentUser } from '@/components/expense/useCurrentUser';
import { useToastAfterClose } from '@/components/ui/useToastAfterClose';
import { translateScheduleDate } from '@/i18n/shared';
import { api } from '@/lib/api';
import { showMessage } from '@/lib/dialogs';
import { canReview, reviewPrompt } from '@/lib/storeReview';
import { usePaneNavigation } from '@/components/twoPane/paneNavigation';
import { type SubmitGuard, getErrorMessage, runGuarded } from '@/lib/submitGuard';
import { useSubmitGuard } from '@/lib/useSubmitGuard';
import {
  NO_PAYER_MESSAGE,
  getExpenseToSave,
  getRecurrenceToSave,
  getSaveKey,
  useAddExpenseStore,
} from '@/store/addExpenseStore';
import { useRecentCurrencies } from '@/store/recentCurrencies';

import { offerPushAfterExpense } from './offerPush';
import { type SaveProblem, getSaveProblem } from './saveValidation';
import { getDeviceTimeZone } from './timeZone';

type FocusableField = Exclude<Extract<SaveProblem, { field: string }>['field'], 'payers'>;

/**
 * Saves the form with `group.addOrEditExpense` or `user.addOrEditExpense`, like the web's
 * `addExpense`, then refreshes what shows expenses and balances and closes the form, calling
 * `beforeClose` first. Save is always tappable: when something is missing it explains what in an
 * alert, then calls `onFocusField` with the field to fix.
 */
const saveGuards = new Set<SubmitGuard>();

/**
 * Whether an add or edit form is saving (or closing after saving). Such a form isn't moved when
 * the window changes between one and two panes: it closes on its own when the save is done.
 */
export const isSavingExpense = () => [...saveGuards].some((guard) => guard.busy);

export const useSaveExpense = (
  expenseId: string | undefined,
  beforeClose?: () => void,
  onFocusField?: (field: FocusableField) => void,
) => {
  const { t } = useTranslation();
  const userId = useCurrentUser()?.id;
  const utils = api.useUtils();
  const pane = usePaneNavigation();
  const afterClose = useToastAfterClose();
  const userMutation = api.user.addOrEditExpense.useMutation();
  const groupMutation = api.group.addOrEditExpense.useMutation();
  const rememberCurrency = useRecentCurrencies((s) => s.remember);
  const submitGuard = useSubmitGuard();
  useEffect(() => {
    saveGuards.add(submitGuard);
    return () => {
      saveGuards.delete(submitGuard);
    };
  }, [submitGuard]);

  const amount = useAddExpenseStore((s) => s.amount);

  const isSaving = userMutation.isLoading || groupMutation.isLoading;
  const isAmountTooLarge = !isAmountWithinLimit(amount);

  const getProblemMessage = (problem: SaveProblem) => {
    switch (problem.reason) {
      case 'no_participants':
        return t('expense.validation.no_participants');
      case 'no_amount':
        return t('expense.validation.no_amount');
      case 'amount_too_large':
        return t('expense.amount_too_large', { max: toUIString(MAX_AMOUNT_CENTS) });
      case 'no_description':
        return t('expense.validation.no_description');
      case 'receipt_uploading':
        return t('expense.validation.receipt_uploading');
      case 'invite_pending':
        return t('expense.validation.invite_pending');
      case 'nobody_in_split':
        return t('expense.validation.nobody_in_split');
      case 'split_mismatch':
        return t('expense.validation.split_mismatch');
      case 'no_payer':
        return t('expense.validation.no_payer');
      case 'payers_mismatch':
        return t('expense.validation.payers_mismatch');
      case 'settlement_parties':
        // The server's message, as the app showed it before when the save was refused.
        return SETTLEMENT_PARTIES_MESSAGE;
    }
  };

  const showProblem = (problem: SaveProblem) => {
    const field = 'field' in problem ? problem.field : undefined;
    showMessage(t('common.cant_save'), getProblemMessage(problem), t('common.ok'), () => {
      if (!field) {
        return;
      }

      if ('split' === field) {
        useAddExpenseStore.getState().actions.setSplitScreenOpen(true);
        return;
      }

      if ('payers' === field) {
        useAddExpenseStore.getState().actions.setPayersScreenOpen(true);
        return;
      }

      onFocusField?.(field);
    });
  };

  const close = (scheduledFor?: Date | null) => {
    Promise.all([
      utils.user.invalidate(),
      utils.group.invalidate(),
      utils.recurring.invalidate(),
    ]).catch(console.error);
    // One that starts repeating later isn't in any list or balance yet: say when it will be.
    const message = scheduledFor
      ? t('expense.next_on', { date: translateScheduleDate(fromDbDate(scheduledFor)) })
      : expenseId
        ? t('expense.updated')
        : t('expense.added');
    afterClose(() => toast.success(message));
    beforeClose?.();
    pane.close();

    if (!expenseId) {
      offerPushAfterExpense(t).catch(console.warn);
    }
  };

  const submit = async () => {
    const state = useAddExpenseStore.getState();
    const { group, paidBy, splitType, fileKey, currency } = state;
    const problem = getSaveProblem(state);
    if (problem) {
      showProblem(problem);
      return false;
    }

    if (!paidBy) {
      return false;
    }

    // Who paid what and everyone's amounts, checked like the server checks them (with several
    // payers, each person's share is the one shown on the split screen).
    let toSave: ReturnType<typeof getExpenseToSave>;
    try {
      toSave = getExpenseToSave(state);
    } catch (error) {
      if (error instanceof InvalidExpenseError) {
        const messages: Record<string, string> = {
          [NO_PAYER_MESSAGE]: t('expense.validation.no_payer'),
          'Paid amounts must add up to the expense amount': t('expense.validation.payers_mismatch'),
          'The split does not add up to the expense amount': t('expense.validation.split_mismatch'),
        };
        showMessage(
          t('common.cant_save'),
          messages[error.message] ?? error.message,
          t('common.ok'),
        );
        return false;
      }
      throw error;
    }

    rememberCurrency(currency);

    const draft = {
      expenseId,
      name: state.description,
      currency,
      amount: state.amount,
      splitType,
      ...toSave,
      category: state.category,
      fileKey,
      expenseDate: state.expenseDate,
      recurrence: getRecurrenceToSave(state, getDeviceTimeZone()),
    };

    // Tapping Save again after an error (e.g. the reply was lost) saves a new expense once.
    const input = {
      ...draft,
      clientKey: expenseId
        ? undefined
        : getSaveKey({ ...draft, groupId: group?.id }, () => Crypto.randomUUID()),
    };

    const saved = group
      ? await groupMutation.mutateAsync({ ...input, groupId: group.id })
      : await userMutation.mutateAsync(input);

    const { scheduled, occurrenceDate }: Partial<Expense> = saved;
    close(scheduled ? occurrenceDate : null);
    if (canReview && userId && !expenseId && !scheduled) {
      void reviewPrompt.record(userId, 'SETTLEMENT' === splitType ? 'settle' : 'expense');
    }
    return true;
  };

  // Guarded so a second tap before the next render is ignored. Any failure, from preparing the
  // input to closing the form, shows the error and makes Save work again.
  const save = () =>
    void runGuarded(submitGuard, submit, (error) =>
      toast.error(getErrorMessage(error, t('common.something_went_wrong'))),
    );

  return { save, isSaving, isAmountTooLarge };
};
