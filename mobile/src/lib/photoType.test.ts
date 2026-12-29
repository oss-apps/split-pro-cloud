import assert from 'node:assert/strict';
import { it } from 'node:test';

import { getPhotoType } from './photoType';

it('knows a JPEG and a PNG by their first bytes, and nothing else', () => {
  const typeOf = (bytes: string) => getPhotoType(Buffer.from(bytes, 'hex'));
  assert.equal(typeOf('ffd8ffe0'), 'image/jpeg');
  assert.equal(typeOf('ffd8ffe1'), 'image/jpeg');
  assert.equal(typeOf('89504e47'), 'image/png');
  const others = {
    gif: '47494638',
    tiff: '49492a00',
    bigEndianTiff: '4d4d002a',
    heic: '00000024',
    webp: '52494646',
    cutOff: 'ffd8',
    empty: '',
  };
  Object.entries(others).forEach(([name, bytes]) => assert.equal(typeOf(bytes), undefined, name));
});
