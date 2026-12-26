import {
  collection,
  doc,
  getDoc,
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
import { logUnifiedUserActivity } from './bvnRetrievalStore';
import { normalizeNigerianPhone } from '../../lib/verifyplatformConfig';
import type { DataNetworkId, DataPlanTypeBadge } from '../../lib/dataPlansCatalog';

export type DataOrderStatus = 'pending' | 'success' | 'failed';

export interface DataOrderRecord {
  docId: string;
  userId: string;
  network: DataNetworkId;
  planId: string;
  planSize: string;
  planType: DataPlanTypeBadge;
  validity: string;
  phoneNumber: string;
  amount: number;
  status: DataOrderStatus;
  reference: string;
  providerReference: string;
  message: string;
  createdAt: string;
  createdAtMs: number;
  updatedAt: string;
}

function formatTs(value: unknown): { label: string; ms: number } {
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

/**
 * Reads editable data plan price overrides from Firestore `settings/data_plans`.
 */
export async function loadDataPlanPriceOverrides(): Promise<Record<string, number>> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'data_plans'));
    if (!snap.exists()) return {};
    const raw = snap.data()?.priceOverrides;
    if (!raw || typeof raw !== 'object') return {};
    const cleaned: Record<string, number> = {};
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      const n = Number(val);
      if (key.trim() && Number.isFinite(n) && n >= 1 && n <= 1000000) {
        cleaned[key.trim()] = Math.round(n);
      }
    }
    return cleaned;
  } catch (err) {
    console.warn('Could not read settings/data_plans overrides from Firestore:', err);
    return {};
  }
}

/**
 * Saves Admin-edited data plan price overrides to Firestore `settings/data_plans`.
 */
