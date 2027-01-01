import { create } from 'zustand';
import { z } from 'zod';

import { toDateInputValue } from '~/utils/dates';

import type { storage } from './storage';

const WEEK = 7 * 24 * 60 * 60 * 1000;
const history = z.object({
  firstSeenAt: z.number().nonnegative(),
  expenseDays: z.array(z.string().date()).max(3),
  settled: z.boolean(),
  done: z.boolean(),
});
type History = z.infer<typeof history>;
type Event = 'open' | 'expense' | 'settle' | 'shown' | 'rate';

const read = (raw: string | null, now: number): History => {
  if (raw) {
    try {
      return history.parse(JSON.parse(raw));
    } catch {
      // A damaged record is never evidence of eligibility.
    }
  }
  return { firstSeenAt: now, expenseDays: [], settled: false, done: false };
};

const update = (previous: History, event: Event, now: number) => {
  const days = new Set(previous.expenseDays);
  if ('expense' === event && days.size < 3) days.add(toDateInputValue(new Date(now)));
  const settled = previous.settled || 'settle' === event;
  const show =
    ('expense' === event || 'settle' === event) &&
    now - previous.firstSeenAt >= WEEK &&
    (settled || 3 === days.size);
  return {
    next: {
      ...previous,
      expenseDays: [...days],
      settled,
      done: 'shown' === event || 'rate' === event,
    },
    show,
  };
};

/** Only the invitation on the current screen lives in memory. Never restore it on launch. */
export const createReviewPrompt = (store: Pick<typeof storage, 'getItem' | 'setItem'>) => {
  const useOffer = create<{ userId: number; visible: boolean } | null>(() => null);
  let generation = 0;
  const dismiss = () => {
    generation++;
    useOffer.setState(null);
  };
  let pending = Promise.resolve();

  // Serialize read/modify/write so a late save can't undo a tap in Account.
  const record = (userId: number, event: Event, now = Date.now()) => {
    const key = `splitpro.review.${userId}`;
    if ('rate' === event) dismiss();
    const current = generation;
    pending = pending
      .then(async () => {
        if ('shown' === event && useOffer.getState()?.userId !== userId) return;
        const raw = await store.getItem(key);
        const previous = read(raw, now);
        if (previous.done) return;
        const { next, show } = update(previous, event, now);
        const value = JSON.stringify(next);
        if (raw !== value) await store.setItem(key, value);
        if (current !== generation) return;
        if (show) useOffer.setState({ userId, visible: false });
        // The focused screen claims the invitation. Only show it once retirement is durable.
        if ('shown' === event) useOffer.setState({ userId, visible: true });
      })
      .catch(console.warn);
    return pending;
  };

  return { useOffer, dismiss, record };
};
