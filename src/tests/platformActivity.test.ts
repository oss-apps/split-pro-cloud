import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  classifyPlatform,
  createPlatformDayDedup,
  recordPlatformDay,
} from '~/server/platformActivity';

void describe('classifyPlatform', () => {
  void it('recognises the iOS app', () => {
    [
      'SplitPro/42 CFNetwork/3826.500.131 Darwin/24.5.0',
      'SplitPro/1 CFNetwork/1568.100.1 Darwin/24.0.0',
      // A dev build with a different display name
      'SplitPro%20Dev/7 CFNetwork/3826.500.131 Darwin/24.5.0',
    ].forEach((ua) => assert.equal(classifyPlatform(ua), 'IOS', ua));
  });

  void it('recognises the Android app', () => {
    ['okhttp/4.12.0', 'okhttp/5.1.0', 'OkHttp/4.9.2'].forEach((ua) =>
      assert.equal(classifyPlatform(ua), 'ANDROID', ua),
    );
  });

  void it('counts desktop and mobile browsers as web', () => {
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      // The installed PWA and in-app web views are browsers too
      'Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
    ].forEach((ua) => assert.equal(classifyPlatform(ua), 'WEB', ua));
  });

  void it('counts nothing for missing, empty or other user agents', () => {
    [
      undefined,
      '',
      '   ',
      'splitpro-hq/1',
      'curl/8.7.1',
      'node-fetch/1.0',
      'Expo/2.32 CFNetwork-nope',
      'Mozilla/4.0',
    ].forEach((ua) => assert.equal(classifyPlatform(ua), null, String(ua)));
  });

  void it('uses the first of repeated headers', () => {
    assert.equal(classifyPlatform(['okhttp/4.12.0', 'Mozilla/5.0 (X11)']), 'ANDROID');
    assert.equal(classifyPlatform([]), null);
  });
});

void describe('createPlatformDayDedup', () => {
  const day1 = new Date('2026-11-28T00:00:01Z');
  const day1Late = new Date('2026-11-28T23:59:59Z');
  const day2 = new Date('2026-11-29T00:00:00Z');

  void it('claims each user and platform once a UTC day', () => {
    const dedup = createPlatformDayDedup();
    assert.equal(dedup.claim(1, 'IOS', day1), true);
    assert.equal(dedup.claim(1, 'IOS', day1Late), false);
    // Another platform or user is separate
    assert.equal(dedup.claim(1, 'WEB', day1), true);
    assert.equal(dedup.claim(2, 'IOS', day1), true);
    assert.equal(dedup.size, 3);
    // A new day starts over, and drops the old day's pairs
    assert.equal(dedup.claim(1, 'IOS', day2), true);
    assert.equal(dedup.size, 1);
  });

  void it('can claim a released pair again', () => {
    const dedup = createPlatformDayDedup();
    assert.equal(dedup.claim(1, 'ANDROID', day1), true);
    dedup.release(1, 'ANDROID', day1);
    assert.equal(dedup.claim(1, 'ANDROID', day1), true);
    // Releasing yesterday's pair doesn't touch today's
    dedup.claim(3, 'WEB', day2);
    dedup.release(3, 'WEB', day1);
    assert.equal(dedup.claim(3, 'WEB', day2), false);
  });

  void it('stays bounded', () => {
    const dedup = createPlatformDayDedup(3);
    [1, 2, 3, 4, 5].forEach((id) => assert.equal(dedup.claim(id, 'WEB', day1), true));
    assert.ok(dedup.size <= 3);
  });
});

void describe('recordPlatformDay', () => {
  const now = new Date('2026-11-28T10:00:00Z');

  const fakeDb = (fail = false) => {
    const calls: unknown[][] = [];
    return {
      calls,
      db: {
        $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
          calls.push(values);
          return (fail ? Promise.reject(new Error('down')) : Promise.resolve(1)) as never;
        },
      },
    };
  };

  void it('writes the UTC day, platform and user once', async () => {
    const { db, calls } = fakeDb();
    const seen = createPlatformDayDedup();
    await recordPlatformDay(db, 7, 'IOS', { now, seen });
    await recordPlatformDay(db, 7, 'IOS', { now, seen });
    await recordPlatformDay(db, 7, null, { now, seen });
    await recordPlatformDay(db, 7, undefined, { now, seen });
    assert.deepEqual(calls, [['2026-11-28', 'IOS', 7]]);
  });

  void it('never throws, and tries again after a failed write', async () => {
    const failing = fakeDb(true);
    const seen = createPlatformDayDedup();
    const originalDebug = console.debug;
    const logged: unknown[] = [];
    console.debug = (...args: unknown[]) => logged.push(args);
    try {
      await recordPlatformDay(failing.db, 7, 'WEB', { now, seen });
      assert.equal(logged.length, 1);
    } finally {
      console.debug = originalDebug;
    }

    const working = fakeDb();
    await recordPlatformDay(working.db, 7, 'WEB', { now, seen });
    assert.equal(working.calls.length, 1);
  });
});
