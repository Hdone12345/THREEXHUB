import { auth } from '../firebase';

export const SESSION_STORAGE_KEY = '3xhub_live_session_token';
export const USER_PROFILE_STORAGE_KEY = '3xhub_live_user_profile';
export const LAST_IDENTIFIER_STORAGE_KEY = '3xhub_last_identifier';

type TokenListener = (token: string | null) => void;
const tokenListeners = new Set<TokenListener>();

let inMemorySessionToken: string | null = null;
let pendingRefreshPromise: Promise<string | null> | null = null;

export function getStoredSessionToken(): string | null {
  if (inMemorySessionToken) return inMemorySessionToken;
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (stored && stored.trim()) {
      inMemorySessionToken = stored.trim();
      return inMemorySessionToken;
    }
  } catch {
    // ignore storage restrictions
  }
  return null;
}

export function setStoredSessionToken(token: string | null): void {
  const cleaned = token && token.trim() ? token.trim() : null;
  inMemorySessionToken = cleaned;
  if (typeof window !== 'undefined') {
    try {
      if (cleaned) {
        window.localStorage.setItem(SESSION_STORAGE_KEY, cleaned);
      } else {
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {
      // ignore storage restrictions
    }
  }
  for (const listener of tokenListeners) {
    try {
      listener(cleaned);
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeSessionToken(listener: TokenListener): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

async function getActiveFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) return null;
    const idToken = await currentUser.getIdToken(forceRefresh);
    return idToken || null;
  } catch {
    return null;
  }
}

async function resolveBearerToken(): Promise<string | null> {
  const existing = getStoredSessionToken();
  if (existing) return existing;
  const fbToken = await getActiveFirebaseIdToken(false);
  if (fbToken) return fbToken;
  return null;
}

/**
 * Attempts to silently refresh or re-issue a signed 3X Hub session token using
 * the HttpOnly session cookie, existing valid token, or active Firebase Auth session.
 */
export async function refreshLiveSession(): Promise<string | null> {
  if (pendingRefreshPromise) {
    return pendingRefreshPromise;
  }

  pendingRefreshPromise = (async () => {
    try {
      const firebaseIdToken = await getActiveFirebaseIdToken(true);
      const existingToken = getStoredSessionToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      };
      const authCandidate = firebaseIdToken || existingToken;
      if (authCandidate) {
        headers.Authorization = `Bearer ${authCandidate}`;
      }

      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(firebaseIdToken ? { firebaseIdToken } : {}),
      });

      if (!res.ok) {
        return null;
      }

      const data = (await res.json().catch(() => null)) as { token?: string } | null;
      if (data?.token && typeof data.token === 'string') {
        setStoredSessionToken(data.token);
        return data.token;
      }

      if (firebaseIdToken) {
        setStoredSessionToken(firebaseIdToken);
        return firebaseIdToken;
      }
      return null;
    } catch {
      return null;
    } finally {
      pendingRefreshPromise = null;
    }
  })();

  return pendingRefreshPromise;
}

export interface ApiFetchOptions extends RequestInit {
  /** Override token if explicitly provided */
  tokenOverride?: string | null;
  /** Disable automatic silent refresh + 1-time retry on 401 */
  skipAuthRetry?: boolean;
}

/**
 * Unified API request helper for all 3X Hub protected and public API calls.
 * Always attaches:
 *  - Authorization: Bearer <session_token | firebase_id_token>
 *  - X-Requested-With: XMLHttpRequest
 *  - credentials: 'include' (for HttpOnly session cookie)
 * On 401, silently refreshes the session once and retries the request automatically.
 */
export async function apiFetch(
  input: string,
  options: ApiFetchOptions = {}
): Promise<Response> {
  const { tokenOverride, skipAuthRetry = false, headers: rawHeaders, ...rest } = options;

  const resolveCloudUidHeader = (): string | null => {
    const fbUid = auth.currentUser?.uid;
    if (fbUid && fbUid.trim()) return fbUid.trim();
    if (typeof window === 'undefined') return null;
    try {
      const raw = window.localStorage.getItem(USER_PROFILE_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { username?: string; email?: string; id?: string };
      const candidate = parsed?.username || parsed?.email || parsed?.id || '';
      return candidate.trim() ? candidate.trim() : null;
    } catch {
      return null;
    }
  };

  const buildHeaders = (token: string | null): Headers => {
    const merged = new Headers(rawHeaders || undefined);
    if (!merged.has('X-Requested-With')) {
      merged.set('X-Requested-With', 'XMLHttpRequest');
    }
    if (!merged.has('X-Cloud-Uid')) {
      const cloudUid = resolveCloudUidHeader();
      if (cloudUid) {
        merged.set('X-Cloud-Uid', cloudUid);
      }
    }
    if (rest.body && typeof rest.body === 'string' && !merged.has('Content-Type')) {
      merged.set('Content-Type', 'application/json');
    }
    if (token) {
      merged.set('Authorization', `Bearer ${token}`);
    }
    return merged;
  };

  let token = tokenOverride !== undefined ? tokenOverride : await resolveBearerToken();

  // If no token in localStorage or Firebase yet, try a silent refresh from HttpOnly cookie first
  if (!token && !skipAuthRetry) {
    token = await refreshLiveSession();
  }

  const firstResponse = await fetch(input, {
    ...rest,
    credentials: 'include',
    headers: buildHeaders(token),
  });

  if (firstResponse.status !== 401 || skipAuthRetry) {
    return firstResponse;
  }

  // Silently refresh session token once and automatically retry the request
  const refreshedToken = await refreshLiveSession();
  if (!refreshedToken) {
    return firstResponse;
  }

  return fetch(input, {
    ...rest,
    credentials: 'include',
    headers: buildHeaders(refreshedToken),
  });
}
