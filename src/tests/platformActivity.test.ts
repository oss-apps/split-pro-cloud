import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import {
  type PlatformDay,
  classifyPlatform,
  createPlatformDayDedup,
  createPlatformRecorder,
  flushDatabaseUrl,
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

  void it('never gives a claim back', () => {
    const dedup = createPlatformDayDedup();
    assert.equal(dedup.claim(1, 'ANDROID', day1), true);
    assert.equal(dedup.claim(1, 'ANDROID', day1Late), false);
    assert.equal('release' in dedup, false);
  });

  void it('stays bounded', () => {
    const dedup = createPlatformDayDedup(3);
    [1, 2, 3, 4, 5].forEach((id) => assert.equal(dedup.claim(id, 'WEB', day1), true));
    assert.ok(dedup.size <= 3);
  });
});

void describe('createPlatformRecorder', () => {
  const now = new Date('2026-11-28T10:00:00Z');
  const getDb = () => ({}) as never;

  /** A write that records its batches and finishes when told to. */
  const controlledWrite = () => {
    const batches: PlatformDay[][] = [];
    let finish: (error?: Error) => void = () => undefined;
    const write = (_db: unknown, rows: PlatformDay[]) => {
      batches.push(rows);
      return new Promise<void>((resolve, reject) => {
        finish = (error) => (error ? reject(error) : resolve());
      });
    };
    return { batches, write, finish: (error?: Error) => finish(error) };
  };

  const instantWrite = () => {
    const batches: PlatformDay[][] = [];
    return {
      batches,
      write: async (_db: unknown, rows: PlatformDay[]) => {
        batches.push(rows);
      },
    };
  };

  void it('only notes requests in memory, once per user, platform and day', async () => {
    const { batches, write } = instantWrite();
    const recorder = createPlatformRecorder({ getDb, write });
    assert.equal(recorder.running, false);

    recorder.record(7, 'IOS', now);
    recorder.record(7, 'IOS', now);
    recorder.record(7, 'WEB', now);
    recorder.record(8, null, now);
    recorder.record(8, undefined, now);
    assert.equal(recorder.pendingSize, 2);
    assert.deepEqual(batches, []);
    assert.equal(recorder.running, true);

    await recorder.flush();
    recorder.stop();
    assert.deepEqual(batches, [
      [
        { day: '2026-11-28', platform: 'IOS', userId: 7 },
        { day: '2026-11-28', platform: 'WEB', userId: 7 },
      ],
    ]);
    assert.equal(recorder.pendingSize, 0);
    // Nothing pending: no write
    await recorder.flush();
    assert.equal(batches.length, 1);
  });

  void it('runs one flush at a time, and later requests go in the next one', async () => {
    const pending = controlledWrite();
    const recorder = createPlatformRecorder({ getDb, write: pending.write });
    recorder.record(1, 'WEB', now);
    const first = recorder.flush();
    recorder.record(2, 'WEB', now);
    // Skipped while the first is running
    const second = recorder.flush();
    assert.equal(pending.batches.length, 1);
    pending.finish();
    await Promise.all([first, second]);
    recorder.stop();
    assert.equal(recorder.pendingSize, 1);

    const next = instantWrite();
    const recorder2 = createPlatformRecorder({ getDb, write: next.write });
    recorder2.record(2, 'WEB', now);
    await recorder2.flush();
    recorder2.stop();
    assert.deepEqual(next.batches, [[{ day: '2026-11-28', platform: 'WEB', userId: 2 }]]);
  });

  void it('drops a failed batch and never tries those pairs again that day', async () => {
    const failing = controlledWrite();
    const recorder = createPlatformRecorder({ getDb, write: failing.write });
    const logged: unknown[] = [];
    const debug = mock.method(console, 'debug', (...args: unknown[]) => logged.push(args));
    try {
      recorder.record(1, 'ANDROID', now);
      const flushing = recorder.flush();
      failing.finish(new Error('canceling statement due to lock timeout'));
      // Never throws
      await flushing;
      assert.equal(logged.length, 1);
    } finally {
      debug.mock.restore();
    }

    recorder.record(1, 'ANDROID', now);
    assert.equal(recorder.pendingSize, 0);
    await recorder.flush();
    recorder.stop();
    assert.equal(failing.batches.length, 1);
  });

  void it('drops new pairs past the cap, unclaimed, so they fit in after a flush', async () => {
    const { batches, write } = instantWrite();
    const recorder = createPlatformRecorder({ getDb, write, maxPending: 2 });
    recorder.record(1, 'WEB', now);
    recorder.record(2, 'WEB', now);
    recorder.record(3, 'WEB', now);
    assert.equal(recorder.pendingSize, 2);
    await recorder.flush();
    recorder.record(3, 'WEB', now);
    await recorder.flush();
    recorder.stop();
    assert.deepEqual(
      batches.map((batch) => batch.map(({ userId }) => userId)),
      [[1, 2], [3]],
    );
  });

  void it("flushes on its interval, with an unref'd timer", async () => {
    mock.timers.enable(['setInterval']);
    try {
      const { batches, write } = instantWrite();
      const recorder = createPlatformRecorder({ getDb, write, intervalMs: 30_000 });
      recorder.record(1, 'IOS', now);
      mock.timers.tick(29_999);
      assert.equal(batches.length, 0);
      mock.timers.tick(1);
      // The tick started the flush: this waits for it rather than starting another
      assert.equal(recorder.pendingSize, 0);
      await recorder.flush();
      assert.equal(batches.length, 1);
      recorder.stop();
      assert.equal(recorder.running, false);
    } finally {
      mock.timers.reset();
    }

    // A real timer that's left running doesn't keep this test process alive
    const unstopped = createPlatformRecorder({ getDb, write: instantWrite().write });
    unstopped.record(1, 'IOS', now);
    assert.equal(unstopped.running, true);
  });

  void it('starts no timer during a Next build', () => {
    const phase = process.env.NEXT_PHASE;
    process.env.NEXT_PHASE = 'phase-production-build';
    try {
      const recorder = createPlatformRecorder({ getDb, write: instantWrite().write });
      recorder.record(1, 'WEB', now);
      assert.equal(recorder.running, false);
    } finally {
      if (undefined === phase) {
        delete process.env.NEXT_PHASE;
      } else {
        process.env.NEXT_PHASE = phase;
      }
    }
  });
});

