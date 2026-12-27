import { MutationObserver, onlineManager, QueryClient } from '@tanstack/react-query';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { DEFAULT_CURRENCY_SAVE, updateWaitingSave } from '~/utils/waitingSave';

afterEach(() => onlineManager.setOnline(undefined));

/** The add page's saves: each records what it sends. */
const setUp = () => {
  const queryClient = new QueryClient({
    logger: { log: () => undefined, warn: () => undefined, error: () => undefined },
  });
  queryClient.mount();
  const sent: string[] = [];
  let finishSuggestion = () => undefined as void;
  const suggestion = new MutationObserver(queryClient, {
    networkMode: 'online',
    mutationFn: () => new Promise<void>((resolve) => (finishSuggestion = resolve)),
  });
  const currency = new MutationObserver(queryClient, {
    networkMode: 'online',
    meta: DEFAULT_CURRENCY_SAVE,
    mutationFn: (input: { currency: string }) => Promise.resolve(void sent.push(input.currency)),
  });
  const pick = (code: string) => {
    if (!updateWaitingSave(queryClient, DEFAULT_CURRENCY_SAVE, { currency: code })) {
      void currency.mutate({ currency: code });
    }
  };
  return {
    sent,
    pick,
    suggest: () => void suggestion.mutate(),
    finishSuggestion: () => finishSuggestion(),
    settle: () => new Promise((resolve) => setTimeout(resolve, 20)),
    stop: () => {
      queryClient.unmount();
      queryClient.clear();
    },
  };
};

void test('a currency picked while an older pick still waits its turn is the one saved', async () => {
  const { sent, pick, suggest, finishSuggestion, settle, stop } = setUp();
  onlineManager.setOnline(false);
  suggest();
  pick('GBP');
  await settle();

  onlineManager.setOnline(true);
  await settle();
  assert.deepEqual(sent, []); // Behind the suggestion
  pick('EUR');
  finishSuggestion();
  await settle();
  assert.deepEqual(sent, ['EUR']);

  pick('USD');
  await settle();
  assert.deepEqual(sent, ['EUR', 'USD']);
  stop();
});

void test('of several picks offline, only the last is sent', async () => {
  const { sent, pick, settle, stop } = setUp();
  onlineManager.setOnline(false);
  pick('GBP');
  await settle();
  pick('EUR');
  onlineManager.setOnline(true);
  await settle();
  assert.deepEqual(sent, ['EUR']);
  stop();
});
