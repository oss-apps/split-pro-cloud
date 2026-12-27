import React, { memo, startTransition, useDeferredValue, useEffect, useState } from 'react';

const BATCH_SIZE = 100;

type LongListProps<T> = {
  items: T[];
  children: (item: T, index: number, items: T[]) => React.ReactNode;
};

const BatchRows = <T,>({ items, children, batch }: LongListProps<T> & { batch: number }) => {
  const start = batch * BATCH_SIZE;
  return (
    <>{items.slice(start, start + BATCH_SIZE).map((item, i) => children(item, start + i, items))}</>
  );
};

/** Exported for the test. Unchanged batches skip rendering when the next one is added. */
export const Batch = memo(BatchRows) as typeof BatchRows;

const Batches = <T,>(props: LongListProps<T>) => {
  const [count, setCount] = useState(1);
  const total = Math.ceil(props.items.length / BATCH_SIZE);

  useEffect(() => {
    if (count < total) {
      startTransition(() => setCount(count + 1));
    }
  }, [count, total]);

  return (
    <>
      {Array.from({ length: Math.min(count, total) }, (_, batch) => (
        <Batch key={batch} {...props} batch={batch} />
      ))}
    </>
  );
};

const MemoBatches = memo(Batches) as typeof Batches;

/**
 * A list that can have thousands of rows. The first rows show at once and the rest follow in small
 * steps, so opening the page never freezes it. Every row does end up in the page, where the
 * browser's find-in-page, Tab and screen readers reach it.
 *
 * Give it a new `key` when the list becomes a different one (a search), so it starts over.
 */
export const LongList = <T,>(props: LongListProps<T>) => {
  // Deferred, so a refetch or a re-render of the page updates the rows in the background too.
  // Not from an empty list: when the data arrives, the first rows must not wait behind it.
  const deferred = useDeferredValue(props);
  return <MemoBatches {...(deferred.items.length ? deferred : props)} />;
};
