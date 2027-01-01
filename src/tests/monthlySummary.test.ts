import assert from 'node:assert/strict';
import { test } from 'node:test';

import { type NextApiRequest, type NextApiResponse } from 'next';

import { MONTHLY_SUMMARY_BATCH_SIZE } from '~/server/monthlySummary/config';
import { monthlySummarySubject } from '~/server/monthlySummary/email';
import { buildMonthlySummary } from '~/server/monthlySummary/summary';
import {
  signUnsubscribeToken,
  unsubscribeUrls,
  verifyUnsubscribeToken,
} from '~/server/monthlySummary/unsubscribe';
import { type OutgoingEmail, USESEND_BATCH_LIMIT, retryAfterMs, sendBatch } from '~/server/usesend';

const SECRET = 'test-secret';
const SENDER = 'SplitPro <summary@updates.splitpro.app>';

// Validate the sender even when CI normally skips environment validation.
delete process.env.SKIP_ENV_VALIDATION;
process.env.DATABASE_URL ??= 'postgresql://localhost/splitpro_test';
process.env.NEXTAUTH_URL = 'https://splitpro.test';
process.env.MONTHLY_SUMMARY_FROM_EMAIL = SENDER;
const { env } = await import('~/env');

void test('an unsubscribe link only works for the person it was made for', () => {
  const token = signUnsubscribeToken(42, SECRET);
  assert.equal(verifyUnsubscribeToken('42', token, SECRET), 42);

  // Someone else's id with this token, or this id with someone else's token.
  assert.equal(verifyUnsubscribeToken('43', token, SECRET), null);
  assert.equal(verifyUnsubscribeToken('42', signUnsubscribeToken(43, SECRET), SECRET), null);
  // Made with another secret, made up, tampered with, or the wrong shape.
  assert.equal(verifyUnsubscribeToken('42', signUnsubscribeToken(42, 'other'), SECRET), null);
  assert.equal(verifyUnsubscribeToken('42', 'A'.repeat(43), SECRET), null);
  const flipped = `${token.slice(0, -1)}${'A' === token.at(-1) ? 'B' : 'A'}`;
  assert.equal(verifyUnsubscribeToken('42', flipped, SECRET), null);
  assert.equal(verifyUnsubscribeToken('42', `${token}x`, SECRET), null);
  assert.equal(verifyUnsubscribeToken('042', token, SECRET), null);
  assert.equal(verifyUnsubscribeToken(['42'], token, SECRET), null);
  // No secret configured: nothing is valid.
  assert.equal(verifyUnsubscribeToken('42', token, undefined), null);

  const urls = unsubscribeUrls('https://splitpro.app/', 42, SECRET);
  assert.equal(urls.page, `https://splitpro.app/unsubscribe?u=42&t=${token}`);
  assert.equal(urls.oneClick, `https://splitpro.app/api/email/unsubscribe?u=42&t=${token}`);
});

void test("analytics never gets an unsubscribe link's token", async (t) => {
  const { default: handler } = await import('~/pages/api/stats/send');
  const forwarded: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    forwarded.push(String(init.body));
    return new Response('{}');
  });
  const res = { setHeader: () => res, status: () => res, json: () => res, send: () => res };
  const hit = (payload: { url: string; referrer: string }) =>
    handler(
      {
        method: 'POST',
        headers: {},
        socket: {},
        body: { type: 'event', payload },
      } as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    );

  const link = unsubscribeUrls('https://splitpro.app', 42, SECRET).page;
  await hit({ url: link, referrer: '' });
  await hit({ url: '/docs', referrer: link });
  assert.deepEqual(forwarded, []);
  await hit({ url: '/?utm_source=x', referrer: '' });
  assert.equal(forwarded.length, 1);
});

void test('the subject only says settled up when nobody owes anybody', () => {
  const subject = (amounts: number[]) =>
    monthlySummarySubject(
      buildMonthlySummary({
        preferredCurrency: 'USD',
        balances: amounts.map((amount, index) => ({
          friendId: index,
          friendName: `Friend ${index}`,
          friendDeleted: false,
          currency: 'USD',
          amount,
        })),
        activity: { expenses: 1, settlements: 0 },
      }),
      '2026-12',
    );

  assert.equal(subject([]), "December on SplitPro: you're all settled up");
  // Owes one friend what another owes them: the email still lists both.
  assert.equal(subject([1_000, -1_000]), 'December on SplitPro: your balances');
  assert.equal(subject([1_000, -400]), "December on SplitPro: you're owed USD 6.00");
});

const EMAILS: OutgoingEmail[] = [1, 2, 3].map((n) => ({
  to: `person${n}@test.splitpro.app`,
  from: env.MONTHLY_SUMMARY_FROM_EMAIL!,
  subject: 'December on SplitPro',
  html: '<p>Hi</p>',
  text: 'Hi',
}));

type Call = { body: string; key: string | null };

