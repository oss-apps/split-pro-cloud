import { useId, useState } from 'react';
import { cn } from '~/lib/utils';
import { RECEIPT_NAMES, formatCents, parseReceiptTotal, splitReceipt } from './receipt';

const PEOPLE_OPTIONS = [2, 3, 4, 5] as const;

// The torn bottom edge: 40 teeth, 7px deep.
const TORN_EDGE = `polygon(0 0,100% 0,${Array.from({ length: 41 }, (_, i) => {
  const x = 100 - i * 2.5;
  return `${x}% ${0 === i % 2 ? '100%' : 'calc(100% - 7px)'}`;
}).join(',')})`;

/** Type a total, pick how many people, and see the app's own equal split, cent for cent. */
export const ReceiptSplitter: React.FC<{ intro: React.ReactNode }> = ({ intro }) => {
  const id = useId();
  const [total, setTotal] = useState('100.00');
  const [people, setPeople] = useState(3);
  const cents = parseReceiptTotal(total);
  const shares = null === cents ? null : splitReceipt(cents, people);

  return (
    <div className="grid items-start gap-11 md:grid-cols-[54fr_46fr] md:gap-12">
      <div>
        {intro}
        <label htmlFor={`${id}-total`} className="mt-6 block">
          Total in AUD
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
          className="block w-full max-w-[320px] rounded-none border-0 border-b border-ink/30 bg-transparent py-1.5 font-receipt text-[40px] tracking-[-0.05em] outline-none focus-visible:border-ink"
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
      </div>
      <div className="relative md:mt-[38px]">
        <div aria-hidden className="h-3 rounded-[10px] bg-[#171817] shadow-[0_1px_1px_#fff9]" />
        <output
          id={`${id}-receipt`}
          htmlFor={`${id}-total`}
          aria-live="polite"
          style={{ clipPath: TORN_EDGE }}
          className="relative mx-auto -mt-[7px] block min-h-[300px] w-[91%] bg-sheet px-[6%] pb-12 pt-8 font-receipt text-base leading-[1.65] tracking-[-0.04em] shadow-[inset_0_18px_17px_-17px_#16181766] os-dark:bg-[#323534] md:min-h-[390px] md:px-[7%] md:pb-16 md:pt-11 md:text-[clamp(16px,1.55vw,22px)]"
        >
          {shares ? (
            <>
              <span className="mb-5 flex justify-between border-b border-dashed border-ink/30 pb-4">
                SplitPro<span>AUD</span>
              </span>
              {shares.map((share, index) => (
                <span key={RECEIPT_NAMES[index]} className="flex justify-between gap-1.5">
                  {RECEIPT_NAMES[index]}
                  <span>{formatCents(share)}</span>
                </span>
              ))}
              <span className="mt-5 flex justify-between border-t border-dashed border-ink/30 pt-4 font-semibold">
                Total<span>{formatCents(cents ?? 0)}</span>
              </span>
            </>
          ) : (
            'Enter a total up to 999999.99 with up to two decimal places.'
          )}
        </output>
      </div>
    </div>
  );
};
