import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { shouldShowImage } from './avatarImage';

describe('shouldShowImage', () => {
  it('should show a photo that has not failed', () => {
    assert.equal(shouldShowImage('https://a.example/1.png', null), true);
  });

  it('should hide the photo whose URL failed to load', () => {
    assert.equal(shouldShowImage('https://a.example/1.png', 'https://a.example/1.png'), false);
  });

  it('should try a new photo URL after an earlier one failed', () => {
    assert.equal(shouldShowImage('https://a.example/2.png', 'https://a.example/1.png'), true);
  });

  it('should show no photo when there is none', () => {
    assert.equal(shouldShowImage(null, null), false);
    assert.equal(shouldShowImage('', null), false);
  });
});
