import assert from 'node:assert/strict';
import { it } from 'node:test';

import { createReviewPrompt } from './reviewPrompt';

const first = new Date(2026, 0, 10, 12).getTime();
const weekLater = first + 7 * 24 * 60 * 60 * 1000;

const phone = () => {
  const saved = new Map<string, string>();
  const launch = () =>
    createReviewPrompt({
      getItem: async (key) => saved.get(key) ?? null,
      setItem: async (key, value) => {
        assert.match(key, /^[A-Za-z0-9._-]+$/);
        saved.set(key, value);
      },
    });
  return { saved, launch, ...launch() };
};

it('starts on the first action and waits seven full days, even after settling', async () => {
  const { record, useOffer } = phone();
  await record(1, 'settle', first);
  assert.equal(useOffer.getState(), null);
  await record(1, 'expense', weekLater - 1);
  assert.equal(useOffer.getState(), null);
  await record(1, 'open', weekLater);
  assert.equal(useOffer.getState(), null);
  await record(1, 'expense', weekLater);
  assert.equal(useOffer.getState()?.userId, 1);
});

it('offers after one settlement at seven days, and retires before display even if ignored', async () => {
  const { record, useOffer, saved, launch } = phone();
  await record(1, 'open', first);
  await record(1, 'settle', weekLater);
  assert.deepEqual(useOffer.getState(), { userId: 1, visible: false });
  await record(1, 'shown');
  assert.equal(useOffer.getState()?.visible, true);
  assert.equal(JSON.parse(saved.get('splitpro.review.1')!).done, true);

  const reopened = launch();
  await reopened.record(1, 'open', weekLater);
  await reopened.record(1, 'settle', weekLater);
  assert.equal(reopened.useOffer.getState(), null);
});

it('counts distinct local dates, not saves, and dismisses immediately', async () => {
  const { record, useOffer, dismiss } = phone();
  await record(1, 'open', first);
  for (const hour of [12, 14, 23]) {
    await record(1, 'expense', new Date(2026, 0, 17, hour).getTime());
  }
  assert.equal(useOffer.getState(), null);
  await record(1, 'expense', new Date(2026, 0, 18, 0, 1).getTime());
  assert.equal(useOffer.getState(), null);
  await record(1, 'expense', new Date(2026, 0, 19, 0, 1).getTime());
  await record(1, 'shown');
  assert.equal(useOffer.getState()?.visible, true);
  dismiss();
  assert.equal(useOffer.getState(), null);
  await record(1, 'settle', weekLater);
  assert.equal(useOffer.getState(), null);
});

it('skips a scrolled-away header without using up the invitation or carrying it forward', async () => {
  const { record, dismiss, useOffer } = phone();
  await record(1, 'open', first);
  await record(1, 'settle', weekLater);
  dismiss();
  await record(1, 'shown');
  assert.equal(useOffer.getState(), null);
  await record(1, 'expense', weekLater);
  await record(1, 'shown');
  assert.equal(useOffer.getState()?.visible, true);
});

it('a rating tap in Account retires only that user, even while a save finishes', async () => {
  const { record, useOffer, launch } = phone();
  await record(1, 'open', first);
  await record(2, 'open', first);
  await Promise.all([record(1, 'settle', weekLater), record(1, 'rate')]);
  assert.equal(useOffer.getState(), null);
  const reopened = launch();
  await reopened.record(1, 'settle', weekLater);
  assert.equal(reopened.useOffer.getState(), null);
  await reopened.record(2, 'settle', weekLater);
  assert.equal(reopened.useOffer.getState()?.userId, 2);
});

it('recovers from corrupt storage by starting a fresh waiting period', async () => {
  const { record, useOffer, saved } = phone();
  saved.set('splitpro.review.1', '{');
  await record(1, 'settle', first);
  assert.equal(useOffer.getState(), null);
  assert.equal(JSON.parse(saved.get('splitpro.review.1')!).firstSeenAt, first);
});
