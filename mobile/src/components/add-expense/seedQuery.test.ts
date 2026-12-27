import { QueryClient, QueryObserver } from '@tanstack/react-query';
import assert from 'node:assert/strict';
import { it } from 'node:test';

import { EDIT_SEED_QUERY_OPTIONS, freshSeed } from './seedQuery';

const KEY = ['expense'];
// A form that never asks the server would wait for good.
const LIMIT = { timeout: 5000 };

/** Opens the edit form with "Old name" just cached, and returns every value it could start from. */
const openEdit = async (queryFn: () => Promise<string>) => {
  // As in ApiProvider: without the form's own staleTime, a cached expense isn't asked for again.
  const client = new QueryClient({
    logger: { log: () => {}, warn: () => {}, error: () => {} },
    defaultOptions: { queries: { staleTime: 30_000, retry: false } },
  });
  client.setQueryData(KEY, 'Old name');
  const observer = new QueryObserver(client, {
    queryKey: KEY,
    queryFn,
    ...EDIT_SEED_QUERY_OPTIONS,
  });
  const seeds: (string | undefined)[] = [];
  const settled = new Promise<void>((resolve) => {
    observer.subscribe((result) => {
      seeds.push(freshSeed(result));
      if (!result.isFetching) {
        resolve();
      }
    });
  });
  seeds.unshift(freshSeed(observer.getCurrentResult()));
  await settled;
  observer.destroy();
  client.clear();
  return seeds;
};

void it(
  'an edit starts from what the server sends, never from the cached expense',
  LIMIT,
  async () => {
    const seeds = await openEdit(() => Promise.resolve('New name'));
    assert.equal(seeds[0], undefined);
    assert.equal(seeds.at(-1), 'New name');
    assert.ok(!seeds.includes('Old name'));
  },
);

void it(
  "an edit doesn't fall back to the cached expense when loading it fails",
  LIMIT,
  async () => {
    const seeds = await openEdit(() => Promise.reject(new Error('offline')));
    assert.deepEqual([...new Set(seeds)], [undefined]);
  },
);
