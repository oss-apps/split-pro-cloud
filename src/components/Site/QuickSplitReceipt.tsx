import { useRouter } from 'next/router';
import { useId, useState } from 'react';
import { cn } from '~/lib/utils';
import { api } from '~/utils/api';
import { ACTION_CLASS, KEY_CLASS, SiteLink } from './blocks';
import { QUICK_SPLIT_PATH } from './constants';
import { RECEIPT_NAMES, formatCents, parseReceiptTotal, splitReceipt } from './receipt';

const PEOPLE_OPTIONS = [2, 3, 4, 5] as const;
// Currencies in cents, so the receipt's two decimals are right for each of them
const CURRENCIES = ['USD', 'EUR', 'GBP', 'AUD', 'CAD', 'INR', 'SGD', 'CHF'] as const;

// The torn bottom edge: 40 teeth, 7px deep.
const TORN_EDGE = `polygon(0 0,100% 0,${Array.from({ length: 41 }, (_, i) => {
  const x = 100 - i * 2.5;
  return `${x}% ${0 === i % 2 ? '100%' : 'calc(100% - 7px)'}`;
}).join(',')})`;

/** `value`, or `fallback` when it's empty. */
const orElse = (value: string | undefined, fallback: string) => (value ? value : fallback);

const FIELD_CLASS =
  'h-11 w-full rounded-lg border border-ink/20 bg-sheet px-3 text-base text-ink outline-none focus-visible:border-ink os-dark:bg-[#323534]';

/**
 * A bill split on the spot: the app's own equal split, printed on a receipt, and saved as a real
 * quick split (one expense with these exact shares) when the visitor shares it.
 */
