import { create } from 'zustand';

import { type SessionUser, type SignInResult, signOutSession } from '@/lib/authApi';
import { createPendingSignOuts } from '@/lib/pendingSignOuts';
import { forgetRegisteredPushToken, getRegisteredPushToken, stopPushOnDevice } from '@/lib/push';
import { storage } from '@/lib/storage';
import { loadWhatsNew } from '@/lib/whatsNew';
import { useRecentCurrencies } from '@/store/recentCurrencies';
import { clearAddExpenseUser } from '@/store/userState';

const TOKEN_KEY = 'splitpro.sessionToken';
const USER_KEY = 'splitpro.sessionUser';

const pendingSignOuts = createPendingSignOuts(storage, signOutSession);

/** Sends sign-outs that never reached the server. Call it whenever the connection may be back. */
export const retrySignOuts = () => {
  pendingSignOuts.retry().catch(console.warn);
};

type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

interface AuthState {
  status: AuthStatus;
  token: string | null;
  /** The user returned at sign-in. Use `api.user.me` for fresh data. */
  user: SessionUser | null;
  /** Reads the saved session on app start. */
  hydrate: () => Promise<void>;
  signIn: (result: SignInResult) => Promise<void>;
  /** Revokes the session on the server, now or once it can be reached, and forgets it locally. */
  signOut: () => Promise<void>;
  /** Forgets the session without calling the server, e.g. after a 401. */
  clearSession: () => Promise<void>;
  /** After deleting the account, which already ended its sessions and push tokens on the server. */
  forgetDeletedAccount: () => Promise<void>;
}

const parseUser = (raw: string | null): SessionUser | null => {
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
};

export const useAuthStore = create<AuthState>()((set, get) => ({
  status: 'loading',
  token: null,
  user: null,

  hydrate: async () => {
    const [token, rawUser] = await Promise.all([
      storage.getItem(TOKEN_KEY),
      storage.getItem(USER_KEY),
    ]).catch(() => [null, null]);

    // The app was closed while signing out
    if (token && (await pendingSignOuts.has(token).catch(() => false))) {
      await stopPushOnDevice().catch(console.warn);
      await get().clearSession();
      return;
    }

    if (!token) {
      set({ status: 'signedOut', token: null, user: null });
      return;
    }

    const user = parseUser(rawUser);
    if (user) {
      loadWhatsNew(user.id).catch(console.warn);
    }
    set({ status: 'signedIn', token, user });
  },

  signIn: async ({ token, user }) => {
    await storage.setItem(TOKEN_KEY, token);
    await storage.setItem(USER_KEY, JSON.stringify(user));
    loadWhatsNew(user.id, true).catch(console.warn);
    set({ status: 'signedIn', token, user });
  },

  signOut: async () => {
    const { token, clearSession } = get();

    if (token) {
      const pushToken = await getRegisteredPushToken().catch(() => null);
      if (!(await pendingSignOuts.signOut(token, pushToken))) {
        await stopPushOnDevice().catch(console.warn);
      }
      await forgetRegisteredPushToken().catch(console.warn);
    }

    await clearSession();
  },

  forgetDeletedAccount: async () => {
    await forgetRegisteredPushToken().catch(console.warn);
    await get().clearSession();
  },

  clearSession: async () => {
    // Every sign-out path (sign out, a 401, a deleted account) ends here: forget this user's state.
    clearAddExpenseUser();
    useRecentCurrencies.getState().clear();
    set({ status: 'signedOut', token: null, user: null });
    await Promise.all([storage.removeItem(TOKEN_KEY), storage.removeItem(USER_KEY)]).catch(
      console.warn,
    );
  },
}));

/** The current token, for non-React code such as the tRPC link. */
export const getAuthToken = () => useAuthStore.getState().token;
