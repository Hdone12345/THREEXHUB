/**
 * Local persistence helper for in-progress / pending transactions and form drafts keyed by uid.
 * Prevents duplicate submissions or "missing generation" confusion if the user refreshes or drops
 * offline mid-request; automatically reconciles and clears entries once confirmed in Firestore.
 */

export interface PendingTransactionEntry {
  id: string;
  service: string;
  label: string;
  target: string;
  amount: number;
  startedAtMs: number;
  reference?: string;
}

const PREFIX = '3xhub_pending_tx_v1:';
const DRAFT_PREFIX = '3xhub_form_draft_v1:';
const MAX_PENDING_AGE_MS = 10 * 60 * 1000; // 10 minutes auto-expiry safety

function safeUidKey(uid: string): string {
  return String(uid || 'anon')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
}

export function loadPendingTransactions(uid: string): PendingTransactionEntry[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${safeUidKey(uid)}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingTransactionEntry[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    const fresh = parsed.filter(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.startedAtMs === 'number' &&
        now - item.startedAtMs < MAX_PENDING_AGE_MS
    );
    if (fresh.length !== parsed.length) {
      savePendingTransactions(uid, fresh);
    }
    return fresh;
  } catch {
    return [];
  }
}

function savePendingTransactions(uid: string, list: PendingTransactionEntry[]): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    const key = `${PREFIX}${safeUidKey(uid)}`;
    if (list.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(list.slice(0, 10)));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function addPendingTransaction(
  uid: string,
  entry: Omit<PendingTransactionEntry, 'id' | 'startedAtMs'>
): PendingTransactionEntry {
  const item: PendingTransactionEntry = {
    ...entry,
    id: `ptx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    startedAtMs: Date.now(),
  };
  if (uid) {
    const existing = loadPendingTransactions(uid);
    savePendingTransactions(uid, [item, ...existing]);
  }
  return item;
}

export function removePendingTransaction(uid: string, pendingId: string): void {
  if (!uid || !pendingId) return;
  const existing = loadPendingTransactions(uid);
  const next = existing.filter((item) => item.id !== pendingId);
  savePendingTransactions(uid, next);
}

export function reconcilePendingTransactionsWithReferences(
  uid: string,
  confirmedReferences: Set<string>,
  confirmedTargets?: Set<string>
): PendingTransactionEntry[] {
  if (!uid) return [];
  const existing = loadPendingTransactions(uid);
  if (existing.length === 0) return [];
  const next = existing.filter((item) => {
    if (item.reference && confirmedReferences.has(item.reference)) return false;
    if (confirmedTargets && item.target && confirmedTargets.has(item.target)) return false;
    return true;
  });
  if (next.length !== existing.length) {
    savePendingTransactions(uid, next);
  }
  return next;
}

export function saveFormDraft<T extends Record<string, unknown>>(
  uid: string,
  formKey: string,
  draft: T
): void {
  if (typeof window === 'undefined' || !uid || !formKey) return;
  try {
    window.localStorage.setItem(
      `${DRAFT_PREFIX}${safeUidKey(uid)}:${formKey}`,
      JSON.stringify({ ...draft, _savedAt: Date.now() })
    );
  } catch {
    // ignore storage errors
  }
}

export function loadFormDraft<T extends Record<string, unknown>>(
  uid: string,
  formKey: string
): Partial<T> | null {
  if (typeof window === 'undefined' || !uid || !formKey) return null;
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${safeUidKey(uid)}:${formKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<T> & { _savedAt?: number };
    if (parsed._savedAt && Date.now() - parsed._savedAt > 24 * 60 * 60 * 1000) {
      clearFormDraft(uid, formKey);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearFormDraft(uid: string, formKey: string): void {
  if (typeof window === 'undefined' || !uid || !formKey) return;
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}${safeUidKey(uid)}:${formKey}`);
  } catch {
    // ignore
  }
}
