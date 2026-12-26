import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { sanitizeStorageSegment } from '../../lib/storageSegment';
import { isValidBvnNumber, normalizeBvnNumber, normalizeNigerianPhone } from '../../lib/verifyplatformConfig';

export type BvnRetrievalStatus = 'pending' | 'completed' | 'failed';

export interface BvnRetrievalRecord {
  docId: string;
  userId: string;
  phoneNumber: string;
  firstName: string;
  lastName: string;
  retrievedBvn: string | null;
  status: BvnRetrievalStatus;
  amount: number;
  reference: string;
  providerTransactionId: string;
  providerTicketId: string;
  statusMessage: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
  updatedAtMs: number;
}

function formatTimestamp(value: unknown): { label: string; ms: number } {
  let d: Date | null = null;
  if (value instanceof Timestamp) {
    d = value.toDate();
  } else if (
    value &&
    typeof value === 'object' &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    d = new Date(((value as { seconds: number }).seconds || 0) * 1000);
  }
  const effective = d && !Number.isNaN(d.getTime()) ? d : new Date();
  return {
    label: effective.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
    ms: effective.getTime(),
  };
}

function mapBvnRetrievalDoc(id: string, data: Record<string, unknown>): BvnRetrievalRecord {
  const created = formatTimestamp(data.createdAt);
  const updated = formatTimestamp(data.updatedAt || data.createdAt);
  const rawStatus = String(data.status || 'pending').toLowerCase();
  const status: BvnRetrievalStatus =
    rawStatus === 'completed' ? 'completed' : rawStatus === 'failed' ? 'failed' : 'pending';
  const rawBvn = typeof data.retrievedBvn === 'string' ? normalizeBvnNumber(data.retrievedBvn) : '';

  return {
    docId: String(data.docId || id),
    userId: String(data.userId || ''),
    phoneNumber: String(data.phoneNumber || ''),
    firstName: String(data.firstName || ''),
    lastName: String(data.lastName || ''),
    retrievedBvn: isValidBvnNumber(rawBvn) ? rawBvn : null,
    status,
    amount: typeof data.amount === 'number' && Number.isFinite(data.amount) ? data.amount : 0,
    reference: String(data.reference || id),
    providerTransactionId: String(data.providerTransactionId || ''),
    providerTicketId: String(data.providerTicketId || ''),
    statusMessage: String(data.statusMessage || ''),
    createdAt: created.label,
    createdAtMs: created.ms,
    updatedAt: updated.label,
    updatedAtMs: updated.ms,
  };
}

/**
 * Logs a lightweight immutable entry in Firestore `activity_logs` (non-blocking helper).
 */
