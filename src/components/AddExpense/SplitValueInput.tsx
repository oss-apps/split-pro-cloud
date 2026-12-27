import React, { useState } from 'react';

import { cn } from '~/lib/utils';
import { type Participant, getUnreadableSplit, useAddExpenseStore } from '~/store/addStore';
import { enterSplitText, getSplitInputText, leaveSplitText } from '~/store/splitInput';

import { Input } from '../ui/input';

/** Someone's percentage, shares, exact amount or adjustment. One that can't be read turns red. */
export const SplitValueInput: React.FC<{ participant: Participant; className?: string }> = ({
  participant,
  className,
}) => {
  const splitType = useAddExpenseStore((s) => s.splitType);
  const currency = useAddExpenseStore((s) => s.currency);
  const unreadable = useAddExpenseStore((s) => getUnreadableSplit(s)[participant.id]);
  // Only what was typed here: until then it is the form's value, or the one to fix after reopening
  const [typed, setTyped] = useState<string>();
  const text = typed ?? unreadable ?? getSplitInputText(participant, splitType);
  const isInvalid = undefined !== unreadable;

  return (
    <Input
      // Not a number input: Chromium set to English drops the comma of `12,50`, leaving 1250.
      type="text"
      value={text}
      inputMode="decimal"
      autoComplete="off"
      aria-invalid={isInvalid}
      className={cn('w-16 text-lg', className, isInvalid && 'border-destructive')}
      onChange={(e) => {
        setTyped(e.target.value);
        enterSplitText(participant, e.target.value);
      }}
      // Shows how the amount was read, e.g. "1,500" as 1500
      onBlur={() => undefined !== typed && setTyped(leaveSplitText(typed, splitType, currency))}
    />
  );
};
