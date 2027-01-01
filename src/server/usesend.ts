/**
 * Sends emails in batches through useSend's REST API (https://docs.usesend.com).
 *
 * - POST /v1/emails/batch takes up to 100 emails per request:
 *   https://docs.usesend.com/api-reference/emails/batch-email
 * - Optional `Idempotency-Key`: the same key and body within 24 hours returns the first result
 *   without sending again; the same key while that request is still running gets a 409.
 * - Requests are rate limited per team (2 a second unless useSend raised it). Over the limit the
 *   API answers 429 with `Retry-After` in seconds, before doing anything else, so the same request
 *   can be sent again after that wait. (useSend's source: apps/web/src/server/public-api/rate-limit.ts)
 *
 * Plain `fetch` rather than the usesend-js SDK: the SDK returns neither the HTTP status nor the
 * `Retry-After` header, and both decide whether an email may already have gone out.
 */

export const USESEND_API_URL = 'https://app.usesend.com/api';
/** The most emails POST /v1/emails/batch accepts in one request. */
export const USESEND_BATCH_LIMIT = 100;

/** A 429 asking to wait longer than this ends the run instead; the next run picks it up. */
const MAX_RATE_LIMIT_WAIT_MS = 60_000;
/** 429s in a row for one batch before giving up for this run. */
const MAX_RATE_LIMIT_WAITS = 30;
const REQUEST_TIMEOUT_MS = 60_000;
/** Connection errors that mean the request never reached useSend. */
const NOT_CONNECTED_CODES = ['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN'];

export type OutgoingEmail = {
  to: string;
  from: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
};

export type BatchResult =
  /** useSend accepted every email (one id each). */
  | { kind: 'sent'; emailIds: string[] }
  /** useSend certainly sent none of them: safe to try again. */
  | { kind: 'failed'; status?: number; code: string; detail?: string }
  /** Some or all may have gone out: never try again. */
  | { kind: 'uncertain'; status?: number; code: string; detail?: string }
  /** Still rate limited after waiting as told, told to wait too long, or stopped. Nothing was sent. */
  | { kind: 'rate-limited' };

export type SendBatchOptions = {
  apiKey: string;
  /** Same key for the same emails: a repeated request never sends twice. At most 256 characters. */
  idempotencyKey: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Asked after each wait for a 429, before sending again; false stops (e.g. the kill switch). */
  shouldContinue?: () => Promise<boolean>;
  now?: () => number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `Retry-After` in milliseconds: delta-seconds or an HTTP date (RFC 9110). Null when missing. */
export const retryAfterMs = (value: string | null, now: number) => {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
};

const responseError = async (response: Response) => {
  const fallback = `HTTP_${response.status}`;
  try {
    const body = (await response.json()) as { error?: { code?: unknown; message?: unknown } };
    const { code, message } = body.error ?? {};
    // Redact whole tokens before truncating so even a long address can't leak a prefix.
    const detail =
      'string' === typeof message
        ? message
            .replace(/(^|\s)\S*@\S*/g, '$1[email]')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 160)
        : '';
    return {
      code: 'string' === typeof code && /^[\w-]{1,64}$/.test(code) ? code : fallback,
      ...(detail && { detail }),
    };
  } catch {
    return { code: fallback };
  }
};

const connectionCode = (error: unknown) => {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return 'string' === typeof cause?.code ? cause.code : null;
};

/**
 * Sends up to 100 emails in one request and says whether they went out. Waits on a 429 for as long
 * as useSend asks, then sends the same request again.
 */
export const sendBatch = async (
  emails: OutgoingEmail[],
  {
    apiKey,
    idempotencyKey,
    baseUrl = USESEND_API_URL,
    fetch: fetchImpl = fetch,
    sleep = defaultSleep,
    shouldContinue = async () => true,
    now = Date.now,
  }: SendBatchOptions,
): Promise<BatchResult> => {
  if (0 === emails.length || USESEND_BATCH_LIMIT < emails.length) {
    throw new Error(`A batch takes 1 to ${USESEND_BATCH_LIMIT} emails, not ${emails.length}`);
  }
  const body = JSON.stringify(emails);

  for (let waits = 0; ; waits += 1) {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/v1/emails/batch`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const code = connectionCode(error);
      // Only a request that never connected is known not to have been sent.
      return code && NOT_CONNECTED_CODES.includes(code)
        ? { kind: 'failed', code }
        : { kind: 'uncertain', code: code ?? (error instanceof Error ? error.name : 'unknown') };
    }

    if (response.ok) {
      try {
        const { data } = (await response.json()) as { data?: { emailId?: unknown }[] };
        const emailIds = (data ?? []).map((item) => item.emailId);
        // useSend skips an email it couldn't save and still answers 200, so a short list doesn't
        // say which ones went out.
        if (emailIds.length === emails.length && emailIds.every((id) => 'string' === typeof id)) {
          return { kind: 'sent', emailIds: emailIds as string[] };
        }
        return { kind: 'uncertain', status: response.status, code: 'PARTIAL_RESPONSE' };
      } catch {
        return { kind: 'uncertain', status: response.status, code: 'UNREADABLE_RESPONSE' };
      }
    }

    if (429 === response.status) {
      const wait = retryAfterMs(response.headers.get('Retry-After'), now());
      if (null === wait || MAX_RATE_LIMIT_WAIT_MS < wait || MAX_RATE_LIMIT_WAITS <= waits) {
        return { kind: 'rate-limited' };
      }
      await sleep(wait);
      if (!(await shouldContinue())) {
        return { kind: 'rate-limited' };
      }
      continue;
    }

    const error = await responseError(response);
    // 409: the same idempotency key is still being processed, so it may go out. 5xx: useSend may
    // have queued some before failing. Any other 4xx is refused before anything is queued.
    if (409 === response.status || 500 <= response.status || 400 > response.status) {
      return { kind: 'uncertain', status: response.status, ...error };
    }
    return { kind: 'failed', status: response.status, ...error };
  }
};
