import { type User } from '@prisma/client';
import { Check, Users } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type Participant,
  canChooseSeveralPayers,
  isPendingInvite,
  useAddExpenseStore,
} from '~/store/addStore';
import { type Payer } from '~/utils/multiPayer';
import { toInteger, toUIString } from '~/utils/numbers';
import {
  type PayerDraft,
  getPayerDraftStatus,
  getPayersDifference,
  toPayerDraft,
} from '~/utils/payerDraft';
import { cn } from '~/lib/utils';
import { UserAvatar } from '../ui/avatar';
import { AppDrawer } from '../ui/drawer';
import { Input } from '../ui/input';

const nameOf = (user: Pick<User, 'name' | 'email'>) => user.name ?? user.email ?? '';

/** The choices in the "Paid by" sheet: each participant, and several people when allowed. */
export const PaidByOptions: React.FC<{
  participants: Participant[];
  paidById: number | undefined;
  isSeveral: boolean;
  showSeveralPayers: boolean;
  onSelectPayer: (participant: Participant) => void;
  onSelectSeveral: () => void;
}> = ({ participants, paidById, isSeveral, showSeveralPayers, onSelectPayer, onSelectSeveral }) => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-6 overflow-auto">
      {participants.map((participant) => (
        <button
          type="button"
          key={participant.id}
          className="flex items-center justify-between px-2 disabled:opacity-50"
          // An invited friend can't pay until the invite returns their account.
          disabled={isPendingInvite(participant)}
          onClick={() => onSelectPayer(participant)}
        >
          <div className="flex items-center gap-1">
            <UserAvatar user={participant} size={30} />
            <p className="ml-4">{nameOf(participant)}</p>
            {isPendingInvite(participant) ? (
              <p className="ml-2 text-xs text-muted-foreground">{t('split.invite_pending')}</p>
            ) : null}
          </div>
          {!isSeveral && participant.id === paidById ? (
            <Check className="h-6 w-6 text-brand" />
          ) : null}
        </button>
      ))}
      {showSeveralPayers ? (
        <button
          type="button"
          data-testid="several-payers"
          className="flex items-center justify-between px-2"
          onClick={onSelectSeveral}
        >
          <div className="flex items-center gap-1">
            <div className="flex h-[30px] w-[30px] items-center justify-center rounded-full border">
              <Users className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="ml-4">{t('split.multiple_people')}</p>
          </div>
          {isSeveral ? <Check className="h-6 w-6 text-brand" /> : null}
        </button>
      ) : null}
    </div>
  );
};