export async function logUnifiedUserActivity(params: {
  userId: string;
  serviceType: string;
  title: string;
  reference: string;
  amount: number;
  status: 'success' | 'pending' | 'failed';
}): Promise<void> {
  try {
    const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
    const safeRef = sanitizeStorageSegment(params.reference, 'ref', 96);
    const safeDocId = sanitizeStorageSegment(`act_${safeRef}`, 'act', 120);
    await setDoc(doc(db, 'activity_logs', safeDocId), {
      docId: safeDocId,
      userId: safeUid,
      serviceType: String(params.serviceType || 'SERVICE').trim().slice(0, 48),
      title: String(params.title || '3X Hub Service').trim().slice(0, 180),
      reference: safeRef,
      amount: Number.isFinite(params.amount) && params.amount >= 0 ? params.amount : 0,
      status: params.status,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Unified activity_logs write skipped:', err);
  }
}

/**
 * Permanently saves a BVN Retrieval request to Firestore `bvn_retrievals`
 * and writes a corresponding entry to `activity_logs`.
 */
export async function saveBvnRetrievalRecord(params: {
  userId: string;
  phoneNumber: string;
  firstName: string;
  lastName: string;
  retrievedBvn: string | null;
  status: BvnRetrievalStatus;
  amount: number;
  reference: string;
  providerTransactionId?: string;
  providerTicketId?: string;
  statusMessage?: string;
}): Promise<{ ok: boolean; record: BvnRetrievalRecord | null; error?: string }> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const safeRef = sanitizeStorageSegment(params.reference, 'bvnr', 96);
  const safeDocId = sanitizeStorageSegment(`bvnr_${safeRef}`, 'bvnr', 120);
  const safePhone = normalizeNigerianPhone(params.phoneNumber);
  const safeFirstName = String(params.firstName || '').trim().slice(0, 60);
  const safeLastName = String(params.lastName || '').trim().slice(0, 60);
  const cleanBvn = params.retrievedBvn ? normalizeBvnNumber(params.retrievedBvn) : '';
  const safeBvn = isValidBvnNumber(cleanBvn) ? cleanBvn : null;
  const safeStatus: BvnRetrievalStatus = safeBvn
    ? 'completed'
    : params.status === 'failed'
      ? 'failed'
      : 'pending';
  const safeAmount = Number.isFinite(params.amount) && params.amount >= 0 ? params.amount : 0;
  const safeProviderTxId = String(params.providerTransactionId || safeRef).trim().slice(0, 96);
  const safeProviderTicketId = String(params.providerTicketId || '').trim().slice(0, 96);
  const safeMessage = String(
    params.statusMessage ||
      (safeStatus === 'completed'
        ? 'BVN retrieved successfully.'
        : 'Submitted to 3X Hub. Most requests are completed within 24 hours.')
  )
    .trim()
    .slice(0, 240);

  try {
    await setDoc(doc(db, 'bvn_retrievals', safeDocId), {
      docId: safeDocId,
      userId: safeUid,
      phoneNumber: safePhone,
      firstName: safeFirstName,
      lastName: safeLastName,
      retrievedBvn: safeBvn,
      status: safeStatus,
      amount: safeAmount,
      reference: safeRef,
      providerTransactionId: safeProviderTxId,
      providerTicketId: safeProviderTicketId,
      statusMessage: safeMessage,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    void logUnifiedUserActivity({
      userId: safeUid,
      serviceType: 'BVN_RETRIEVAL',
      title: `BVN Retrieval · ${safeFirstName} ${safeLastName} (${safePhone})`,
      reference: safeRef,
      amount: safeAmount,
      status: safeStatus === 'completed' ? 'success' : safeStatus,
    });

    const now = formatTimestamp(null);
    return {
      ok: true,
      record: {
        docId: safeDocId,
        userId: safeUid,
        phoneNumber: safePhone,
        firstName: safeFirstName,
        lastName: safeLastName,
        retrievedBvn: safeBvn,
        status: safeStatus,
        amount: safeAmount,
        reference: safeRef,
        providerTransactionId: safeProviderTxId,
        providerTicketId: safeProviderTicketId,
        statusMessage: safeMessage,
        createdAt: now.label,
        createdAtMs: now.ms,
        updatedAt: now.label,
        updatedAtMs: now.ms,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to save BVN retrieval record to Firebase.';
    console.warn('Firestore bvn_retrievals save failed:', message);
    return { ok: false, record: null, error: message };
  }
}

/**
 * Updates a pending BVN Retrieval record in Firestore (from Check Status / Sync or Admin Desk).
 */
export async function updateBvnRetrievalRecord(
  docId: string,
  patch: {
    retrievedBvn: string | null;
    status: BvnRetrievalStatus;
    statusMessage?: string;
    providerTransactionId?: string;
    providerTicketId?: string;
  }
): Promise<{ ok: boolean; error?: string }> {
  try {
    const cleanBvn = patch.retrievedBvn ? normalizeBvnNumber(patch.retrievedBvn) : '';
    const safeBvn = isValidBvnNumber(cleanBvn) ? cleanBvn : null;
    const safeStatus: BvnRetrievalStatus = safeBvn
      ? 'completed'
      : patch.status === 'failed'
        ? 'failed'
        : 'pending';

    const payload: Record<string, unknown> = {
      retrievedBvn: safeBvn,
      status: safeStatus,
      statusMessage: String(
        patch.statusMessage ||
          (safeStatus === 'completed'
            ? 'BVN retrieved and saved.'
            : safeStatus === 'failed'
              ? 'BVN retrieval could not be completed.'
              : 'Still processing via 3X Hub.')
      )
        .trim()
        .slice(0, 240),
      updatedAt: serverTimestamp(),
    };
    if (typeof patch.providerTransactionId === 'string') {
      payload.providerTransactionId = patch.providerTransactionId.trim().slice(0, 96);
    }
    if (typeof patch.providerTicketId === 'string') {
      payload.providerTicketId = patch.providerTicketId.trim().slice(0, 96);
    }

    await updateDoc(doc(db, 'bvn_retrievals', docId), payload);
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to update BVN retrieval record.';
    console.warn('Firestore bvn_retrievals update failed:', message);
    return { ok: false, error: message };
  }
}

/**
 * Queries ONLY `where('userId', '==', safeUid)` + `limit(50)` and sorts by `createdAtMs` desc in JS
 * so no Firestore composite index is ever required.
 */
export async function listUserBvnRetrievals(rawUserId: string): Promise<BvnRetrievalRecord[]> {
  if (!rawUserId || !rawUserId.trim()) return [];
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  try {
    const q = query(collection(db, 'bvn_retrievals'), where('userId', '==', safeUid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => mapBvnRetrievalDoc(docSnap.id, docSnap.data()))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    console.warn('Could not load user BVN retrieval history from Firestore:', err);
    return [];
  }
}

/**
 * Real-time Firestore `onSnapshot` subscription for a user's BVN Retrieval history.
 * Loads immediately from IndexedDB offline cache on refresh and stays synced automatically.
 */
export function subscribeToUserBvnRetrievals(
  rawUserId: string,
  onData: (records: BvnRetrievalRecord[], meta: { fromCache: boolean }) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!rawUserId || !rawUserId.trim()) return () => {};
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  const q = query(collection(db, 'bvn_retrievals'), where('userId', '==', safeUid), limit(50));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      const records = snap.docs
        .map((docSnap) => mapBvnRetrievalDoc(docSnap.id, docSnap.data()))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(records, { fromCache: snap.metadata.fromCache });
    },
    (err) => {
      console.warn('Real-time bvn_retrievals subscription error:', err);
      onError?.(err);
    }
  );
}

/**
 * Admin listing of recent BVN retrieval requests across all users (no composite index).
 */
export async function listAllBvnRetrievalsForAdmin(): Promise<BvnRetrievalRecord[]> {
  try {
    const q = query(collection(db, 'bvn_retrievals'), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => mapBvnRetrievalDoc(docSnap.id, docSnap.data()))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    console.warn('Admin could not load bvn_retrievals from Firestore:', err);
    return [];
  }
}
