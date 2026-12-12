import { type ExpenseParticipant, type Expense, type User, SplitType } from '@prisma/client';
import { type User as NextUser } from 'next-auth';
import { isSameDay } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { formatDayMonthYear } from '~/utils/i18nMessages';
import React from 'react';
import { toSignedUIString, toUIString } from '~/utils/numbers';
import { UserAvatar } from '../ui/avatar';
import Image from 'next/image';
import { AppDrawer, Drawer, DrawerContent, DrawerTrigger } from '../ui/drawer';
import { CategoryIcons } from '../ui/categoryIcons';
import { Banknote } from 'lucide-react';
import { env } from '~/env';
import { ExpenseRecurringRule } from './RecurringRule';
import { orderPayers } from '~/utils/multiPayer';
import { translatePayersPaid } from '~/utils/payerText';
import { expenseFlows } from '~/utils/expenseFlows';

type ExpenseDetailsProps = {
  user: NextUser;
  expense: Expense & {
    expenseParticipants: Array<ExpenseParticipant & { user: User }>;
    addedByUser: User;
    paidByUser: User;
    deletedByUser: User | null;
    updatedByUser: User | null;
  };
  storagePublicUrl?: string;
};

const ExpenseDetails: React.FC<ExpenseDetailsProps> = ({ user, expense, storagePublicUrl }) => {
  const { t, i18n } = useTranslation();
  const formatDate = (date: Date) => formatDayMonthYear(i18n.language, date);
  const youPaid = expense.paidBy === user.id;
  const isSettlement = SplitType.SETTLEMENT === expense.splitType;
  const amountText = `${expense.currency} ${toSignedUIString(expense.amount)}`;
  // Several people paid: name them, then list what each paid.
  const payersPaid = translatePayersPaid(t, expense.expenseParticipants, user.id, amountText);
  const payers = payersPaid ? orderPayers(expense.expenseParticipants) : [];
  // Who owes the current user and whom they owe, because of this expense: what their balances
  // with each person moved by.
  // Old one-payer expenses can lack the payer's own row
  const people = new Map([
    [expense.paidBy, expense.paidByUser],
    ...expense.expenseParticipants.map((p) => [p.userId, p.user] as const),
  ]);
  const yourDebts = isSettlement
    ? []
    : expenseFlows(expense).filter(
        (flow) => 0 < flow.amount && (flow.from === user.id || flow.to === user.id),
      );

  const CategoryIcon = CategoryIcons[expense.category] ?? Banknote;

  return (
    <div className="">
      <div className="mb-6 flex flex-col items-center gap-3 px-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <div className="rounded-2xl bg-secondary p-3 text-xl">
            <CategoryIcon className="text-muted-foreground" size={24} />
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <p className="text-lg font-medium">{expense.name}</p>
            <p className="text-4xl font-bold tracking-tight">
              {expense.currency} {toSignedUIString(expense.amount ?? 0)}
            </p>
            {!isSameDay(expense.expenseDate, expense.createdAt) ? (
              <p className="text-sm text-muted-foreground">{formatDate(expense.expenseDate)}</p>
            ) : null}
            {expense.updatedByUser ? (
              <p className=" text-sm text-muted-foreground">
                {t('expense.edited_by', {
                  name: expense.updatedByUser?.name ?? expense.updatedByUser?.email,
                  date: formatDate(expense.updatedAt),
                })}
              </p>
            ) : null}
            {expense.deletedByUser ? (
              <p className=" text-sm text-negative">
                {t('expense.deleted_by', {
                  name: expense.deletedByUser.name ?? expense.addedByUser.email,
                  date: formatDate(expense.deletedAt ?? expense.createdAt),
                })}
              </p>
            ) : (
              <p className=" text-sm text-muted-foreground">
                {t('expense.added_by', {
                  name: expense.addedByUser.name ?? expense.addedByUser.email,
                  date: formatDate(expense.createdAt),
                })}
              </p>
            )}
            {expense.source ? (
              <p className="text-xs text-muted-foreground" data-testid="expense-source">
                {'oauth' === expense.source && expense.sourceName
                  ? t('expense.added_via_app', { name: expense.sourceName })
                  : t('expense.added_via_api')}
              </p>
            ) : null}
            {expense.recurringId ? <ExpenseRecurringRule ruleId={expense.recurringId} /> : null}
          </div>
        </div>
        <div>
          {expense.fileKey ? (
            <AppDrawer
              trigger={
                <Image
                  src={`${storagePublicUrl}/${expense.fileKey}`}
                  alt={t('expense.receipt_alt')}
                  width={56}
                  height={56}
                  data-loaded="false"
                  onLoad={(event) => {
                    event.currentTarget.setAttribute('data-loaded', 'true');
                  }}
                  className=" h-14 w-14 rounded-md object-cover object-center data-[loaded=false]:animate-pulse data-[loaded=false]:bg-muted"
                />
              }
              leftAction={t('common.close')}
              title={t('expense.receipt_title')}
              className="h-[98vh]"
            >
              <div className="mb-8 overflow-scroll">
                <Image
                  src={`${storagePublicUrl}/${expense.fileKey}`}
                  width={300}
                  height={800}
                  alt={t('expense.receipt_alt')}
                  data-loaded="false"
                  onLoad={(event) => {
                    event.currentTarget.setAttribute('data-loaded', 'true');
                  }}
                  className="h-full w-full rounded-2xl object-cover data-[loaded=false]:animate-pulse data-[loaded=false]:bg-muted"
                />
              </div>
            </AppDrawer>
          ) : null}
        </div>
      </div>
      <div className="mx-4 mt-6 flex items-center gap-3 rounded-2xl border bg-card px-4 py-3 dark:border-transparent dark:bg-secondary lg:mx-6">
        <UserAvatar user={expense.paidByUser} size={35} />
        <p>
          {payersPaid ??
            (youPaid
              ? t('expense.you_paid', { amount: amountText })
              : t('expense.user_paid', {
                  name: expense.paidByUser.name ?? expense.paidByUser.email,
                  amount: amountText,
                }))}
        </p>
      </div>
      {payers.length ? (
        <div
          className="mx-4 mt-2 flex flex-col divide-y divide-border rounded-2xl border bg-card px-4 dark:border-transparent dark:bg-secondary lg:mx-6 [&>*]:py-3"
          data-testid="payers"
        >
          {payers.map((p) => {
            const paid = `${expense.currency} ${toSignedUIString(p.paid ?? 0)}`;
            return (
              <div key={p.userId} className="flex items-center gap-2 text-sm">
                <UserAvatar user={p.user} size={25} />
                <p>
                  {user.id === p.userId
                    ? t('expense.you_paid', { amount: paid })
                    : t('expense.user_paid', {
                        name: p.user.name ?? p.user.email,
                        amount: paid,
                      })}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
      {isSettlement ? null : (
        <p className="mx-4 mb-1 mt-6 px-2 text-sm text-muted-foreground lg:mx-6">
          {t(`expense.split_types.${expense.splitType as Exclude<SplitType, 'SETTLEMENT'>}`)}
        </p>
      )}
      <div className="mx-4 mt-2 flex flex-col divide-y divide-border rounded-2xl border bg-card px-4 dark:border-transparent dark:bg-secondary lg:mx-6 [&>*]:py-3">
        {expense.expenseParticipants.map((p) =>
          isSettlement ? (
            p.userId === expense.paidBy ? null : (
              <div key={p.userId} className="flex items-center gap-2 text-sm text-muted-foreground">
                <UserAvatar user={p.user} size={25} />
                <p>
                  {user.id === p.userId
                    ? t('expense.you_received', {
                        amount: `${expense.currency} ${toUIString(expense.amount)}`,
                      })
                    : t('expense.user_received', {
                        name: p.user.name ?? p.user.email,
                        amount: `${expense.currency} ${toUIString(expense.amount)}`,
                      })}
                </p>
              </div>
            )
          ) : (
            <ParticipantShare
              key={p.userId}
              participant={p}
              // What they owe: what they paid (all of it for the only payer) minus their amount.
              share={(p.paid ?? (expense.paidBy === p.userId ? expense.amount ?? 0 : 0)) - p.amount}
              isYou={user.id === p.userId}
              currency={expense.currency}
            />
          ),
        )}
      </div>
      {yourDebts.length ? (
        <div
          className="mx-4 mt-6 flex flex-col divide-y divide-border rounded-2xl border bg-card px-4 dark:border-transparent dark:bg-secondary lg:mx-6 [&>*]:py-3"
          data-testid="your-debts"
        >
          {yourDebts.map((flow) => {
            const owesYou = flow.to === user.id;
            const other = people.get(owesYou ? flow.from : flow.to);
            const values = {
              friend: other?.name ?? other?.email ?? '',
              amount: `${expense.currency} ${toUIString(flow.amount)}`,
            };
            return (
              <div
                key={`${flow.from}-${flow.to}`}
                className={`flex items-center gap-2 text-sm ${owesYou ? 'text-positive' : 'text-negative'}`}
              >
                {other ? <UserAvatar user={other} size={25} /> : null}
                <p>
                  {owesYou
                    ? t('expense.friend_owes_you', values)
                    : t('expense.you_owe_friend', values)}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

/** One person's share of the expense: a plain amount, not good or bad for anyone. */
const ParticipantShare: React.FC<{
  participant: ExpenseParticipant & { user: User };
  share: number;
  isYou: boolean;
  currency: string;
}> = ({ participant, share, isYou, currency }) => {
  const { t } = useTranslation();

  return (
    <div className="flex items-center gap-3 text-[15px]">
      <UserAvatar user={participant.user} size={28} />
      <p className="flex-1">
        {isYou ? t('expense_search.you') : participant.user.name ?? participant.user.email}
      </p>
      <p className="tabular-nums">
        {currency} {toSignedUIString(share)}
      </p>
    </div>
  );
};

export default ExpenseDetails;
