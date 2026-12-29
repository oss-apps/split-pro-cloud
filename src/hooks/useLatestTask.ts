import { useRef, useState } from 'react';

/**
 * For a slow step before saving, like resizing a photo. Only the last one counts: starting another
 * or `cancel` drops its result. Keep Save off while `pending`, or it would save without the result.
 */
export const useLatestTask = () => {
  const latest = useRef(0);
  const [pending, setPending] = useState(false);

  const cancel = () => {
    latest.current += 1;
    setPending(false);
  };

  const run = <T>(
    task: Promise<T>,
    onDone: (result: T) => void,
    onError: (error: unknown) => void,
  ) => {
    latest.current += 1;
    const id = latest.current;
    setPending(true);
    const ifLatest =
      <V>(then: (value: V) => void) =>
      (value: V) => {
        if (id !== latest.current) return;
        setPending(false);
        then(value);
      };
    return task.then(ifLatest(onDone), ifLatest(onError));
  };

  return { pending, run, cancel };
};
