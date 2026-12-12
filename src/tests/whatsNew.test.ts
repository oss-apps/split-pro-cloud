import assert from 'node:assert/strict';
import test from 'node:test';
import { getChangelog, toChangelogItem } from '~/lib/changelog';
import {
  entriesToAnnounce,
  markAnnounced,
  markSeen,
  parseWhatsNew,
  unseenEntries,
} from '~/lib/whatsNew';

const day = 86_400_000;
const now = Date.parse('2026-12-12T12:00:00Z');
const entries = getChangelog().map(toChangelogItem);
const ai = entries.find((entry) => 'ai-assistants-and-api' === entry.slug)!;
const ordinary = { ...ai, slug: 'ordinary', highlight: false };

void test('only highlights interrupt; reading the list clears the dot', () => {
  const state = parseWhatsNew(null, now - 7 * day);
  assert.equal(ai.tryPath, '/account/api');
  for (const platform of ['ios', 'android', 'web'] as const) {
    assert.deepEqual(entriesToAnnounce([ordinary, ai], state, platform, null, now), [ai]);
  }
  assert.deepEqual(unseenEntries([ordinary], state), [ordinary]);
  assert.deepEqual(unseenEntries(entries, markSeen(state, entries)), []);
});

void test('signup wins over first launch, with a persisted fallback for older accounts', () => {
  const state = parseWhatsNew('{"seen":[]}', now);
  const restored = parseWhatsNew(JSON.stringify(state), now + day);
  const cards = (time: number, createdAt?: string) =>
    entriesToAnnounce([ai], restored, 'android', createdAt, time);
  assert.deepEqual(cards(now + 7 * day - 1), []);
  assert.deepEqual(cards(now + 7 * day), [ai]);
  assert.deepEqual(cards(now, new Date(now - 7 * day).toISOString()), [ai]);
  assert.deepEqual(cards(now + 7 * day, new Date(now + day).toISOString()), []);
});

void test('showing the sheet starts a 14-day cooldown even after restart or opening the list', () => {
  const state = markAnnounced(parseWhatsNew(null, now - 9 * day), [ai], now);
  const next = { ...ai, slug: 'another-highlight' };
  const restored = parseWhatsNew(JSON.stringify(markSeen(state, [ai])));
  const cards = (elapsed: number) =>
    entriesToAnnounce([next, ai], restored, 'ios', null, now + elapsed);
  assert.deepEqual(cards(14 * day - 1), []);
  assert.deepEqual(cards(14 * day), [next]);
});