/** A fake useSend: answers each request with the next response, recording what was sent. */
const fakeUseSend = (responses: (() => Response)[]) => {
  const calls: Call[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    calls.push({
      body: String(init.body),
      key: new Headers(init.headers).get('Idempotency-Key'),
    });
    const next = responses.shift();
    if (!next) {
      throw new Error('No more responses');
    }
    return next();
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
};

const ok = (count: number) => () =>
  Response.json({ data: Array.from({ length: count }, (_, i) => ({ emailId: `email-${i}` })) });
const tooMany = (retryAfter?: string) => () =>
  Response.json(
    { error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded.' } },
    { status: 429, headers: retryAfter ? { 'Retry-After': retryAfter } : {} },
  );

void test('the validated sender reaches useSend with its display name intact', async () => {
  assert.equal(env.MONTHLY_SUMMARY_FROM_EMAIL, SENDER);
  const { calls, fetch } = fakeUseSend([ok(3)]);
  await sendBatch(EMAILS, { apiKey: 'k', idempotencyKey: 'sender', fetch });
  assert.equal((JSON.parse(calls[0]!.body) as OutgoingEmail[])[0]?.from, SENDER);
});

void test('monthly summaries use smaller batches than the useSend API limit', () => {
  assert.equal(MONTHLY_SUMMARY_BATCH_SIZE, 25);
  assert.equal(USESEND_BATCH_LIMIT, 100);
});

void test('useSend error details redact addresses before truncation', async () => {
  const message = `Invalid alice@example.org and bob+tag@example.com\n${'x'.repeat(160)}`;
  const { fetch } = fakeUseSend([
    () => Response.json({ error: { code: 'BAD_REQUEST', message } }, { status: 400 }),
  ]);
  assert.deepEqual(await sendBatch(EMAILS, { apiKey: 'k', idempotencyKey: 'x', fetch }), {
    kind: 'failed',
    status: 400,
    code: 'BAD_REQUEST',
    detail: 'Invalid [email] and [email] '.padEnd(160, 'x'),
  });
});

void test('a 429 waits as long as useSend says, then sends the same request again', async () => {
  const { calls, fetch } = fakeUseSend([tooMany('2'), tooMany('1'), ok(3)]);
  const waits: number[] = [];

  const result = await sendBatch(EMAILS, {
    apiKey: 'us_test',
    idempotencyKey: 'batch-1',
    fetch,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });

  assert.deepEqual(result, { kind: 'sent', emailIds: ['email-0', 'email-1', 'email-2'] });
  assert.deepEqual(waits, [2000, 1000]);
  assert.equal(calls.length, 3);
  // The same body and idempotency key every time, so a retry can never send twice.
  assert.ok(calls.every((call) => call.body === calls[0]?.body && 'batch-1' === call.key));
  assert.equal((JSON.parse(calls[0]!.body) as unknown[]).length, 3);

  // An HTTP date works too.
  assert.equal(
    retryAfterMs('Wed, 21 Oct 2026 07:28:05 GMT', Date.UTC(2026, 9, 21, 7, 28, 0)),
    5000,
  );
});

void test('a 429 that cannot be waited out sends nothing and says so', async () => {
  const sleep = async () => {
    throw new Error('should not wait');
  };

  // No Retry-After: nothing to go by, so no guessing.
  const missing = fakeUseSend([tooMany()]);
  assert.deepEqual(
    await sendBatch(EMAILS, { apiKey: 'k', idempotencyKey: 'a', fetch: missing.fetch, sleep }),
    { kind: 'rate-limited' },
  );
  // Longer than a run should hold on for.
  const long = fakeUseSend([tooMany('3600')]);
  assert.deepEqual(
    await sendBatch(EMAILS, { apiKey: 'k', idempotencyKey: 'b', fetch: long.fetch, sleep }),
    { kind: 'rate-limited' },
  );
  assert.equal(missing.calls.length + long.calls.length, 2);
});

void test('only a refusal is a failure; anything that may have gone out is uncertain', async () => {
  const send = async (response: () => Response) =>
    sendBatch(EMAILS, {
      apiKey: 'k',
      idempotencyKey: 'x',
      fetch: fakeUseSend([response]).fetch,
    });
  const error = (status: number, code: string) => () =>
    Response.json({ error: { code, message: '' } }, { status });

  assert.deepEqual(await send(error(400, 'BAD_REQUEST')), {
    kind: 'failed',
    status: 400,
    code: 'BAD_REQUEST',
  });
  assert.deepEqual(await send(error(403, 'FORBIDDEN')), {
    kind: 'failed',
    status: 403,
    code: 'FORBIDDEN',
  });
  assert.equal((await send(error(500, 'INTERNAL_SERVER_ERROR'))).kind, 'uncertain');
  assert.deepEqual(
    await send(() =>
      Response.json({ error: { code: 'user@example.org', message: {} } }, { status: 502 }),
    ),
    { kind: 'uncertain', status: 502, code: 'HTTP_502' },
  );
  assert.equal((await send(() => new Response('Bad gateway', { status: 502 }))).kind, 'uncertain');
  // The same key still being processed.
  assert.equal((await send(error(409, 'NOT_UNIQUE'))).kind, 'uncertain');
  // 200 with fewer ids than emails: some may be missing, so none can be retried.
  assert.deepEqual(await send(ok(2)), {
    kind: 'uncertain',
    status: 200,
    code: 'PARTIAL_RESPONSE',
  });

  const thrown = (code: string) =>
    sendBatch(EMAILS, {
      apiKey: 'k',
      idempotencyKey: 'x',
      fetch: (async () => {
        throw new TypeError('fetch failed', { cause: { code } });
      }) as unknown as typeof fetch,
    });
  assert.equal((await thrown('ECONNREFUSED')).kind, 'failed');
  assert.equal((await thrown('ECONNRESET')).kind, 'uncertain');
  assert.equal((await thrown('UND_ERR_HEADERS_TIMEOUT')).kind, 'uncertain');
});
