import { getApps, initializeApp } from 'firebase/app';
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export type CloudWalletTxDirection = 'debit' | 'credit';

export type CloudWalletTxKind =
  | 'PAYSTACK_FUNDING'
  | 'SERVICE_DEBIT'
  | 'WALLET_REFUND'
  | 'ADMIN_CREDIT'
  | 'ADMIN_DEBIT'
  | 'ADMIN_RESET';

export type CloudWalletTxStatus = 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';

export interface CloudWalletLedgerEntry {
  id: string;
  txId: string;
  userId: string;
  type: CloudWalletTxDirection;
  txKind: CloudWalletTxKind;
  serviceId: string;
  description: string;
  amount: number; // Positive NGN magnitude
  amountKobo: number;
  signedAmount: number; // Positive for credit, negative for debit (for UI display)
  balanceBefore: number;
  balanceBeforeKobo: number;
  balanceAfter: number;
  balanceAfterKobo: number;
  reference: string;
  status: CloudWalletTxStatus;
  timestamp: string;
  timestampMs: number;
}

export interface PortalUiTransaction {
  id: string;
  reference: string;
  type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
  ledgerType: 'debit' | 'credit';
  description: string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  status: 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
  timestamp: string;
}

export interface CloudWalletSnapshot {
  walletId: string;
  walletBalance: number;
  walletBalanceKobo: number;
  resetEpoch: number;
  resetAtMs: number;
  txCount: number;
  transactions: PortalUiTransaction[];
}

export interface CloudWalletMutationResult {
  ok: boolean;
  code?: 'INSUFFICIENT_BALANCE' | 'ALREADY_PROCESSED' | 'PRE_RESET_PAYMENT' | 'INVALID_AMOUNT' | 'CLOUD_ERROR';
  error?: string;
  walletId: string;
  walletBalance: number;
  walletBalanceKobo: number;
  balanceBefore: number;
  balanceAfter: number;
  alreadyProcessed?: boolean;
  skippedPreReset?: boolean;
  transaction: PortalUiTransaction | null;
}

interface SystemWalletConfig {
  resetEpoch: number;
  lastResetAtMs: number;
  lastResetRef: string;
}

let cachedWalletDb: Firestore | null = null;

