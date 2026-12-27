/**
 * Sign-outs the server hasn't confirmed, e.g. because the phone was offline. Until it does, the
 * account's session lives on, and its notifications keep coming to this phone.
 *
 * Only the session token is kept, in the Keychain / Keystore like the signed-in one, and only to
 * end that session. Ending it also removes the push token it registered, and nothing else: if the
 * phone is signed in again by then, the new session's notifications stay on.
 */
const KEY = 'splitpro.pendingSignOuts';
const RETRY_MS = 30_000;

interface Storage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

const parseTokens = (raw: string | null): string[] => {
  try {
    const tokens: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(tokens) ? tokens.filter((token) => 'string' === typeof token) : [];
  } catch {
    return [];
  }
};

/** Whether sending it again could work: no answer, too many requests, or a server error. */
const isTemporary = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return 'number' !== typeof status || 400 > status || 429 === status || 500 <= status;
};

export const createPendingSignOuts = (
  storage: Storage,
  send: (sessionToken: string, pushToken?: string | null) => Promise<unknown>,
  retryLater: (retry: () => void) => void = (retry) => setTimeout(retry, RETRY_MS),
) => {
  let lastChange: Promise<unknown> = Promise.resolve();
  let retryPlanned = false;

  const read = async () => parseTokens(await storage.getItem(KEY));

  /** One change at a time, so two can't overwrite each other. */
  const change = (update: (tokens: string[]) => string[]) => {
    const next = lastChange.then(async () => {
      const tokens = update(await read());
      await (tokens.length
        ? storage.setItem(KEY, JSON.stringify(tokens))
        : storage.removeItem(KEY));
    });
    lastChange = next.catch(() => undefined);
    return next;
  };

  /** Whether the server is done with this session. */
  const attempt = async (sessionToken: string, pushToken?: string | null) => {
    try {
      await send(sessionToken, pushToken);
    } catch (error) {
      if (isTemporary(error)) {
        return false;
      }
    }

    await change((tokens) => tokens.filter((token) => token !== sessionToken)).catch(console.warn);
    return true;
  };

  const planRetry = () => {
    if (retryPlanned) {
      return;
    }

    retryPlanned = true;
    retryLater(() => {
      retryPlanned = false;
      retry().catch(console.warn);
    });
  };

  /** Sends what is left. Call it whenever the connection may be back. */
  const retry = async () => {
    const results = await Promise.all((await read()).map((token) => attempt(token)));

    if (results.includes(false)) {
      planRetry();
    }
  };

  return {
    retry,

    /** Whether this session was signed out, even if the server doesn't know yet. */
    has: async (sessionToken: string) => (await read()).includes(sessionToken),

    /**
     * Ends the session on the server, or keeps it for later and returns `false`. It is saved before
     * sending, so closing the app meanwhile doesn't lose it.
     */
    signOut: async (sessionToken: string, pushToken?: string | null) => {
      await change((tokens) => [...new Set([...tokens, sessionToken])]).catch(console.warn);
      const done = await attempt(sessionToken, pushToken);

      if (!done) {
        planRetry();
      }
      return done;
    },
  };
};
