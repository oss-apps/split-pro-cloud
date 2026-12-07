import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getBauhausAvatar, getBeamAvatar } from './generatedAvatar';

// Expected values are copied from the SVG that the web's boring-avatars 1.10.1 renders with the
// web's palette, so the app keeps drawing the same picture as the website.
describe('getBeamAvatar', () => {
  it('should match the web avatar for a name', () => {
    assert.deepEqual(getBeamAvatar('Vaishnavi'), {
      backgroundColor: '#FFA5AA',
      wrapperColor: '#80C7B7',
      faceColor: '#000000',
      wrapperTransform: 'translate(5 5) rotate(255 18 18) scale(1)',
      wrapperRadius: 6,
      faceTransform: 'translate(7 4) rotate(5 18 18)',
      isMouthOpen: false,
      mouthPath: 'M13,19 a1,0.75 0 0,0 10,0',
      leftEyeX: 14,
      rightEyeX: 20,
    });
  });

  it('should match the web avatar for an email', () => {
    assert.deepEqual(getBeamAvatar('alice@example.com'), {
      backgroundColor: '#9D9DD3',
      wrapperColor: '#D9C27E',
      faceColor: '#000000',
      wrapperTransform: 'translate(3 3) rotate(61 18 18) scale(1.1)',
      wrapperRadius: 36,
      faceTransform: 'translate(-5 -1) rotate(-1 18 18)',
      isMouthOpen: true,
      mouthPath: 'M15 20c2 1 4 1 6 0',
      leftEyeX: 13,
      rightEyeX: 21,
    });
  });

  it('should match the web avatar for an empty seed', () => {
    const avatar = getBeamAvatar('');
    assert.equal(avatar.wrapperTransform, 'translate(4 4) rotate(0 18 18) scale(1)');
    assert.equal(avatar.backgroundColor, '#FFA5AA');
    assert.equal(avatar.mouthPath, 'M15 19c2 1 4 1 6 0');
  });
});

describe('getBauhausAvatar', () => {
  it('should match the web avatar for a group name', () => {
    assert.deepEqual(getBauhausAvatar('Trip to Goa'), {
      backgroundColor: '#D9C27E',
      bar: { color: '#F4B088', height: 80, transform: 'translate(-6 6) rotate(102 40 40)' },
      circle: { color: '#FFA5AA', transform: 'translate(12 -12)' },
      line: { color: '#9D9DD3', transform: 'translate(-4 -4) rotate(204 40 40)' },
    });
  });

  it('should use boring-avatars’ default seed when there is no name', () => {
    const avatar = getBauhausAvatar(undefined);
    assert.equal(avatar.bar.transform, 'translate(-18 18) rotate(22 40 40)');
    assert.equal(avatar.circle.transform, 'translate(0 0)');
  });
});
