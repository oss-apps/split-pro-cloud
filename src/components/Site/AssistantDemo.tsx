import { useState } from 'react';
import { cn } from '~/lib/utils';
import { ThemedImage } from '~/components/Site/blocks';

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

/** The expense the example conversation adds, as the app shows it. */
export const ExpensePhone = () => (
  <PhoneFrame className="md:w-[300px] lg:w-[340px]">
    <ThemedImage
      name="expense"
      alt="In SplitPro: Dinner at Café Lua, USD 84.60, paid by you and split equally. Maya Chen and Tom Becker each owe you USD 28.20."
      width={720}
      height={1565}
      className="rounded-[14%/6.5%]"
    />
  </PhoneFrame>
);
