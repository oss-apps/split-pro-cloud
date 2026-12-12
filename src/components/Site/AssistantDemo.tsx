import { Utensils } from 'lucide-react';
import { useState } from 'react';
import { cn } from '~/lib/utils';

/** A simple iPhone frame around a screen. */
export const PhoneFrame: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className,
}) => (
  <div
    className={cn(
      'relative w-[min(92%,302px)] justify-self-center rounded-[16%/7.8%] bg-[#121313] p-[9px] shadow-[inset_0_0_0_1px_#565857,inset_0_0_0_2px_#fbfcfa,inset_0_0_0_4px_#888b88,inset_0_0_0_5px_#383938,0_2px_5px_#20222130,0_16px_22px_-16px_#20222155] os-dark:shadow-[inset_0_0_0_3px_#6b706d] md:w-[min(100%,352px)] md:p-[11px]',
      className,
    )}
  >
    {children}
    <span
      aria-hidden
      className="absolute left-[36%] top-[2.7%] h-[4%] w-[28%] rounded-full bg-black"
    />
  </div>
);

export const CopyButton: React.FC<{ text: string; label: string }> = ({ text, label }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          })
          .catch(console.error);
      }}
      className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-ink px-4 font-medium text-paper hover:opacity-90"
    >
      <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
};

const PEOPLE = [
  { name: 'You', color: 'bg-[#f4a6a6]' },
  { name: 'Maya Chen', color: 'bg-[#8fd0bd]' },
  { name: 'Tom Becker', color: 'bg-[#d9c27e]' },
] as const;

const CARD = 'rounded-2xl bg-sheet os-dark:bg-[#323534]';
const ROW = 'flex items-center gap-2.5 px-3 py-2 [&+&]:border-t [&+&]:border-ink/10';

const Avatar: React.FC<{ color: string }> = ({ color }) => (
  <span aria-hidden className={cn('h-6 w-6 shrink-0 rounded-full', color)} />
);

/** The expense the example conversation adds, as the app shows it. */
export const ExpensePhone = () => (
  <PhoneFrame className="md:w-[300px] lg:w-[340px]">
    <div
      role="img"
      aria-label="In SplitPro: Dinner at Café Lua, USD 84.60, paid by you and split equally. Maya Chen and Tom Becker each owe you USD 28.20."
      className="flex aspect-[1206/2622] flex-col overflow-hidden rounded-[14%/6.5%] bg-paper px-3.5 pt-[14%] text-[12.5px] tracking-normal os-dark:bg-band"
    >
      <p className="text-center font-semibold">Expense</p>
      <span
        aria-hidden
        className={cn(CARD, 'mx-auto mt-3 flex h-10 w-10 items-center justify-center')}
      >
        <Utensils className="h-5 w-5 text-ink-soft" />
      </span>
      <p className="mt-2 text-center font-medium">Dinner at Café Lua</p>
      <p className="text-center text-[26px] font-bold tracking-[-0.02em]">USD 84.60</p>
      <p className="text-center text-ink-soft">Today</p>
      <p className="mb-1 mt-3 px-1 text-ink-soft">Paid by</p>
      <div className={CARD}>
        <div className={ROW}>
          <Avatar color={PEOPLE[0].color} />
          <span className="flex-1">You</span>
          <span className="font-semibold">USD 84.60</span>
        </div>
      </div>
      <p className="mb-1 mt-3 px-1 text-ink-soft">Split equally</p>
      <div className={CARD}>
        {PEOPLE.map((person) => (
          <div key={person.name} className={ROW}>
            <Avatar color={person.color} />
            <span className="flex-1">{person.name}</span>
            <span className="font-semibold">USD 28.20</span>
          </div>
        ))}
      </div>
      <p className="mb-1 mt-3 px-1 text-ink-soft">Balances</p>
      <div className={CARD}>
        {PEOPLE.slice(1).map((person) => (
          <div key={person.name} className={ROW}>
            <Avatar color={person.color} />
            <span className="flex-1">{person.name.split(' ')[0]} owes you</span>
            <span className="font-semibold text-[#226746] os-dark:text-[#98d2b4]">USD 28.20</span>
          </div>
        ))}
      </div>
    </div>
  </PhoneFrame>
);