export const QuickSplitReceipt: React.FC<{ intro: React.ReactNode }> = ({ intro }) => {
  const id = useId();
  const router = useRouter();
  const utils = api.useContext();
  const [title, setTitle] = useState('Dinner');
  const [total, setTotal] = useState('100.00');
  const [currency, setCurrency] = useState<string>('USD');
  const [names, setNames] = useState<string[]>([...RECEIPT_NAMES]);
  const [people, setPeople] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const create = api.quickSplit.create.useMutation();
  const saveExpense = api.quickSplit.saveExpense.useMutation();

  const cents = parseReceiptTotal(total);
  const shares = null === cents ? null : splitReceipt(cents, people);
  const chosen = names.slice(0, people).map((name) => name.trim());
  const namesProblem = chosen.some((name) => !name)
    ? 'Give everyone a name.'
    : new Set(chosen.map((name) => name.toLowerCase())).size !== chosen.length
      ? 'Give everyone a different name.'
      : null;
  const busy = create.isLoading || saveExpense.isLoading || create.isSuccess;
  const canShare = !!shares && !!cents && !namesProblem && !busy;

  const share = async () => {
    if (!shares || !cents || namesProblem) {
      return;
    }
    setError(null);
    try {
      const name = orElse(title.trim(), 'Bill');
      const { id: splitId } = await create.mutateAsync({ name, currency, people: chosen });
      const split = await utils.quickSplit.get.fetch({ id: splitId });
      const ids = chosen.map((person) => split.people.find((p) => p.name === person)?.id ?? '');
      await saveExpense.mutateAsync({
        id: splitId,
        title: name,
        amount: cents,
        paidBy: ids[0] ?? '',
        splitAmong: ids,
        exact: shares,
      });
      await router.push(`${QUICK_SPLIT_PATH}/${splitId}`);
    } catch (e) {
      create.reset();
      setError(e instanceof Error ? e.message : 'Could not create the split. Try again.');
    }
  };

  return (
    <div className="grid items-start gap-11 md:grid-cols-[54fr_46fr] md:gap-12">
      <div>
        {intro}
        <div className="mt-6 grid max-w-[420px] grid-cols-[1fr_7rem] gap-3">
          <div>
            <label htmlFor={`${id}-title`} className="mb-1.5 block">
              What for
            </label>
            <input
              id={`${id}-title`}
              value={title}
              maxLength={60}
              onChange={(e) => setTitle(e.target.value)}
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <label htmlFor={`${id}-currency`} className="mb-1.5 block">
              Currency
            </label>
            <select
              id={`${id}-currency`}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className={FIELD_CLASS}
            >
              {CURRENCIES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </div>
        </div>
        <label htmlFor={`${id}-total`} className="mt-5 block">
          Total
        </label>
        <input
          id={`${id}-total`}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          maxLength={9}
          value={total}
          aria-invalid={null === cents}
          aria-describedby={`${id}-receipt`}
          onChange={(e) => setTotal(e.target.value)}
          className="block w-full max-w-[320px] rounded-none border-0 border-b border-ink/30 bg-transparent py-1.5 font-receipt text-[40px] tracking-[-0.07em] outline-none focus-visible:border-ink"
        />
        <p id={`${id}-people`} className="mt-6">
          People
        </p>
        <div role="group" aria-labelledby={`${id}-people`} className="mt-2.5 flex gap-2">
          {PEOPLE_OPTIONS.map((count) => (
            <button
              key={count}
              type="button"
              aria-pressed={people === count}
              aria-label={`${count} people`}
              onClick={() => setPeople(count)}
              className={cn(
                'h-[54px] w-[min(22%,70px)] rounded-lg text-[22px] font-medium text-ink transition-transform active:translate-y-0.5 motion-reduce:transition-none md:w-[66px]',
                people === count
                  ? 'bg-signal text-[#202221] shadow-[inset_0_1px_2px_#20222144] os-dark:shadow-none'
                  : 'bg-key shadow-[inset_0_1px_1px_#fff9,0_2px_0_#858786,0_3px_4px_#20222122] hover:brightness-95 os-dark:shadow-none',
              )}
            >
              {count}
            </button>
          ))}
        </div>
        <fieldset className="mt-5 grid max-w-[420px] grid-cols-2 gap-2">
          <legend className="mb-2">Names (the first one paid)</legend>
          {names.slice(0, people).map((name, index) => (
            <input
              key={index}
              aria-label={0 === index ? `Person 1, who paid` : `Person ${index + 1}`}
              value={name}
              maxLength={40}
              onChange={(e) =>
                setNames((current) => current.map((n, i) => (i === index ? e.target.value : n)))
              }
              className={FIELD_CLASS}
            />
          ))}
        </fieldset>
      </div>
      <div className="md:mt-[38px]">
        <div aria-hidden className="h-3 rounded-[10px] bg-[#171817] shadow-[0_1px_1px_#fff9]" />
        {/* The shadow lives on a wrapper: the clip-path that tears the edge would cut it off. */}
        <div className="receipt-shadow">
          <output
            id={`${id}-receipt`}
            htmlFor={`${id}-total`}
            aria-live="polite"
            style={{ clipPath: TORN_EDGE }}
            className="receipt-paper relative mx-auto -mt-[7px] block min-h-[300px] w-[91%] bg-sheet px-[6%] pb-12 pt-8 font-receipt text-base leading-[1.65] tracking-[-0.04em] shadow-[inset_0_18px_17px_-17px_#16181766] os-dark:bg-[#323534] md:min-h-[390px] md:px-[7%] md:pb-16 md:pt-11 md:text-[clamp(16px,1.55vw,22px)]"
          >
            {shares ? (
              <>
                <span className="mb-5 block border-b border-dashed border-ink/30 pb-4">
                  <span className="flex justify-between gap-3">
                    <span className="truncate">{orElse(title.trim(), 'Bill')}</span>
                    <span>{currency}</span>
                  </span>
                  <span className="block truncate text-ink-soft">
                    Paid by {orElse(chosen[0], 'Person 1')}
                  </span>
                </span>
                {shares.map((share, index) => (
                  <span key={index} className="flex justify-between gap-3">
                    <span className="truncate">{orElse(chosen[index], `Person ${index + 1}`)}</span>
                    <span>{formatCents(share)}</span>
                  </span>
                ))}
                <span className="mt-5 flex justify-between border-t border-dashed border-ink/30 pt-4 font-semibold">
                  Total<span>{formatCents(cents ?? 0)}</span>
                </span>
              </>
            ) : (
              'Enter a valid total with up to two decimal places.'
            )}
          </output>
        </div>
        <p className="mx-auto mt-4 w-[91%] text-[15px] text-ink-soft">
          Whole cents, so the shares always add up to the total.
        </p>
        <div className="mx-auto mt-5 flex w-[91%] flex-wrap items-center gap-x-6 gap-y-3">
          <button
            type="button"
            disabled={!canShare}
            onClick={() => void share()}
            className={cn(KEY_CLASS, 'disabled:cursor-not-allowed disabled:opacity-50')}
          >
            {busy ? 'Creating…' : 'Share this split'}
          </button>
          <SiteLink href={QUICK_SPLIT_PATH} className={ACTION_CLASS}>
            Open the full quick split
          </SiteLink>
        </div>
        {error ?? namesProblem ? (
          <p role="alert" className="mx-auto mt-3 w-[91%] text-tone">
            {error ?? namesProblem}
          </p>
        ) : null}
      </div>
    </div>
  );
};
