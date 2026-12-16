import assert from 'node:assert/strict';
import { it } from 'node:test';
import { paperFace, portraitCut } from '../utils/paperArt';

void it('rounds up to the next physical cut for the stack, list and profile portraits', () => {
  assert.equal(portraitCut(28, 3), 96);
  assert.equal(portraitCut(32, 3), 96);
  assert.equal(portraitCut(40, 2.625), 128);
  assert.equal(portraitCut(54, 3), 192);
  assert.equal(portraitCut(88, 3), 288);
  assert.equal(portraitCut(96, 4), 384);
});

void it('shares editions across cuts, avoids local collisions and deals all 24 equally', () => {
  const counts = new Map<string, number>();
  const recent: string[] = [];
  for (let id = 1; id <= 2400; id++) {
    const edition = paperFace(id, 'light').split('/')[1]!;
    assert.match(edition, /^(?:[01]\d|2[0-3])$/);
    assert.equal(paperFace(id, 'dark'), `avatars-v2/${edition}/dark`);
    assert.ok(!recent.includes(edition));
    recent.push(edition);
    if (recent.length === 12) recent.shift();
    counts.set(edition, (counts.get(edition) ?? 0) + 1);
  }
  assert.equal(counts.size, 24);
  assert.deepEqual(new Set(counts.values()), new Set([100]));
});