export async function saveDataPlanPriceOverrides(
  priceOverrides: Record<string, number>,
  updatedBy: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const sanitized: Record<string, number> = {};
    for (const [key, val] of Object.entries(priceOverrides)) {
      const n = Number(val);
      if (key.trim() && Number.isFinite(n) && n >= 1 && n <= 1000000) {
        sanitized[key.trim().slice(0, 96)] = Math.round(n);
      }
    }
    await setDoc(doc(db, 'settings', 'data_plans'), {
      settingId: 'data_plans',
      priceOverrides: sanitized,
      updatedBy: String(updatedBy || 'admin').trim().slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to save settings/data_plans.';
    return { ok: false, error: message };
  }
}

/**
 * Permanently logs a Buy Data order to Firestore `data_orders` and `activity_logs`.
 */
export async function saveDataOrderRecord(params: {
  userId: string;
  network: DataNetworkId;
  planId: string;
  planSize: string;
  planType: DataPlanTypeBadge;
  validity: string;
  phoneNumber: string;
  amount: number;
  status: DataOrderStatus;
  reference: string;
  providerReference?: string;
  message?: string;
}): Promise<{ ok: boolean; record: DataOrderRecord | null; error?: string }> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const safeRef = sanitizeStorageSegment(params.reference, 'data', 96);
  const safeDocId = sanitizeStorageSegment(`data_${safeRef}`, 'data', 120);
  const safePhone = normalizeNigerianPhone(params.phoneNumber);
  const safeAmount = Number.isFinite(params.amount) && params.amount >= 1 ? Math.round(params.amount) : 1;
  const safeStatus: DataOrderStatus =
    params.status === 'success' ? 'success' : params.status === 'failed' ? 'failed' : 'pending';
  const safeProviderRef = String(params.providerReference || safeRef).trim().slice(0, 96);
  const safeMsg = String(params.message || 'Data order processed.').trim().slice(0, 240);

  try {
    await setDoc(doc(db, 'data_orders', safeDocId), {
      docId: safeDocId,
      userId: safeUid,
      network: params.network,
      planId: String(params.planId || '').trim().slice(0, 96),
      planSize: String(params.planSize || '').trim().slice(0, 32),
      planType: params.planType,
      validity: String(params.validity || '').trim().slice(0, 80),
      phoneNumber: safePhone,
      amount: safeAmount,
      status: safeStatus,
      reference: safeRef,
      providerReference: safeProviderRef,
      message: safeMsg,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    void logUnifiedUserActivity({
      userId: safeUid,
      serviceType: 'BUY_DATA',
      title: `${params.network} ${params.planSize} (${params.planType}) → ${safePhone}`,
      reference: safeRef,
      amount: safeAmount,
      status: safeStatus,
    });

    const now = formatTs(null);
    return {
      ok: true,
      record: {
        docId: safeDocId,
        userId: safeUid,
        network: params.network,
        planId: params.planId,
        planSize: params.planSize,
        planType: params.planType,
        validity: params.validity,
        phoneNumber: safePhone,
        amount: safeAmount,
        status: safeStatus,
        reference: safeRef,
        providerReference: safeProviderRef,
        message: safeMsg,
        createdAt: now.label,
        createdAtMs: now.ms,
        updatedAt: now.label,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to save data order to Firestore.';
    console.warn('Firestore data_orders save failed:', message);
    return { ok: false, record: null, error: message };
  }
}

export async function updateDataOrderRecordStatus(
  docId: string,
  patch: { status: DataOrderStatus; providerReference?: string; message?: string }
): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      status: patch.status,
      updatedAt: serverTimestamp(),
    };
    if (typeof patch.providerReference === 'string') {
      payload.providerReference = patch.providerReference.trim().slice(0, 96);
    }
    if (typeof patch.message === 'string') {
      payload.message = patch.message.trim().slice(0, 240);
    }
    await updateDoc(doc(db, 'data_orders', docId), payload);
  } catch (err) {
    console.warn('Firestore data_orders update failed:', err);
  }
}

/**
 * Queries ONLY `where('userId', '==', safeUid)` + `limit(50)` and sorts by `createdAtMs` desc in JS
 * so zero Firestore composite index is required.
 */
export async function listUserDataOrders(rawUserId: string): Promise<DataOrderRecord[]> {
  if (!rawUserId || !rawUserId.trim()) return [];
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  try {
    const q = query(collection(db, 'data_orders'), where('userId', '==', safeUid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        const created = formatTs(d.createdAt);
        const updated = formatTs(d.updatedAt || d.createdAt);
        const rawStatus = String(d.status || 'pending').toLowerCase();
        const status: DataOrderStatus =
          rawStatus === 'success' ? 'success' : rawStatus === 'failed' ? 'failed' : 'pending';
        return {
          docId: String(d.docId || docSnap.id),
          userId: String(d.userId || safeUid),
          network: (String(d.network || 'MTN').toUpperCase() as DataNetworkId) || 'MTN',
          planId: String(d.planId || ''),
          planSize: String(d.planSize || ''),
          planType: (String(d.planType || 'SME').toUpperCase() as DataPlanTypeBadge) || 'SME',
          validity: String(d.validity || ''),
          phoneNumber: String(d.phoneNumber || ''),
          amount: typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0,
          status,
          reference: String(d.reference || docSnap.id),
          providerReference: String(d.providerReference || ''),
          message: String(d.message || ''),
          createdAt: created.label,
          createdAtMs: created.ms,
          updatedAt: updated.label,
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    console.warn('Could not load user data_orders from Firestore:', err);
    return [];
  }
}

/**
 * Real-time Firestore `onSnapshot` subscription for a user's Data Bundle orders.
 * Hydrates instantly from IndexedDB offline cache on refresh and stays synced live.
 */
export function subscribeToUserDataOrders(
  rawUserId: string,
  onData: (orders: DataOrderRecord[], meta: { fromCache: boolean }) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!rawUserId || !rawUserId.trim()) return () => {};
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  const q = query(collection(db, 'data_orders'), where('userId', '==', safeUid), limit(50));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      const orders = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          const created = formatTs(d.createdAt);
          const updated = formatTs(d.updatedAt || d.createdAt);
          const rawStatus = String(d.status || 'pending').toLowerCase();
          const status: DataOrderStatus =
            rawStatus === 'success' ? 'success' : rawStatus === 'failed' ? 'failed' : 'pending';
          return {
            docId: String(d.docId || docSnap.id),
            userId: String(d.userId || safeUid),
            network: (String(d.network || 'MTN').toUpperCase() as DataNetworkId) || 'MTN',
            planId: String(d.planId || ''),
            planSize: String(d.planSize || ''),
            planType: (String(d.planType || 'SME').toUpperCase() as DataPlanTypeBadge) || 'SME',
            validity: String(d.validity || ''),
            phoneNumber: String(d.phoneNumber || ''),
            amount: typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0,
            status,
            reference: String(d.reference || docSnap.id),
            providerReference: String(d.providerReference || ''),
            message: String(d.message || ''),
            createdAt: created.label,
            createdAtMs: created.ms,
            updatedAt: updated.label,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(orders, { fromCache: snap.metadata.fromCache });
    },
    (err) => {
      console.warn('Real-time data_orders subscription error:', err);
      onError?.(err);
    }
  );
}
