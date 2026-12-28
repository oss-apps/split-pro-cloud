/**
 * Expo's fetch never times out: it turns off the native timeouts on iOS and Android, so on a dead
 * connection a screen would load forever. This fails a query once it has received nothing for
 * `stallMs`, and React Query retries it (once, see ApiProvider).
 *
 * It counts silence, not total time, so a long history on a slow connection is never cut off while
 * it still arrives. Each request counts its own, so a working one can't keep a dead one waiting.
 *
 * Only for tRPC queries, which are GETs. Mutations (POSTs) pass through: a save that timed out may
 * have gone through.
 */
const STALL_MS = 20_000;

class StalledError extends Error {}

/** tRPC wraps what the fetch throws. */
export const isStalledError = (error: unknown) =>
  error instanceof Error && error.cause instanceof StalledError;

export const createQueryFetch =
  (stallMs: number) => async (url: RequestInfo | URL, init?: RequestInit) => {
    if ('GET' !== init?.method) {
      return fetch(url, init);
    }

    const controller = new AbortController();
    const abort = () => controller.abort();
    init.signal?.addEventListener('abort', abort);
    let lastProgress = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const stalled = new Promise<never>((_, reject) => {
      const check = () => {
        const left = lastProgress + stallMs - Date.now();

        if (0 < left) {
          timer = setTimeout(check, left);
          return;
        }

        reject(new StalledError('Could not reach SplitPro. Check your connection.'));
        abort();
      };
      check();
    });

    const readText = async () => {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let text = '';
      lastProgress = Date.now();
      let chunk = await reader?.read();

      while (chunk?.value) {
        lastProgress = Date.now();
        text += decoder.decode(chunk.value, { stream: true });
        chunk = await reader?.read();
      }

      return text + decoder.decode();
    };

    try {
      const text = await Promise.race([readText(), stalled]);
      return { json: async (): Promise<unknown> => JSON.parse(text) };
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abort);
    }
  };

export const queryFetch = createQueryFetch(STALL_MS);
