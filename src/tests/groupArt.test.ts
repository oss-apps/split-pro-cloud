import assert from 'node:assert/strict';
import { test } from 'node:test';

import { matchArt, seededArt } from '~/server/groupArt';
import { keywordArt } from '~/utils/paperArt';

void test('paper scenes match whole words, phrases and Han aliases in manifest priority order', () => {
  assert.equal(keywordArt('🧳 2026 LÍSBOA trip'), 'scenes/lisbon');
  assert.equal(keywordArt('我们在上海玩'), 'scenes/china');
  assert.equal(keywordArt('Road 🚗 trip 2025'), 'scenes/road-trip');
  assert.equal(keywordArt('Pizza night with friends'), 'scenes/pizza');
  assert.equal(keywordArt('Flat 4B'), 'scenes/flat');
  assert.equal(keywordArt('Home flat'), 'scenes/flat');
  assert.equal(keywordArt('Comparison Flatiron'), undefined);
});

void test('keywords precede Jev; only known, confident scenes beat the group seed', async () => {
  const name = 'Saturday specials';
  const resolve = async (choice: string, confidence: number) =>
    (await matchArt(name, async () => ({
      answers: { scene: { type: 'choice', choice, confidence } },
    }))) ?? seededArt(37);
  let called = false;
  assert.deepEqual(
    await matchArt('リスボン', async () => {
      called = true;
    }),
    {
      artKey: 'scenes/lisbon',
      artSource: 'keyword',
    },
  );
  assert.equal(called, false);
  assert.deepEqual(await resolve('dinner', 0.7), { artKey: 'scenes/dinner', artSource: 'jev' });
  for (const key of ['none', 'not-a-scene', 'constructor']) {
    assert.deepEqual(await resolve(key, 1), seededArt(37));
  }
  assert.deepEqual(await resolve('dinner', 0.69), seededArt(37));
  assert.equal(await matchArt(name), null);
  assert.equal(await matchArt(name, () => Promise.reject(new Error('timeout'))), null);
  assert.match(seededArt(37).artKey, /^defaults\/(?:[0-5]\d|6[0-3])$/);
});

const url = process.env.TEST_DATABASE_URL;
void test(
  'a user picture survives renaming the group to another keyword',
  { skip: !url },
  async () => {
    assert.match(new URL(url!).pathname, /test/i);
    process.env.DATABASE_URL = url;
    process.env.SKIP_ENV_VALIDATION = '1';
    const { db } = await import('~/server/db');
    const { appRouter } = await import('~/server/api/root');
    const user = await db.user.create({ data: { email: `paper-${Date.now()}@example.com` } });
    try {
      const { group } = appRouter.createCaller({
        db,
        ip: 'test',
        session: {
          expires: new Date(Date.now() + 60000).toISOString(),
          user: { id: user.id, currency: user.currency },
        },
      });
      const { id, artKey } = await group.create({ name: 'Lisbon' });
      assert.equal(artKey, 'scenes/lisbon');
      assert.equal((await group.rename({ groupId: id, name: 'Flat' })).artKey, 'scenes/flat');
      await group.setPicture({ groupId: id, artKey: 'defaults/05' });
      const renamed = await group.rename({ groupId: id, name: 'Pizza night' });
      assert.equal(renamed.name, 'Pizza night');
      assert.equal(renamed.artKey, 'defaults/05');
      assert.equal(renamed.artSource, 'user');
    } finally {
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  },
);