/** One amount field per participant, and what is left to assign. */
export const PayersForm: React.FC<{
  participants: Participant[];
  currency: string;
  amountCents: number;
  draft: PayerDraft;
  onChange: (userId: number, value: string) => void;
}> = ({ participants, currency, amountCents, draft, onChange }) => {
  const { t } = useTranslation();
  const status = getPayerDraftStatus(
    amountCents,
    draft,
    participants.filter((p) => !isPendingInvite(p)).map((p) => p.id),
    currency,
  );
  const remaining = `${currency} ${toUIString(status.remainingCents)}`;

  return (
    <div className="mt-2 flex flex-col gap-6 px-2">
      <div className="text-center">
        <p className="text-sm text-muted-foreground">
          {t('split.payers_total', { amount: `${currency} ${toUIString(amountCents)}` })}
        </p>
        <p
          data-testid="payers-status"
          className={cn('mt-1', status.isExact ? 'text-foreground' : 'text-destructive')}
        >
          {0 > status.remainingCents
            ? t('split.amount_over', { amount: remaining })
            : t('split.remaining_amount', { amount: remaining })}
        </p>
      </div>
      {0 === status.payers.length ? (
        <p data-testid="no-payer" className="-mt-4 text-center text-sm text-destructive">
          {t('split.no_payer')}
        </p>
      ) : null}
      {participants.map((p) => {
        const pending = isPendingInvite(p);
        const invalid = status.invalidIds.includes(p.id);
        return (
          <div key={p.id} className="flex items-center justify-between">
            <div className="flex min-w-0 items-center gap-2">
              <UserAvatar user={p} size={30} />
              <p className="truncate">{nameOf(p)}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <p className="text-xs">{currency}</p>
              <Input
                type="text"
                inputMode="decimal"
                aria-label={nameOf(p)}
                aria-invalid={invalid}
                placeholder="0"
                disabled={pending}
                value={draft[p.id] ?? ''}
                className={cn('ml-2 w-24 text-right text-lg', invalid ? 'border-destructive' : '')}
                onChange={(e) => onChange(p.id, e.target.value)}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

/** "Paid by" in the add form: one person, or several people with what each paid. */
export const PaidBySection: React.FC<{ enableMultiPayer: boolean }> = ({ enableMultiPayer }) => {
  const { t } = useTranslation();
  const paidBy = useAddExpenseStore((s) => s.paidBy);
  const payers = useAddExpenseStore((s) => s.payers);
  const participants = useAddExpenseStore((s) => s.participants);
  const currentUser = useAddExpenseStore((s) => s.currentUser);
  const currency = useAddExpenseStore((s) => s.currency);
  const amount = useAddExpenseStore((s) => s.amount);
  const payersScreenOpen = useAddExpenseStore((s) => s.payersScreenOpen);
  const showSeveralPayers = useAddExpenseStore((s) => canChooseSeveralPayers(s, enableMultiPayer));
  const { setPaidBy, setPayers, setPayersScreenOpen } = useAddExpenseStore((s) => s.actions);

  const [paidByOpen, setPaidByOpen] = useState(false);
  const [draft, setDraft] = useState<PayerDraft>({});
  const amountCents = toInteger(amount);

  // Each time the sheet opens it starts from the payers chosen before, or empty.
  useEffect(() => {
    if (payersScreenOpen) {
      setDraft(toPayerDraft(useAddExpenseStore.getState().payers));
    }
  }, [payersScreenOpen]);

  const status = getPayerDraftStatus(
    amountCents,
    draft,
    participants.filter((p) => !isPendingInvite(p)).map((p) => p.id),
    currency,
  );

  const label = payers
    ? payers.length
      ? t('split.payers_count', { count: payers.length })
      : t('split.choose_payer')
    : (currentUser?.id === paidBy?.id ? t('split.you') : paidBy?.name ?? paidBy?.email)?.split(
        ' ',
      )[0];

  return (
    <>
      <AppDrawer
        trigger={
          <p className="overflow-hidden text-ellipsis text-nowrap px-1.5 text-[16.5px] text-brand lg:max-w-48">
            {label}
          </p>
        }
        title={t('split.paid_by')}
        className="h-[70vh]"
        open={paidByOpen}
        onOpenChange={setPaidByOpen}
      >
        <PaidByOptions
          participants={participants}
          paidById={paidBy?.id}
          isSeveral={!!payers?.length}
          showSeveralPayers={showSeveralPayers}
          onSelectPayer={(participant) => {
            setPaidBy(participant);
            setPaidByOpen(false);
          }}
          onSelectSeveral={() => {
            setPaidByOpen(false);
            setPayersScreenOpen(true);
          }}
        />
      </AppDrawer>
      <AppDrawer
        trigger={<span className="hidden" aria-hidden />}
        title={t('split.who_paid')}
        className="h-[85vh] lg:h-[70vh]"
        open={payersScreenOpen}
        onOpenChange={setPayersScreenOpen}
        leftAction={t('common.cancel')}
        actionTitle={t('split.done')}
        actionDisabled={!status.isExact}
        shouldCloseOnAction
        actionOnClick={() => {
          if (status.isExact) {
            setPayers(status.payers);
          }
        }}
      >
        <PayersForm
          participants={participants}
          currency={currency}
          amountCents={amountCents}
          draft={draft}
          onChange={(userId, value) => setDraft((current) => ({ ...current, [userId]: value }))}
        />
      </AppDrawer>
    </>
  );
};

/** Under "Paid by": the payers no longer add up to the amount, e.g. after changing it. */
export const PayersMismatch: React.FC = () => {
  const { t } = useTranslation();
  const payers = useAddExpenseStore((s) => s.payers);
  const amount = useAddExpenseStore((s) => s.amount);
  const currency = useAddExpenseStore((s) => s.currency);
  const { setPayersScreenOpen } = useAddExpenseStore((s) => s.actions);
  const amountCents = toInteger(amount);
  const difference = getPayersDifference(amountCents, payers);

  if (payers && 0 === payers.length) {
    return (
      <p data-testid="no-payer" className="mt-1 w-full text-center text-xs text-destructive">
        {t('split.no_payer')}
      </p>
    );
  }
  if (!payers || 0 === difference) {
    return null;
  }

  return (
    <button
      type="button"
      className="mt-1 w-full text-center text-xs text-destructive"
      onClick={() => setPayersScreenOpen(true)}
    >
      {t('split.payers_mismatch', {
        paid: `${currency} ${toUIString(sumPaid(payers))}`,
        total: `${currency} ${toUIString(amountCents)}`,
      })}
    </button>
  );
};

const sumPaid = (payers: Payer[]) => payers.reduce((sum, payer) => sum + payer.paid, 0);
