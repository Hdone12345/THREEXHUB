import { getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  memoryLocalCache,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

// Single shared Firebase application instance
export const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const storage = getStorage(app);

function initReliableFirestore(): Firestore {
  // Use memoryLocalCache to avoid IndexedDB primary-tab lease contention across tabs/iframes,
  // and experimentalForceLongPolling in the browser so WebChannel never stalls for 10s behind
  // proxies, mobile carriers, or sandboxed preview iframes.
  const isBrowser = typeof window !== 'undefined';
  try {
    return initializeFirestore(
      app,
      {
        localCache: memoryLocalCache(),
        ...(isBrowser ? { experimentalForceLongPolling: true } : {}),
        ignoreUndefinedProperties: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = initReliableFirestore();

export function initAuth(
  onAuthSuccess: (user: User) => void,
  onAuthFailure: () => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      onAuthSuccess(user);
    } else {
      onAuthFailure();
    }
  });
}

export async function logout(): Promise<void> {
  await signOut(auth);
}

export async function signInAdminWithGoogle(): Promise<{ user: User; idToken: string }> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const idToken = await cred.user.getIdToken(true);
  return { user: cred.user, idToken };
}

export async function signInAdminWithEmailPassword(
  email: string,
  password: string
): Promise<{ user: User; idToken: string }> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const idToken = await cred.user.getIdToken(true);
  return { user: cred.user, idToken };
}

export async function registerAdminWithEmailPassword(
  email: string,
  password: string
): Promise<{ user: User; idToken: string }> {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  await sendEmailVerification(cred.user);
  const idToken = await cred.user.getIdToken(true);
  return { user: cred.user, idToken };
}

export async function resendAdminVerificationEmail(): Promise<boolean> {
  if (!auth.currentUser) return false;
  await sendEmailVerification(auth.currentUser);
  return true;
}

export async function reloadCurrentAdminFirebaseUser(): Promise<{
  user: User;
  idToken: string;
} | null> {
  if (!auth.currentUser) return null;
  await reload(auth.currentUser);
  const idToken = await auth.currentUser.getIdToken(true);
  return { user: auth.currentUser, idToken };
}

export async function sendAdminPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

