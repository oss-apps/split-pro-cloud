import assert from 'node:assert/strict';
import { it } from 'node:test';
import { paperFace } from '../utils/paperArt';

void it('shares editions across cuts, avoids local collisions and deals all 24 equally', () => {
  const counts = new Map<string, number>();
  const recent: string[] = [];
  for (let id = 1; id <= 2400; id++) {
    const edition = paperFace(id, 'light', 40).split('/')[1]!;
    assert.match(edition, /^(?:[01]\d|2[0-3])$/);
    assert.equal(paperFace(id, 'dark', 28), `avatars-v2/${edition}/dark-28.webp`);
    assert.ok(!recent.includes(edition));
    recent.push(edition);
    if (recent.length === 12) recent.shift();
    counts.set(edition, (counts.get(edition) ?? 0) + 1);
  }
  assert.equal(counts.size, 24);
  assert.deepEqual(new Set(counts.values()), new Set([100]));
});
