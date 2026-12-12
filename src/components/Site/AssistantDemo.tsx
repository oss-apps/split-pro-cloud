import { Utensils } from 'lucide-react';
import { useState } from 'react';
import { cn } from '~/lib/utils';
import { UserAvatar } from '~/components/ui/avatar';

/** A simple iPhone frame around a screen. */
export const PhoneFrame: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className,
}) => (
  <div
    className={cn(
      'relative w-[min(92%,302px)] justify-self-center rounded-[16%/7.8%] bg-device p-[9px] shadow-device md:w-[min(100%,352px)] md:p-[11px]',
      className,
    )}
  >
    {children}
    <span
      aria-hidden
      className="absolute left-[36%] top-[2.7%] h-[4%] w-[28%] rounded-full bg-device"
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

const PEOPLE = [{ name: 'You' }, { name: 'Maya Chen' }, { name: 'Tom Becker' }] as const;

const CARD = 'rounded-2xl bg-raised';
const ROW = 'flex items-center gap-2.5 px-3 py-2 [&+&]:border-t [&+&]:border-ink/10';

// The app's generated avatars
const Avatar: React.FC<{ name: string }> = ({ name }) => (
  <span aria-hidden className="shrink-0">
    <UserAvatar user={{ name }} size={24} />
  </span>
);

/** The expense the example conversation adds, as the app shows it. */
export const ExpensePhone = () => (
  <PhoneFrame className="md:w-[300px] lg:w-[340px]">
    <div
      role="img"
      aria-label="In SplitPro: Dinner at Café Lua, USD 84.60, paid by you and split equally. Maya Chen and Tom Becker each owe you USD 28.20."
      className="flex aspect-[1206/2622] flex-col overflow-hidden rounded-[14%/6.5%] bg-paper px-3.5 pt-[14%] text-[12.5px] tracking-normal dark:bg-band"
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
          <Avatar name={PEOPLE[0].name} />
          <span className="flex-1">You</span>
          <span className="font-semibold">USD 84.60</span>
        </div>
      </div>
      <p className="mb-1 mt-3 px-1 text-ink-soft">Split equally</p>
      <div className={CARD}>
        {PEOPLE.map((person) => (
          <div key={person.name} className={ROW}>
            <Avatar name={person.name} />
            <span className="flex-1">{person.name}</span>
            <span className="font-semibold">USD 28.20</span>
          </div>
        ))}
      </div>
      <p className="mb-1 mt-3 px-1 text-ink-soft">Balances</p>
      <div className={CARD}>
        {PEOPLE.slice(1).map((person) => (
          <div key={person.name} className={ROW}>
            <Avatar name={person.name} />
            <span className="flex-1">{person.name.split(' ')[0]} owes you</span>
            <span className="font-semibold text-positive">USD 28.20</span>
          </div>
        ))}
      </div>
    </div>
  </PhoneFrame>
);