// ============================================================================
// Structured Firestore Error Handling & Startup Connection Test
// ============================================================================
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  const probe = async () => {
    await getDocFromServer(doc(db, 'test', 'connection'));
  };
  try {
    await probe();
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      // Retry once after brief network warmup before reporting a configuration error
      await new Promise((resolve) => setTimeout(resolve, 3500));
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      try {
        await probe();
      } catch (retryError) {
        if (retryError instanceof Error && retryError.message.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}
void testConnection();

// ============================================================================
// Blueprint-Aligned Firestore Helpers
// ============================================================================
export interface FirestoreUserProfile {
  uid: string;
  displayName: string;
  fullName: string;
  username: string;
  email: string;
  phone: string;
  role: string;
  status: 'active' | 'suspended';
  walletBalance: number;
  gmailConnected: boolean;
  hasTransactionPin: boolean;
}

export interface FirestoreTransactionRecord {
  id: string;
  reference: string;
  type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT';
  serviceId: string;
  description: string;
  amount: number;
  status: 'PENDING' | 'PAID' | 'COMPLETED' | 'FAILED';
  timestamp: string;
}

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 72);
  if (cleaned.length >= 3) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

function clampString(value: string, maxLen: number, fallback: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function formatFirestoreTimestamp(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function extractTimestampMsAndLabel(value: unknown): { ms: number; label: string } {
  let ms = 0;
  if (value instanceof Timestamp) {
    ms = value.toDate().getTime();
  } else if (
    value &&
    typeof value === 'object' &&
    'seconds' in value &&
    typeof (value as { seconds?: unknown }).seconds === 'number'
  ) {
    ms = ((value as { seconds: number }).seconds || 0) * 1000;
  } else if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) ms = parsed;
  }
  if (ms <= 0) return { ms: 0, label: '—' };
  const label = new Date(ms).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return { ms, label };
}

export async function ensureUserProfile(
  user: User,
  gmailConnected: boolean
): Promise<FirestoreUserProfile> {
  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      const rawUserStatus = typeof data.status === 'string' ? data.status.toLowerCase() : 'active';
      if (rawUserStatus === 'deleted' || rawUserStatus === 'suspended') {
        try {
          await signOut(auth);
        } catch {
          // Ignore secondary signOut failure
        }
        throw new Error(
          rawUserStatus === 'deleted'
            ? 'This 3XHUB account has been permanently removed. Please contact support.'
            : 'This 3XHUB account is currently suspended. Please contact support.'
        );
      }
      const resolvedName =
        typeof data.fullName === 'string' && data.fullName.trim()
          ? data.fullName
          : typeof data.displayName === 'string' && data.displayName.trim()
            ? data.displayName
            : user.displayName || user.email?.split('@')[0] || '3X Hub User';
      const resolvedRole = typeof data.role === 'string' && data.role ? data.role : 'user';
      const resolvedStatus: 'active' | 'suspended' =
        rawUserStatus === 'suspended' ? 'suspended' : 'active';
      const resolvedHasPin = typeof data.hasTransactionPin === 'boolean' ? data.hasTransactionPin : false;
      const profile: FirestoreUserProfile = {
        uid: user.uid,
        displayName: resolvedName,
        fullName: resolvedName,
        username: typeof data.username === 'string' ? data.username : '',
        email: typeof data.email === 'string' ? data.email : user.email || '',
        phone: typeof data.phone === 'string' ? data.phone : user.phoneNumber || '',
        role: resolvedRole,
        status: resolvedStatus,
        walletBalance:
          typeof data.walletBalance === 'number' && Number.isFinite(data.walletBalance)
            ? Math.max(0, data.walletBalance)
            : 0,
        gmailConnected: gmailConnected || Boolean(data.gmailConnected),
        hasTransactionPin: resolvedHasPin,
      };

      // Always record lastLoginAt without overwriting role, status, walletBalance, or createdAt
      const patch: Record<string, unknown> = {
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (gmailConnected && !data.gmailConnected) {
        patch.gmailConnected = true;
      }
      if (!data.fullName && resolvedName) {
        patch.fullName = clampString(resolvedName, 120, '3X Hub User');
      }
      if (typeof data.hasTransactionPin !== 'boolean') {
        patch.hasTransactionPin = false;
      }
      if (user.phoneNumber && !data.phone) {
        patch.phone = clampString(user.phoneNumber, 32, '');
      }
      await updateDoc(userRef, patch);
      return profile;
    }

    const displayName = clampString(
      user.displayName || user.email?.split('@')[0] || '3X Hub User',
      120,
      '3X Hub User'
    );
    const email = clampString(user.email || '', 160, 'user@3xhub.ng');
    const phone = clampString(user.phoneNumber || '', 32, '');

    // Every new user account MUST start strictly at ₦0.00 with role='user' and status='active' in Firestore
    await setDoc(
      userRef,
      {
        uid: user.uid,
        email,
        fullName: displayName,
        displayName,
        username: '',
        phone,
        role: 'user',
        walletBalance: 0,
        status: 'active',
        hasTransactionPin: false,
        gmailConnected,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastLoginAt: serverTimestamp(),
      },
      { merge: true }
    );

    return {
      uid: user.uid,
      displayName,
      fullName: displayName,
      username: '',
      email,
      phone,
      role: 'user',
      status: 'active',
      walletBalance: 0,
      gmailConnected,
      hasTransactionPin: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncUserTransactionPinStatus(uid: string, hasPin: boolean): Promise<void> {
  if (!uid || !auth.currentUser) return;
  try {
    await updateDoc(doc(db, 'users', uid), {
      hasTransactionPin: Boolean(hasPin),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('[Firestore] Failed syncing hasTransactionPin flag:', err);
  }
}

export interface AdminFirestoreUserRecord {
  uid: string;
  email: string;
  fullName: string;
  displayName: string;
  username: string;
  phone: string;
  role: string;
  walletBalance: number;
  status: 'active' | 'suspended';
  hasTransactionPin: boolean;
  createdAtMs: number;
  joinedAt: string;
  lastLoginAtMs: number;
  lastLoginAt: string;
}

/**
 * Real-time Firestore listener on the entire `users` collection for authenticated Admins.
 * No artificial row limit and no index-excluding `orderBy` filter, so zero registered
 * accounts are ever hidden. Sorts newest-first in memory.
 */
export function subscribeToAllUsersForAdmin(
  onData: (users: AdminFirestoreUserRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = collection(db, 'users');
  return onSnapshot(
    q,
    (snap) => {
      const list: AdminFirestoreUserRecord[] = snap.docs
        .filter((docSnap) => {
          const d = docSnap.data();
          const st = typeof d.status === 'string' ? d.status.toLowerCase() : 'active';
          return st !== 'deleted';
        })
        .map((docSnap) => {
          const d = docSnap.data();
          const created = extractTimestampMsAndLabel(d.createdAt);
          const lastLogin = extractTimestampMsAndLabel(d.lastLoginAt || d.updatedAt);
          const email = typeof d.email === 'string' ? d.email : '';
          const fullName =
            (typeof d.fullName === 'string' && d.fullName.trim()) ||
            (typeof d.displayName === 'string' && d.displayName.trim()) ||
            email.split('@')[0] ||
            '3X Hub User';
          const rawStatus = typeof d.status === 'string' ? d.status.toLowerCase() : 'active';
          return {
            uid: typeof d.uid === 'string' && d.uid ? d.uid : docSnap.id,
            email,
            fullName,
            displayName: (typeof d.displayName === 'string' && d.displayName.trim()) || fullName,
            username: typeof d.username === 'string' ? d.username : '',
            phone: typeof d.phone === 'string' ? d.phone : '',
            role: typeof d.role === 'string' && d.role ? d.role : 'user',
            walletBalance:
              typeof d.walletBalance === 'number' && Number.isFinite(d.walletBalance)
                ? Math.max(0, d.walletBalance)
                : 0,
            status: rawStatus === 'suspended' ? 'suspended' : 'active',
            hasTransactionPin: Boolean(d.hasTransactionPin),
            createdAtMs: created.ms,
            joinedAt: created.label,
            lastLoginAtMs: lastLogin.ms,
            lastLoginAt: lastLogin.label,
          };
        });
      list.sort(
        (a, b) =>
          (b.createdAtMs || b.lastLoginAtMs || 0) - (a.createdAtMs || a.lastLoginAtMs || 0)
      );
      onData(list);
    },
    (err) => {
      console.warn('[AdminUsers] Firestore users subscription error:', err);
      onError?.(err);
    }
  );
}

export async function fetchUserTransactions(uid: string): Promise<FirestoreTransactionRecord[]> {
  const path = `users/${uid}/transactions`;
  try {
    const txQuery = query(
      collection(db, 'users', uid, 'transactions'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snapshot = await getDocs(txQuery);
    return snapshot.docs.map((docSnap) => {
      const data = docSnap.data();
      return {
        id: docSnap.id,
        reference: String(data.reference || docSnap.id),
        type: data.type === 'PAYSTACK_FUNDING' ? 'PAYSTACK_FUNDING' : 'SERVICE_DEBIT',
        serviceId: String(data.serviceId || 'portal'),
        description: String(data.description || 'Portal Transaction'),
        amount: typeof data.amount === 'number' ? data.amount : 0,
        status:
          data.status === 'PENDING' ||
          data.status === 'PAID' ||
          data.status === 'COMPLETED' ||
          data.status === 'FAILED'
            ? data.status
            : 'COMPLETED',
        timestamp: formatFirestoreTimestamp(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export function subscribeToUserTransactions(
  uid: string,
  onData: (records: FirestoreTransactionRecord[], fromCache: boolean) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!uid || !uid.trim()) return () => {};
  const txQuery = query(
    collection(db, 'users', uid, 'transactions'),
    orderBy('createdAt', 'desc'),
    limit(50)
  );
  return onSnapshot(
    txQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      const records: FirestoreTransactionRecord[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          reference: String(data.reference || docSnap.id),
          type: data.type === 'PAYSTACK_FUNDING' ? 'PAYSTACK_FUNDING' : 'SERVICE_DEBIT',
          serviceId: String(data.serviceId || 'portal'),
          description: String(data.description || 'Portal Transaction'),
          amount: typeof data.amount === 'number' ? data.amount : 0,
          status:
            data.status === 'PENDING' ||
            data.status === 'PAID' ||
            data.status === 'COMPLETED' ||
            data.status === 'FAILED'
              ? data.status
              : 'COMPLETED',
          timestamp: formatFirestoreTimestamp(data.createdAt),
        };
      });
      onData(records, snapshot.metadata.fromCache);
    },
    (err) => {
      console.warn('Firestore user transactions subscription error:', err);
      onError?.(err);
    }
  );
}

export async function recordWalletFunding(
  uid: string,
  newBalance: number,
  amount: number,
  reference: string,
  method: string
): Promise<void> {
  const safeRef = sanitizeId(reference, 'PSTK');
  const txId = sanitizeId(`pstk_${safeRef}`, 'pstk');
  const userRef = doc(db, 'users', uid);
  const txDocRef = doc(db, 'users', uid, 'transactions', txId);
  const creditAmount = Math.max(0, Math.min(10000000, Math.abs(amount)));
  if (creditAmount <= 0) return;

  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, existingTxSnap] = await Promise.all([tx.get(userRef), tx.get(txDocRef)]);
      if (!userSnap.exists() || existingTxSnap.exists()) {
        return;
      }
      const currentBalance =
        typeof userSnap.data().walletBalance === 'number' && Number.isFinite(userSnap.data().walletBalance)
          ? Math.max(0, userSnap.data().walletBalance)
          : 0;
      const computedBalance = Math.max(
        0,
        Math.min(100000000, Number.isFinite(newBalance) ? newBalance : Math.round((currentBalance + creditAmount) * 100) / 100)
      );

      tx.set(txDocRef, {
        userId: uid,
        reference: safeRef,
        type: 'PAYSTACK_FUNDING',
        serviceId: 'paystack_wallet',
        description: clampString(`Paystack Wallet Credit (${method})`, 240, 'Paystack Wallet Credit'),
        amount: creditAmount,
        balanceBefore: currentBalance,
        balanceAfter: computedBalance,
        status: 'PAID',
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    console.warn('[Firestore] recordWalletFunding ledger note:', error instanceof Error ? error.message : error);
  }
}

export async function recordServiceExecution(params: {
  uid: string;
  newBalance: number;
  reference: string;
  serviceId: string;
  serviceLabel: string;
  inputSummary: string;
  description: string;
  fee: number;
}): Promise<void> {
  const { uid, newBalance, reference, serviceId, serviceLabel, inputSummary, description, fee } =
    params;

  const safeRef = sanitizeId(reference, 'A3');
  const txId = sanitizeId(`tx_${safeRef}`, 'tx');
  const reqId = sanitizeId(`req_${safeRef}`, 'req');
  const safeFee = Math.max(0, Math.min(10000000, Math.abs(fee)));

  const userRef = doc(db, 'users', uid);
  const txDocRef = doc(db, 'users', uid, 'transactions', txId);
  const reqDocRef = doc(db, 'users', uid, 'serviceRequests', reqId);

  try {
    await runTransaction(db, async (tx) => {
      const [userSnap, existingTxSnap] = await Promise.all([tx.get(userRef), tx.get(txDocRef)]);
      if (!userSnap.exists() || existingTxSnap.exists()) {
        return;
      }
      const currentBalance =
        typeof userSnap.data().walletBalance === 'number' && Number.isFinite(userSnap.data().walletBalance)
          ? Math.max(0, userSnap.data().walletBalance)
          : 0;
      const computedBalance = Math.max(
        0,
        Math.min(100000000, Number.isFinite(newBalance) ? newBalance : Math.max(0, Math.round((currentBalance - safeFee) * 100) / 100))
      );

      tx.set(txDocRef, {
        userId: uid,
        reference: safeRef,
        type: 'SERVICE_DEBIT',
        serviceId: clampString(serviceId, 64, 'service'),
        description: clampString(description, 240, 'Agency Service Debit'),
        amount: -safeFee,
        balanceBefore: currentBalance,
        balanceAfter: computedBalance,
        status: 'COMPLETED',
        createdAt: serverTimestamp(),
      });
      tx.set(reqDocRef, {
        userId: uid,
        reference: safeRef,
        serviceId: clampString(serviceId, 64, 'service'),
        serviceLabel: clampString(serviceLabel, 80, 'Agency Service'),
        inputSummary: clampString(inputSummary, 240, 'Request submitted'),
        fee: safeFee,
        status: 'Completed',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    console.warn('[Firestore] recordServiceExecution ledger note:', error instanceof Error ? error.message : error);
  }
}