function getWalletFirestore(): Firestore {
  if (cachedWalletDb) return cachedWalletDb;
  const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  if (typeof window !== 'undefined') {
    // In the browser, reuse the shared Firestore instance initialized in src/firebase.ts
    cachedWalletDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    return cachedWalletDb;
  }
  try {
    cachedWalletDb = initializeFirestore(
      app,
      { ignoreUndefinedProperties: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    cachedWalletDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  return cachedWalletDb;
}

export function sanitizeCloudWalletId(rawUserId: string): string {
  const cleaned = String(rawUserId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length >= 3) return cleaned;
  return `usr_${cleaned || 'unknown'}`;
}

function sanitizeDocId(raw: string, prefix: string, maxLen = 120): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, maxLen);
  if (cleaned.length >= 3) return cleaned;
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function clampText(raw: string, maxLen: number, fallback: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

export function ngnToKobo(amountNgn: number): number {
  if (!Number.isFinite(amountNgn)) return 0;
  return Math.max(0, Math.round(amountNgn * 100));
}

export function koboToNgn(amountKobo: number): number {
  if (!Number.isFinite(amountKobo)) return 0;
  return Math.round(amountKobo) / 100;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function hashPaystackReference(reference: string): Promise<string> {
  const normalized = String(reference || '').trim().toLowerCase();
  const data = new TextEncoder().encode(`3xhub:v1:paystack:${normalized}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function formatDisplayTimestamp(value: unknown): { label: string; ms: number } {
  let date: Date | null = null;
  if (value instanceof Timestamp) {
    date = value.toDate();
  } else if (value && typeof value === 'object' && 'seconds' in value && typeof (value as { seconds?: unknown }).seconds === 'number') {
    date = new Date(((value as { seconds: number }).seconds || 0) * 1000);
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    date = new Date(value);
  }
  const effective = date && !Number.isNaN(date.getTime()) ? date : new Date();
  return {
    label: effective.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }),
    ms: effective.getTime(),
  };
}

function toUiTxType(txKind: CloudWalletTxKind, direction: CloudWalletTxDirection): PortalUiTransaction['type'] {
  if (txKind === 'WALLET_REFUND') return 'WALLET_REFUND';
  if (direction === 'credit' || txKind === 'PAYSTACK_FUNDING' || txKind === 'ADMIN_CREDIT') {
    return 'PAYSTACK_FUNDING';
  }
  return 'SERVICE_DEBIT';
}

function mapDocToUiTransaction(id: string, data: Record<string, unknown>): PortalUiTransaction & { timestampMs: number } {
  const direction: CloudWalletTxDirection = data.type === 'credit' ? 'credit' : 'debit';
  const txKind = (
    typeof data.txKind === 'string' &&
    ['PAYSTACK_FUNDING', 'SERVICE_DEBIT', 'WALLET_REFUND', 'ADMIN_CREDIT', 'ADMIN_DEBIT', 'ADMIN_RESET'].includes(data.txKind)
      ? data.txKind
      : direction === 'credit'
        ? 'PAYSTACK_FUNDING'
        : 'SERVICE_DEBIT'
  ) as CloudWalletTxKind;

  const amountKobo = typeof data.amountKobo === 'number' && Number.isFinite(data.amountKobo)
    ? Math.max(0, Math.round(data.amountKobo))
    : ngnToKobo(Math.abs(Number(data.amount || 0)));
  const balanceBeforeKobo = typeof data.balanceBeforeKobo === 'number' && Number.isFinite(data.balanceBeforeKobo)
    ? Math.max(0, Math.round(data.balanceBeforeKobo))
    : ngnToKobo(Math.max(0, Number(data.balanceBefore || 0)));
  const balanceAfterKobo = typeof data.balanceAfterKobo === 'number' && Number.isFinite(data.balanceAfterKobo)
    ? Math.max(0, Math.round(data.balanceAfterKobo))
    : ngnToKobo(Math.max(0, Number(data.balanceAfter || 0)));

  const amountNgn = koboToNgn(amountKobo);
  const signedAmount = direction === 'credit' ? amountNgn : -amountNgn;
  const rawStatus = String(data.status || '');
  const status: CloudWalletTxStatus =
    rawStatus === 'PAID' || rawStatus === 'COMPLETED' || rawStatus === 'FAILED' || rawStatus === 'REFUNDED'
      ? rawStatus
      : direction === 'credit'
        ? 'PAID'
        : 'COMPLETED';
  const ts = formatDisplayTimestamp(data.timestamp);

  return {
    id,
    reference: String(data.reference || id),
    type: toUiTxType(txKind, direction),
    ledgerType: direction,
    description: String(data.description || '3X Hub Wallet Transaction'),
    amount: signedAmount,
    balanceBefore: koboToNgn(balanceBeforeKobo),
    balanceAfter: koboToNgn(balanceAfterKobo),
    status,
    timestamp: ts.label,
    timestampMs: ts.ms,
  };
}

async function readSystemWalletConfigFromServer(db: Firestore): Promise<SystemWalletConfig> {
  try {
    const snap = await getDocFromServer(doc(db, 'portalSystem', 'walletConfig'));
    if (!snap.exists()) {
      return { resetEpoch: 0, lastResetAtMs: 0, lastResetRef: 'init' };
    }
    const data = snap.data();
    return {
      resetEpoch: typeof data.resetEpoch === 'number' && Number.isFinite(data.resetEpoch) ? Math.max(0, Math.floor(data.resetEpoch)) : 0,
      lastResetAtMs: typeof data.lastResetAtMs === 'number' && Number.isFinite(data.lastResetAtMs) ? Math.max(0, Math.floor(data.lastResetAtMs)) : 0,
      lastResetRef: typeof data.lastResetRef === 'string' && data.lastResetRef ? data.lastResetRef : 'init',
    };
  } catch {
    return { resetEpoch: 0, lastResetAtMs: 0, lastResetRef: 'init' };
  }
}

/**
 * Strictly initializes a brand-new user wallet in Cloud Firestore at ₦0.00 (0 kobo).
 * If the wallet already exists, applies any pending global Admin reset epoch atomically
 * and returns the live balance directly from Firestore.
 */
export async function ensureCloudWalletInitialized(rawUserId: string): Promise<{
  walletId: string;
  walletBalance: number;
  walletBalanceKobo: number;
  resetEpoch: number;
  resetAtMs: number;
  txCount: number;
}> {
  const db = getWalletFirestore();
  const walletId = sanitizeCloudWalletId(rawUserId);
  const walletRef = doc(db, 'portalWallets', walletId);
  const sysRef = doc(db, 'portalSystem', 'walletConfig');

  return runTransaction(db, async (tx) => {
    const [sysSnap, walletSnap] = await Promise.all([tx.get(sysRef), tx.get(walletRef)]);
    const sysData = sysSnap.exists() ? sysSnap.data() : null;
    const sysResetEpoch =
      sysData && typeof sysData.resetEpoch === 'number' && Number.isFinite(sysData.resetEpoch)
        ? Math.max(0, Math.floor(sysData.resetEpoch))
        : 0;
    const sysResetAtMs =
      sysData && typeof sysData.lastResetAtMs === 'number' && Number.isFinite(sysData.lastResetAtMs)
        ? Math.max(0, Math.floor(sysData.lastResetAtMs))
        : 0;
    const sysResetRef =
      sysData && typeof sysData.lastResetRef === 'string' && sysData.lastResetRef
        ? sanitizeDocId(sysData.lastResetRef, 'RESET', 80)
        : `RESET-EPOCH-${sysResetEpoch}`;

    if (!walletSnap.exists()) {
      tx.set(walletRef, {
        walletId,
        walletBalance: 0,
        walletBalanceKobo: 0,
        resetEpoch: sysResetEpoch,
        resetAtMs: sysResetAtMs,
        lastTxId: 'init',
        txCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        walletId,
        walletBalance: 0,
        walletBalanceKobo: 0,
        resetEpoch: sysResetEpoch,
        resetAtMs: sysResetAtMs,
        txCount: 0,
      };
    }

    const data = walletSnap.data();
    const currentKobo =
      typeof data.walletBalanceKobo === 'number' && Number.isFinite(data.walletBalanceKobo)
        ? Math.max(0, Math.round(data.walletBalanceKobo))
        : ngnToKobo(Number(data.walletBalance || 0));
    const walletEpoch =
      typeof data.resetEpoch === 'number' && Number.isFinite(data.resetEpoch)
        ? Math.max(0, Math.floor(data.resetEpoch))
        : 0;
    const walletResetAtMs =
      typeof data.resetAtMs === 'number' && Number.isFinite(data.resetAtMs)
        ? Math.max(0, Math.floor(data.resetAtMs))
        : 0;
    const txCount =
      typeof data.txCount === 'number' && Number.isFinite(data.txCount)
        ? Math.max(0, Math.floor(data.txCount))
        : 0;

    // Enforce global Admin Reset All Wallets epoch atomically if this wallet hasn't been reset yet
    if (sysResetEpoch > walletEpoch) {
      const resetTxId = sanitizeDocId(`reset_ep${sysResetEpoch}_${Date.now()}`, 'reset', 100);
      const txDocRef = doc(db, 'portalWallets', walletId, 'transactions', resetTxId);
      tx.set(txDocRef, {
        txId: resetTxId,
        userId: walletId,
        type: 'debit',
        txKind: 'ADMIN_RESET',
        serviceId: 'admin_wallet_reset',
        description: 'Admin Reset All Wallets to ₦0.00',
        amount: koboToNgn(currentKobo),
        amountKobo: currentKobo,
        balanceBefore: koboToNgn(currentKobo),
        balanceBeforeKobo: currentKobo,
        balanceAfter: 0,
        balanceAfterKobo: 0,
        reference: sysResetRef,
        status: 'COMPLETED',
        timestamp: serverTimestamp(),
      });
      tx.update(walletRef, {
        walletBalance: 0,
        walletBalanceKobo: 0,
        resetEpoch: sysResetEpoch,
        resetAtMs: Math.max(walletResetAtMs, sysResetAtMs),
        lastTxId: resetTxId,
        txCount: txCount + 1,
        updatedAt: serverTimestamp(),
      });
      return {
        walletId,
        walletBalance: 0,
        walletBalanceKobo: 0,
        resetEpoch: sysResetEpoch,
        resetAtMs: Math.max(walletResetAtMs, sysResetAtMs),
        txCount: txCount + 1,
      };
    }

    return {
      walletId,
      walletBalance: koboToNgn(currentKobo),
      walletBalanceKobo: currentKobo,
      resetEpoch: walletEpoch,
      resetAtMs: Math.max(walletResetAtMs, sysResetAtMs),
      txCount,
    };
  });
}

/**
 * Fetches live wallet balance + immutable transaction ledger directly from Firestore server.
 * Never returns cached or demo balances.
 */
export async function getCloudWalletSnapshot(
  rawUserId: string,
  includeTransactions = true
): Promise<CloudWalletSnapshot> {
  const db = getWalletFirestore();
  const wallet = await ensureCloudWalletInitialized(rawUserId);

  if (!includeTransactions) {
    return {
      ...wallet,
      transactions: [],
    };
  }

  const txQuery = query(
    collection(db, 'portalWallets', wallet.walletId, 'transactions'),
    where('userId', '==', wallet.walletId),
    limit(100)
  );
  const snap = await getDocsFromServer(txQuery);
  const parsed = snap.docs
    .map((docSnap) => mapDocToUiTransaction(docSnap.id, docSnap.data()))
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .map(({ timestampMs: _ts, ...uiTx }) => uiTx);

  return {
    ...wallet,
    transactions: parsed,
  };
}

/**
 * Atomically debits the user's Cloud Firestore wallet inside `runTransaction`.
 * Verifies `currentBalance >= amount` inside the transaction and immediately writes
 * an immutable ledger entry (`type: 'debit'`, `amount`, `balanceBefore`, `balanceAfter`, `reference`, `timestamp`).
 * Prevents double-spend and guarantees spent funds NEVER reappear across refreshes/Incognito/redeploys.
 */
export async function atomicDebitCloudWallet(params: {
  userId: string;
  amountNgn: number;
  reference: string;
  serviceId: string;
  description: string;
  txKind?: 'SERVICE_DEBIT' | 'ADMIN_DEBIT';
  status?: 'PAID' | 'COMPLETED';
  clampToZeroIfAdmin?: boolean;
}): Promise<CloudWalletMutationResult> {
  const db = getWalletFirestore();
  const walletId = sanitizeCloudWalletId(params.userId);
  const amountKobo = ngnToKobo(params.amountNgn);
  if (amountKobo <= 0 || amountKobo > 10_000_000_000) {
    return {
      ok: false,
      code: 'INVALID_AMOUNT',
      error: 'Debit amount must be greater than ₦0.00.',
      walletId,
      walletBalance: 0,
      walletBalanceKobo: 0,
      balanceBefore: 0,
      balanceAfter: 0,
      transaction: null,
    };
  }

  const safeRef = sanitizeDocId(params.reference, 'DBT', 96);
  const txId = sanitizeDocId(`dbt_${safeRef}`, 'dbt', 120);
  const walletRef = doc(db, 'portalWallets', walletId);
  const txDocRef = doc(db, 'portalWallets', walletId, 'transactions', txId);
  const sysRef = doc(db, 'portalSystem', 'walletConfig');
  const serviceId = clampText(params.serviceId, 64, 'portal_service');
  const description = clampText(params.description, 240, '3X Hub Service Debit');
  const txKind: CloudWalletTxKind = params.txKind || 'SERVICE_DEBIT';
  const txStatus: CloudWalletTxStatus = params.status || 'COMPLETED';

  try {
    return await runTransaction(db, async (tx) => {
      const [sysSnap, walletSnap, existingTxSnap] = await Promise.all([
        tx.get(sysRef),
        tx.get(walletRef),
        tx.get(txDocRef),
      ]);

      const sysData = sysSnap.exists() ? sysSnap.data() : null;
      const sysResetEpoch =
        sysData && typeof sysData.resetEpoch === 'number' && Number.isFinite(sysData.resetEpoch)
          ? Math.max(0, Math.floor(sysData.resetEpoch))
          : 0;
      const sysResetAtMs =
        sysData && typeof sysData.lastResetAtMs === 'number' && Number.isFinite(sysData.lastResetAtMs)
          ? Math.max(0, Math.floor(sysData.lastResetAtMs))
          : 0;

      // Idempotency guard: if this exact debit tx already committed, never double-charge!
      if (existingTxSnap.exists()) {
        const currentKobo = walletSnap.exists()
          ? Math.max(0, Math.round(Number(walletSnap.data().walletBalanceKobo ?? ngnToKobo(Number(walletSnap.data().walletBalance || 0)))))
          : 0;
        const mapped = mapDocToUiTransaction(existingTxSnap.id, existingTxSnap.data());
        return {
          ok: true,
          code: 'ALREADY_PROCESSED',
          alreadyProcessed: true,
          walletId,
          walletBalance: koboToNgn(currentKobo),
          walletBalanceKobo: currentKobo,
          balanceBefore: mapped.balanceBefore,
          balanceAfter: mapped.balanceAfter,
          transaction: {
            id: mapped.id,
            reference: mapped.reference,
            type: mapped.type,
            ledgerType: mapped.ledgerType,
            description: mapped.description,
            amount: mapped.amount,
            balanceBefore: mapped.balanceBefore,
            balanceAfter: mapped.balanceAfter,
            status: mapped.status,
            timestamp: mapped.timestamp,
          },
        };
      }

      if (!walletSnap.exists()) {
        // Initialize strictly at ₦0.00; debit cannot succeed on ₦0.00 wallet
        tx.set(walletRef, {
          walletId,
          walletBalance: 0,
          walletBalanceKobo: 0,
          resetEpoch: sysResetEpoch,
          resetAtMs: sysResetAtMs,
          lastTxId: 'init',
          txCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return {
          ok: false,
          code: 'INSUFFICIENT_BALANCE',
          error: `Insufficient wallet balance (Required: ₦${koboToNgn(amountKobo).toLocaleString()}, Available: ₦0). Please fund your wallet via Paystack.`,
          walletId,
          walletBalance: 0,
          walletBalanceKobo: 0,
          balanceBefore: 0,
          balanceAfter: 0,
          transaction: null,
        };
      }

      const wData = walletSnap.data();
      const rawKobo =
        typeof wData.walletBalanceKobo === 'number' && Number.isFinite(wData.walletBalanceKobo)
          ? Math.max(0, Math.round(wData.walletBalanceKobo))
          : ngnToKobo(Number(wData.walletBalance || 0));
      const walletEpoch =
        typeof wData.resetEpoch === 'number' && Number.isFinite(wData.resetEpoch)
          ? Math.max(0, Math.floor(wData.resetEpoch))
          : 0;
      const walletResetAtMs =
        typeof wData.resetAtMs === 'number' && Number.isFinite(wData.resetAtMs)
          ? Math.max(0, Math.floor(wData.resetAtMs))
          : 0;
      const txCount =
        typeof wData.txCount === 'number' && Number.isFinite(wData.txCount)
          ? Math.max(0, Math.floor(wData.txCount))
          : 0;

      // If an admin global reset happened since this wallet was last touched, zero it first!
      if (sysResetEpoch > walletEpoch) {
        const resetTxId = sanitizeDocId(`reset_ep${sysResetEpoch}_${Date.now()}`, 'reset', 100);
        const resetTxRef = doc(db, 'portalWallets', walletId, 'transactions', resetTxId);
        tx.set(resetTxRef, {
          txId: resetTxId,
          userId: walletId,
          type: 'debit',
          txKind: 'ADMIN_RESET',
          serviceId: 'admin_wallet_reset',
          description: 'Admin Reset All Wallets to ₦0.00',
          amount: koboToNgn(rawKobo),
          amountKobo: rawKobo,
          balanceBefore: koboToNgn(rawKobo),
          balanceBeforeKobo: rawKobo,
          balanceAfter: 0,
          balanceAfterKobo: 0,
          reference: `RESET-EPOCH-${sysResetEpoch}`,
          status: 'COMPLETED',
          timestamp: serverTimestamp(),
        });
        tx.update(walletRef, {
          walletBalance: 0,
          walletBalanceKobo: 0,
          resetEpoch: sysResetEpoch,
          resetAtMs: Math.max(walletResetAtMs, sysResetAtMs),
          lastTxId: resetTxId,
          txCount: txCount + 1,
          updatedAt: serverTimestamp(),
        });
        return {
          ok: false,
          code: 'INSUFFICIENT_BALANCE',
          error: `Insufficient wallet balance (Required: ₦${koboToNgn(amountKobo).toLocaleString()}, Available: ₦0). Please fund your wallet via Paystack.`,
          walletId,
          walletBalance: 0,
          walletBalanceKobo: 0,
          balanceBefore: 0,
          balanceAfter: 0,
          transaction: null,
        };
      }

      const effectiveDebitKobo =
        params.clampToZeroIfAdmin ? Math.min(rawKobo, amountKobo) : amountKobo;

      if (!params.clampToZeroIfAdmin && rawKobo < amountKobo) {
        return {
          ok: false,
          code: 'INSUFFICIENT_BALANCE',
          error: `Insufficient wallet balance (Required: ₦${koboToNgn(amountKobo).toLocaleString()}, Available: ₦${koboToNgn(rawKobo).toLocaleString()}). Please fund your wallet via Paystack.`,
          walletId,
          walletBalance: koboToNgn(rawKobo),
          walletBalanceKobo: rawKobo,
          balanceBefore: koboToNgn(rawKobo),
          balanceAfter: koboToNgn(rawKobo),
          transaction: null,
        };
      }

      if (effectiveDebitKobo <= 0) {
        return {
          ok: true,
          walletId,
          walletBalance: 0,
          walletBalanceKobo: 0,
          balanceBefore: 0,
          balanceAfter: 0,
          transaction: null,
        };
      }

      const afterKobo = rawKobo - effectiveDebitKobo;
      const beforeNgn = koboToNgn(rawKobo);
      const afterNgn = koboToNgn(afterKobo);
      const debitNgn = koboToNgn(effectiveDebitKobo);

      tx.set(txDocRef, {
        txId,
        userId: walletId,
        type: 'debit',
        txKind,
        serviceId,
        description,
        amount: debitNgn,
        amountKobo: effectiveDebitKobo,
        balanceBefore: beforeNgn,
        balanceBeforeKobo: rawKobo,
        balanceAfter: afterNgn,
        balanceAfterKobo: afterKobo,
        reference: safeRef,
        status: txStatus,
        timestamp: serverTimestamp(),
      });

      tx.update(walletRef, {
        walletBalance: afterNgn,
        walletBalanceKobo: afterKobo,
        lastTxId: txId,
        txCount: txCount + 1,
        updatedAt: serverTimestamp(),
      });

      const nowLabel = new Date().toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      return {
        ok: true,
        walletId,
        walletBalance: afterNgn,
        walletBalanceKobo: afterKobo,
        balanceBefore: beforeNgn,
        balanceAfter: afterNgn,
        transaction: {
          id: txId,
          reference: safeRef,
          type: 'SERVICE_DEBIT',
          ledgerType: 'debit',
          description,
          amount: -debitNgn,
          balanceBefore: beforeNgn,
          balanceAfter: afterNgn,
          status: txStatus,
          timestamp: nowLabel,
        },
      };
    });
  } catch (err) {
    console.error('Atomic Cloud Wallet Debit failed:', err);
    return {
      ok: false,
      code: 'CLOUD_ERROR',
      error: 'Unable to complete wallet debit right now. Please try again.',
      walletId,
      walletBalance: 0,
      walletBalanceKobo: 0,
      balanceBefore: 0,
      balanceAfter: 0,
      transaction: null,
    };
  }
}

/**
 * Atomically credits the user's Cloud Firestore wallet inside `runTransaction`.
 * Supports Paystack idempotency locking (`paystackCredits/{refHash}`) and
 * Admin Reset cutoff (`paidAtMs <= resetAtMs`) so historical deposits can NEVER
 * be re-credited after spending, refreshing, Incognito, or redeploys!
 */
export async function atomicCreditCloudWallet(params: {
  userId: string;
  amountNgn: number;
  reference: string;
  serviceId: string;
  description: string;
  txKind: 'PAYSTACK_FUNDING' | 'WALLET_REFUND' | 'ADMIN_CREDIT';
  status?: 'PAID' | 'REFUNDED' | 'COMPLETED';
  paystackReference?: string;
  paidAtMs?: number;
}): Promise<CloudWalletMutationResult> {
  const db = getWalletFirestore();
  const walletId = sanitizeCloudWalletId(params.userId);
  const amountKobo = ngnToKobo(params.amountNgn);
  if (amountKobo <= 0 || amountKobo > 10_000_000_000) {
    return {
      ok: false,
      code: 'INVALID_AMOUNT',
      error: 'Credit amount must be greater than ₦0.00.',
      walletId,
      walletBalance: 0,
      walletBalanceKobo: 0,
      balanceBefore: 0,
      balanceAfter: 0,
      transaction: null,
    };
  }

  const safeRef = sanitizeDocId(params.reference, 'CRD', 96);
  const txId = sanitizeDocId(`crd_${safeRef}`, 'crd', 120);
  const walletRef = doc(db, 'portalWallets', walletId);
  const txDocRef = doc(db, 'portalWallets', walletId, 'transactions', txId);
  const sysRef = doc(db, 'portalSystem', 'walletConfig');

  const paystackRefHash = params.paystackReference
    ? await hashPaystackReference(params.paystackReference)
    : null;
  const paystackLockRef = paystackRefHash ? doc(db, 'paystackCredits', paystackRefHash) : null;

  const serviceId = clampText(params.serviceId, 64, 'wallet_credit');
  const description = clampText(params.description, 240, '3X Hub Wallet Credit');
  const txStatus: CloudWalletTxStatus =
    params.status || (params.txKind === 'WALLET_REFUND' ? 'REFUNDED' : 'PAID');

  // Ensure wallet exists at ₦0.00 before crediting (satisfies strict create==0 rule & atomic update rule)
  await ensureCloudWalletInitialized(walletId);

  try {
    return await runTransaction(db, async (tx) => {
      const reads = [tx.get(sysRef), tx.get(walletRef), tx.get(txDocRef)];
      if (paystackLockRef) reads.push(tx.get(paystackLockRef));
      const [sysSnap, walletSnap, existingTxSnap, paystackLockSnap] = await Promise.all(reads);

      const sysData = sysSnap.exists() ? sysSnap.data() : null;
      const sysResetEpoch =
        sysData && typeof sysData.resetEpoch === 'number' && Number.isFinite(sysData.resetEpoch)
          ? Math.max(0, Math.floor(sysData.resetEpoch))
          : 0;
      const sysResetAtMs =
        sysData && typeof sysData.lastResetAtMs === 'number' && Number.isFinite(sysData.lastResetAtMs)
          ? Math.max(0, Math.floor(sysData.lastResetAtMs))
          : 0;

      const wData = walletSnap.exists() ? walletSnap.data() : null;
      const currentKobo =
        wData && typeof wData.walletBalanceKobo === 'number' && Number.isFinite(wData.walletBalanceKobo)
          ? Math.max(0, Math.round(wData.walletBalanceKobo))
          : 0;
      const walletResetAtMs =
        wData && typeof wData.resetAtMs === 'number' && Number.isFinite(wData.resetAtMs)
          ? Math.max(0, Math.floor(wData.resetAtMs))
          : 0;
      const walletEpoch =
        wData && typeof wData.resetEpoch === 'number' && Number.isFinite(wData.resetEpoch)
          ? Math.max(0, Math.floor(wData.resetEpoch))
          : 0;
      const txCount =
        wData && typeof wData.txCount === 'number' && Number.isFinite(wData.txCount)
          ? Math.max(0, Math.floor(wData.txCount))
          : 0;

      // Permanent cloud idempotency check: never double-credit Paystack or Refund references!
      if (existingTxSnap.exists() || (paystackLockSnap && paystackLockSnap.exists())) {
        const mapped = existingTxSnap.exists()
          ? mapDocToUiTransaction(existingTxSnap.id, existingTxSnap.data())
          : null;
        return {
          ok: true,
          code: 'ALREADY_PROCESSED',
          alreadyProcessed: true,
          walletId,
          walletBalance: koboToNgn(currentKobo),
          walletBalanceKobo: currentKobo,
          balanceBefore: mapped?.balanceBefore ?? koboToNgn(currentKobo),
          balanceAfter: mapped?.balanceAfter ?? koboToNgn(currentKobo),
          transaction: mapped
            ? {
                id: mapped.id,
                reference: mapped.reference,
                type: mapped.type,
                ledgerType: mapped.ledgerType,
                description: mapped.description,
                amount: mapped.amount,
                balanceBefore: mapped.balanceBefore,
                balanceAfter: mapped.balanceAfter,
                status: mapped.status,
                timestamp: mapped.timestamp,
              }
            : null,
        };
      }

      // Guard against Paystack replaying historical pre-reset transactions after an Admin Reset All Wallets
      const effectiveResetCutoff = Math.max(sysResetAtMs, walletResetAtMs);
      if (
        params.txKind === 'PAYSTACK_FUNDING' &&
        effectiveResetCutoff > 0 &&
        typeof params.paidAtMs === 'number' &&
        Number.isFinite(params.paidAtMs) &&
        params.paidAtMs <= effectiveResetCutoff
      ) {
        return {
          ok: true,
          code: 'PRE_RESET_PAYMENT',
          alreadyProcessed: true,
          skippedPreReset: true,
          walletId,
          walletBalance: koboToNgn(currentKobo),
          walletBalanceKobo: currentKobo,
          balanceBefore: koboToNgn(currentKobo),
          balanceAfter: koboToNgn(currentKobo),
          transaction: null,
        };
      }

      if (!walletSnap.exists()) {
        return {
          ok: false,
          code: 'CLOUD_ERROR',
          error: 'Wallet record missing during credit transaction.',
          walletId,
          walletBalance: 0,
          walletBalanceKobo: 0,
          balanceBefore: 0,
          balanceAfter: 0,
          transaction: null,
        };
      }

      const effectiveBeforeKobo = sysResetEpoch > walletEpoch ? 0 : currentKobo;
      const afterKobo = effectiveBeforeKobo + amountKobo;
      if (afterKobo > 10_000_000_000) {
        return {
          ok: false,
          code: 'INVALID_AMOUNT',
          error: 'Wallet balance limit exceeded.',
          walletId,
          walletBalance: koboToNgn(currentKobo),
          walletBalanceKobo: currentKobo,
          balanceBefore: koboToNgn(currentKobo),
          balanceAfter: koboToNgn(currentKobo),
          transaction: null,
        };
      }

      // If wallet missed a reset epoch, we must honor rules: balanceBeforeKobo == existing().walletBalanceKobo
      // Because ensureCloudWalletInitialized ran immediately before this transaction, walletEpoch === sysResetEpoch.
      const beforeNgn = koboToNgn(currentKobo);
      const nextKobo = currentKobo + amountKobo;
      const afterNgn = koboToNgn(nextKobo);
      const creditNgn = koboToNgn(amountKobo);

      tx.set(txDocRef, {
        txId,
        userId: walletId,
        type: 'credit',
        txKind: params.txKind,
        serviceId,
        description,
        amount: creditNgn,
        amountKobo,
        balanceBefore: beforeNgn,
        balanceBeforeKobo: currentKobo,
        balanceAfter: afterNgn,
        balanceAfterKobo: nextKobo,
        reference: safeRef,
        status: txStatus,
        timestamp: serverTimestamp(),
      });

      tx.update(walletRef, {
        walletBalance: afterNgn,
        walletBalanceKobo: nextKobo,
        lastTxId: txId,
        txCount: txCount + 1,
        updatedAt: serverTimestamp(),
      });

      if (paystackLockRef && paystackRefHash) {
        tx.set(paystackLockRef, {
          refHash: paystackRefHash,
          walletId,
          amountKobo,
          txId,
          createdAt: serverTimestamp(),
        });
      }

      const nowLabel = new Date().toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      return {
        ok: true,
        walletId,
        walletBalance: afterNgn,
        walletBalanceKobo: nextKobo,
        balanceBefore: beforeNgn,
        balanceAfter: afterNgn,
        transaction: {
          id: txId,
          reference: safeRef,
          type: toUiTxType(params.txKind, 'credit'),
          ledgerType: 'credit',
          description,
          amount: creditNgn,
          balanceBefore: beforeNgn,
          balanceAfter: afterNgn,
          status: txStatus,
          timestamp: nowLabel,
        },
      };
    });
  } catch (err) {
    console.error('Atomic Cloud Wallet Credit failed:', err);
    return {
      ok: false,
      code: 'CLOUD_ERROR',
      error: 'Unable to credit wallet right now. Please try again.',
      walletId,
      walletBalance: 0,
      walletBalanceKobo: 0,
      balanceBefore: 0,
      balanceAfter: 0,
      transaction: null,
    };
  }
}

/**
 * Admin "Reset All Wallets to ₦0.00" atomic operation.
 * 1. Atomically increments global `portalSystem/walletConfig.resetEpoch` and stamps `lastResetAtMs = Date.now()`.
 *    This guarantees EVERY wallet in Firestore (even accounts not loaded in server RAM) is forced to ₦0.00
 *    and historical pre-reset Paystack deposits can NEVER be replayed!
 * 2. Immediately zeroes all known wallet documents in Cloud Firestore with an immutable audit ledger entry.
 */
export async function resetAllCloudWalletsToZero(knownUserIds: string[]): Promise<{
  ok: boolean;
  resetEpoch: number;
  resetAtMs: number;
  resetRef: string;
  walletsZeroed: number;
}> {
  const db = getWalletFirestore();
  const sysRef = doc(db, 'portalSystem', 'walletConfig');
  const nowMs = Date.now();
  const resetRef = sanitizeDocId(`RESET-ALL-${nowMs}`, 'RESET', 80);

  const nextEpoch = await runTransaction(db, async (tx) => {
    const snap = await tx.get(sysRef);
    if (!snap.exists()) {
      tx.set(sysRef, {
        configId: 'walletConfig',
        resetEpoch: 1,
        lastResetAtMs: nowMs,
        lastResetRef: resetRef,
        updatedAt: serverTimestamp(),
      });
      return 1;
    }
    const data = snap.data();
    const currentEpoch =
      typeof data.resetEpoch === 'number' && Number.isFinite(data.resetEpoch)
        ? Math.max(0, Math.floor(data.resetEpoch))
        : 0;
    const prevResetAtMs =
      typeof data.lastResetAtMs === 'number' && Number.isFinite(data.lastResetAtMs)
        ? Math.max(0, Math.floor(data.lastResetAtMs))
        : 0;
    const targetEpoch = currentEpoch + 1;
    tx.update(sysRef, {
      configId: 'walletConfig',
      resetEpoch: targetEpoch,
      lastResetAtMs: Math.max(nowMs, prevResetAtMs + 1),
      lastResetRef: resetRef,
      updatedAt: serverTimestamp(),
    });
    return targetEpoch;
  });

  // Immediately run atomic zeroing on every known user wallet so their ledger & balance reflect ₦0.00 right away
  const uniqueIds = Array.from(
    new Set(
      knownUserIds
        .map((id) => String(id || '').trim())
        .filter((id) => id.length >= 3)
        .map((id) => sanitizeCloudWalletId(id))
    )
  );

  let walletsZeroed = 0;
  for (const wid of uniqueIds) {
    try {
      await ensureCloudWalletInitialized(wid);
      walletsZeroed += 1;
    } catch (err) {
      console.warn(`Wallet zero sync deferred to next access for ${wid}:`, err);
    }
  }

  return {
    ok: true,
    resetEpoch: nextEpoch,
    resetAtMs: nowMs,
    resetRef,
    walletsZeroed,
  };
}

export async function getCloudWalletSystemResetInfo(): Promise<SystemWalletConfig> {
  const db = getWalletFirestore();
  return readSystemWalletConfigFromServer(db);
}

/**
 * Real-time Firestore onSnapshot listener for a user's wallet balance and transaction ledger.
 * Serves cached IndexedDB data instantly on page refresh or offline, and syncs live automatically.
 */
export function subscribeToPortalWallet(
  rawUserId: string,
  onUpdate: (update: {
    walletId: string;
    walletBalance?: number;
    transactions?: PortalUiTransaction[];
    fromCache: boolean;
  }) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!rawUserId || !rawUserId.trim()) return () => {};
  const db = getWalletFirestore();
  const walletId = sanitizeCloudWalletId(rawUserId);
  const walletRef = doc(db, 'portalWallets', walletId);
  const txQuery = query(
    collection(db, 'portalWallets', walletId, 'transactions'),
    where('userId', '==', walletId),
    limit(100)
  );

  const unsubWallet = onSnapshot(
    walletRef,
    { includeMetadataChanges: true },
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const kobo =
        typeof data.walletBalanceKobo === 'number' && Number.isFinite(data.walletBalanceKobo)
          ? Math.max(0, Math.round(data.walletBalanceKobo))
          : ngnToKobo(Number(data.walletBalance || 0));
      onUpdate({
        walletId,
        walletBalance: koboToNgn(kobo),
        fromCache: snap.metadata.fromCache,
      });
    },
    (err) => {
      console.warn('Portal wallet doc snapshot error:', err);
      onError?.(err);
    }
  );

  const unsubTx = onSnapshot(
    txQuery,
    { includeMetadataChanges: true },
    (snap) => {
      const parsed = snap.docs
        .map((docSnap) => mapDocToUiTransaction(docSnap.id, docSnap.data()))
        .sort((a, b) => b.timestampMs - a.timestampMs)
        .map(({ timestampMs: _ts, ...uiTx }) => uiTx);
      onUpdate({
        walletId,
        transactions: parsed,
        fromCache: snap.metadata.fromCache,
      });
    },
    (err) => {
      console.warn('Portal wallet transactions snapshot error:', err);
      onError?.(err);
    }
  );

  return () => {
    unsubWallet();
    unsubTx();
  };
}
