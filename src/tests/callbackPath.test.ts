import assert from 'node:assert/strict';
import test from 'node:test';
import { getSafeCallbackPath } from '~/utils/callbackPath';

void test('sign-in preserves local destinations and OAuth query strings', () => {
  for (const path of [
    '/',
    '/account/api',
    '/groups/42?tab=expenses#latest',
    '/oauth/authorize?redirect_uri=https%3A%2F%2Fclient.example%2Fcallback&state=a%2Bb',
  ]) {
    assert.equal(getSafeCallbackPath(path), path);
  }
});

void test('sign-in rejects external, malformed and oversized callbacks', () => {
  for (const value of [
    '//evil.com',
    '/\\evil.com',
    'https://evil.com',
    '%2F%2Fevil.com',
    '/\t/evil.com',
    `/${'a'.repeat(4096)}`,
    ['/account/api'],
    undefined,
  ]) {
    assert.equal(getSafeCallbackPath(value), null);
  }
});
