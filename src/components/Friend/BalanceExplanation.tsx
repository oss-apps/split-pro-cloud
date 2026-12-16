import { ChevronRight, Loader2 } from 'lucide-react';
import Link from 'next/link';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, type RouterInputs, type RouterOutputs } from '~/utils/api';
import { explanationMoney } from '~/utils/explanation';
import { UserAvatar } from '../ui/avatar';
import { AppDrawer } from '../ui/drawer';

type Input = RouterInputs['user']['getBalanceExplanation'];
type Total = RouterOutputs['user']['getBalanceExplanation']['totals'][number];
const color = (amount: bigint) =>
  amount > 0n ? 'text-positive' : amount < 0n ? 'text-negative' : 'text-muted-foreground';

const CurrencyCard = ({ total, input }: { total: Total; input: Input }) => {
  const { t } = useTranslation();
  const { currency, pairs, amount } = total;
  const summary = input.friendId
    ? t(amount < 0n ? 'explanation.owe' : 'explanation.owed', {
        name: pairs[0]?.name ?? t('explanation.deleted'),
      })
    : !amount
      ? t('nav.balances')
      : t(amount < 0n ? 'explanation.group_owe' : 'explanation.group_owed');
  return (
    <section className="rounded-2xl bg-muted/50 p-4 text-[15px]">
      <div className="mb-2 flex items-center gap-2">
        {input.friendId && pairs[0] && (
          <>
            <UserAvatar user={{ id: input.friendId, image: pairs[0].image }} size={32} />
            <span className="min-w-0 break-words font-semibold">
              {pairs[0].name ?? t('explanation.deleted')}
            </span>
          </>
        )}
        <span className="ml-auto text-xs font-semibold text-muted-foreground">{currency}</span>
      </div>
      {pairs.map((pair) => {
        const name = pair.name ?? t('explanation.deleted');
        return (
          <div key={pair.friendId}>
            {!input.friendId && (
              <div className="flex items-center gap-2 py-2 font-semibold">
                <UserAvatar user={{ id: pair.friendId, image: pair.image }} size={28} />
                <span className="min-w-0 flex-1 break-words">{name}</span>
                <span className={color(pair.amount)}>
                  {explanationMoney(pair.amount, currency, true)}
                </span>
              </div>
            )}
            {pair.lines.map((line) => {
              const label = (
                <>
                  <span className="min-w-0 flex-1 break-words">
                    {t(`explanation.${line.kind}`, { name })}
                  </span>
                  <span className={`font-medium tabular-nums ${color(line.amount)}`}>
                    {explanationMoney(line.amount, currency, true)}
                  </span>
                </>
              );
              const row = 'flex min-h-12 items-center gap-2 py-2';
              if (!line.entries.length)
                return (
                  <div key={line.kind} className={`${row} pr-6`}>
                    {label}
                  </div>
                );
              return (
                <details key={line.kind} className="group">
                  <summary
                    className={`${row} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
                  >
                    {label}
                    <ChevronRight className="h-4 w-4 text-muted-foreground group-open:rotate-90" />
                  </summary>
                  <div className="overflow-hidden rounded-xl bg-background">
                    {line.entries.map((entry) => (
                      <Link
                        key={entry.id}
                        className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted"
                        href={
                          input.groupId && 'allocation' !== line.kind
                            ? `/groups/${input.groupId}/expenses/${entry.id}`
                            : `/balances/${pair.friendId}/expenses/${entry.id}`
                        }
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate">{entry.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {entry.expenseDate.toLocaleDateString()}
                          </p>
                        </div>
                        <span className="tabular-nums">
                          {explanationMoney(entry.amount, currency, true)}
                        </span>
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </Link>
                    ))}
                  </div>
                </details>
              );
            })}
          </div>
        );
      })}
      <div className="mt-3 flex items-center justify-between gap-2 font-semibold">
        <span className="min-w-0 break-words">{summary}</span>
        <span className={`text-xl tabular-nums ${color(amount)}`}>
          {explanationMoney(amount, currency)}
        </span>
      </div>
    </section>
  );
};

export const BalanceExplanation = ({
  children,
  className,
  ...input
}: Input & {
  children: React.ReactNode;
  className?: string;
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const query = api.user.getBalanceExplanation.useQuery(input, { enabled: open, staleTime: 0 });
  return (
    <AppDrawer
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button type="button" className={className} title={t('explanation.title')}>
          {children}
        </button>
      }
      title={t('explanation.title')}
      className="max-h-[85dvh] rounded-t-3xl"
      actionTitle={t('split.done')}
      shouldCloseOnAction
    >
      <div className="space-y-3 pb-4">
        {query.isLoading ? (
          <Loader2 className="mx-auto animate-spin" />
        ) : query.isError ? (
          <button onClick={() => void query.refetch()}>{t('common.try_again')}</button>
        ) : (
          <>
            {query.data.group && <p className="text-center font-medium">{query.data.group}</p>}
            {query.data.simplified && (
              <p className="text-sm text-muted-foreground">{t('explanation.simplified')}</p>
            )}
            {!query.data.totals.length && <p>{t('balances.settled_up')}</p>}
            {query.data.totals.map((total) => (
              <CurrencyCard key={total.currency} input={input} total={total} />
            ))}
          </>
        )}
      </div>
    </AppDrawer>
  );
};