void describe('flushDatabaseUrl', () => {
  void it('limits the flusher to one connection, keeping the other params', () => {
    const url = new URL(
      flushDatabaseUrl(
        'postgresql://user:p%40ss@db.example.com:5432/split?schema=public&sslmode=require&connection_limit=20',
      ),
    );
    assert.equal(url.username, 'user');
    assert.equal(url.password, 'p%40ss');
    assert.equal(url.host, 'db.example.com:5432');
    assert.equal(url.pathname, '/split');
    assert.equal(url.searchParams.get('schema'), 'public');
    assert.equal(url.searchParams.get('sslmode'), 'require');
    assert.deepEqual(url.searchParams.getAll('connection_limit'), ['1']);
    assert.equal(url.searchParams.get('pool_timeout'), '2');
  });

  void it('adds the params to a URL without any', () => {
    assert.equal(
      flushDatabaseUrl('postgresql://u:p@localhost:5432/split'),
      'postgresql://u:p@localhost:5432/split?connection_limit=1&pool_timeout=2',
    );
  });
});

void describe('createPlatformRecorder with no database', () => {
  void it('drops the batch when the client can not be made', async () => {
    const debug = mock.method(console, 'debug', () => undefined);
    let wrote = false;
    const recorder = createPlatformRecorder({
      getDb: () => {
        throw new Error('DATABASE_URL is not set');
      },
      write: async () => {
        wrote = true;
      },
    });
    try {
      recorder.record(1, 'WEB', new Date('2026-11-28T10:00:00Z'));
      await recorder.flush();
      recorder.stop();
      assert.equal(wrote, false);
      assert.equal(recorder.pendingSize, 0);
      assert.equal(debug.mock.callCount(), 1);
    } finally {
      debug.mock.restore();
    }
  });
});
