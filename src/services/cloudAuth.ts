import { getApps, initializeApp } from 'firebase/app';
import {
  doc,
  getDoc,
  getFirestore,
  initializeFirestore,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'support',
  'system',
  '3xhub',
  'staff',
  'helpdesk',
  'official',
]);

export interface CloudAuthUser {
  id: string;
  name: string;
  username: string;
  email: string;
  phone: string;
  isVerified: boolean;
  pinSalt?: string;
  cloudPinHash?: string;
}

export interface UsernameCheckResult {
  available: boolean;
  valid: boolean;
  username: string;
  message: string;
}

export interface CloudAuthResult {
  ok: boolean;
  status: number;
  user?: CloudAuthUser;
  message?: string;
  error?: string;
}

let cachedDb: Firestore | null = null;

function getSharedFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  try {
    cachedDb = initializeFirestore(
      app,
      { ignoreUndefinedProperties: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    cachedDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  return cachedDb;
}

export function cleanDisplayUsername(raw: unknown): string {
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .slice(0, 32);
}

export function normalizeUsername(raw: unknown): string {
  return cleanDisplayUsername(raw).toLowerCase();
}

export function isValidUsernameFormat(username: string): boolean {
  return /^[a-zA-Z0-9_]{3,24}$/.test(username);
}

export function normalizePhoneNumber(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('234') && digits.length === 13) {
    return `0${digits.slice(3)}`;
  }
  return digits;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const len = Math.floor(hex.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveKeyAndVerifier(
  password: string,
  saltHex: string
): Promise<{ aesKey: CryptoKey; authVerifier: string }> {
  const encoder = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const saltBytes = hexToBytes(saltHex);
  const saltBuffer = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength
  ) as ArrayBuffer;

  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    512
  );

  const allBytes = new Uint8Array(derivedBits);
  const aesKeyBytes = allBytes.slice(0, 32);
  const verifierBytes = allBytes.slice(32, 64);

  const aesKey = await globalThis.crypto.subtle.importKey(
    'raw',
    aesKeyBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );

  return {
    aesKey,
    authVerifier: bytesToHex(verifierBytes),
  };
}

async function encryptPayload(
  aesKey: CryptoKey,
  payload: Record<string, unknown>
): Promise<{ cipherIv: string; cipherPayload: string }> {
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    encoded
  );
  return {
    cipherIv: bytesToHex(iv),
    cipherPayload: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptPayload<T>(
  aesKey: CryptoKey,
  cipherIvHex: string,
  cipherPayloadB64: string
): Promise<T> {
  const ivBytes = hexToBytes(cipherIvHex);
  const ivBuffer = ivBytes.buffer.slice(
    ivBytes.byteOffset,
    ivBytes.byteOffset + ivBytes.byteLength
  ) as ArrayBuffer;
  const cipherBytes = base64ToBytes(cipherPayloadB64);
  const cipherBuffer = cipherBytes.buffer.slice(
    cipherBytes.byteOffset,
    cipherBytes.byteOffset + cipherBytes.byteLength
  ) as ArrayBuffer;

  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: ivBuffer },
    aesKey,
    cipherBuffer
  );
  const decoded = new TextDecoder().decode(decrypted);
  return JSON.parse(decoded) as T;
}

export async function identifierHash(
  kind: 'username' | 'email' | 'phone',
  normalizedValue: string
): Promise<string> {
  return sha256Hex(`3xhub:v1:${kind}:${normalizedValue}`);
}

export async function checkUsernameAvailabilityCloud(
  rawUsername: unknown
): Promise<UsernameCheckResult> {
  const displayUsername = cleanDisplayUsername(rawUsername);
  const usernameKey = displayUsername.toLowerCase();
  if (!displayUsername) {
    return {
      available: false,
      valid: false,
      username: '',
      message: 'Enter a username (3–24 letters, numbers, or underscore).',
    };
  }

  if (!isValidUsernameFormat(displayUsername)) {
    return {
      available: false,
      valid: false,
      username: displayUsername,
      message: 'Use 3–24 characters: letters, numbers, or underscore (_).',
    };
  }

  if (RESERVED_USERNAMES.has(usernameKey)) {
    return {
      available: false,
      valid: true,
      username: displayUsername,
      message: `${displayUsername} is already taken. Try another.`,
    };
  }

  const db = getSharedFirestore();
  const snap = await getDoc(doc(db, 'usernames', usernameKey));
  if (snap.exists()) {
    return {
      available: false,
      valid: true,
      username: displayUsername,
      message: `${displayUsername} is already taken. Try another.`,
    };
  }

  return {
    available: true,
    valid: true,
    username: displayUsername,
    message: `${displayUsername} is available!`,
  };
}

export async function checkEmailAvailabilityCloud(
  rawEmail: unknown,
  excludeAccountId?: string
): Promise<{ available: boolean; email: string; existingAccountId?: string }> {
  const email = String(rawEmail || '').trim().toLowerCase().slice(0, 160);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { available: false, email };
  }
  const db = getSharedFirestore();
  const mailHash = await identifierHash('email', email);
  const snap = await getDoc(doc(db, 'portalIdentifiers', mailHash));
  if (!snap.exists()) {
    return { available: true, email };
  }
  const existingAccountId =
    typeof snap.data()?.accountId === 'string' ? (snap.data().accountId as string) : undefined;
  if (excludeAccountId && existingAccountId && existingAccountId === excludeAccountId) {
    return { available: true, email, existingAccountId };
  }
  return { available: false, email, existingAccountId };
}

export async function isUsernameOwnedByAnotherCloud(
  rawUsername: unknown,
  excludeAccountId?: string
): Promise<boolean> {
  const username = normalizeUsername(rawUsername);
  if (!username || !isValidUsernameFormat(username)) return false;
  const db = getSharedFirestore();
  const [userHash, usernameSnap] = await Promise.all([
    identifierHash('username', username),
    getDoc(doc(db, 'usernames', username)),
  ]);
  const idSnap = await getDoc(doc(db, 'portalIdentifiers', userHash));
  if (idSnap.exists()) {
    const existingAccountId =
      typeof idSnap.data()?.accountId === 'string' ? (idSnap.data()?.accountId as string) : undefined;
    if (excludeAccountId && existingAccountId === excludeAccountId) {
      return false;
    }
    return true;
  }
  if (usernameSnap.exists()) {
    if (excludeAccountId) {
      const expectedHash = await sha256Hex(excludeAccountId);
      const existingHash =
        typeof usernameSnap.data()?.accountHash === 'string'
          ? (usernameSnap.data()?.accountHash as string)
          : '';
      if (existingHash && constantTimeEqualHex(existingHash, expectedHash)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

export async function registerAccountCloud(params: {
  firstName: string;
  lastName?: string;
  username: string;
  email: string;
  phoneNumber: string;
  password: string;
  transactionPin: string;
}): Promise<CloudAuthResult> {
  const firstName = String(params.firstName || '').trim().slice(0, 60);
  const lastName = String(params.lastName || '').trim().slice(0, 60);
  const displayUsername = cleanDisplayUsername(params.username);
  const usernameKey = displayUsername.toLowerCase();
  const email = String(params.email || '').trim().toLowerCase().slice(0, 160);
  const phone = String(params.phoneNumber || '').replace(/\s+/g, '').trim().slice(0, 20);
  const normalizedPhone = normalizePhoneNumber(phone);
  const password = String(params.password || '');
  const transactionPin = String(params.transactionPin || '').trim();

  if (!firstName) {
    return { ok: false, status: 400, error: 'Please enter your name.' };
  }
  if (!isValidUsernameFormat(displayUsername)) {
    return {
      ok: false,
      status: 400,
      error: 'Username must be 3–24 characters using only letters, numbers, or underscore (_).',
    };
  }
  if (RESERVED_USERNAMES.has(usernameKey)) {
    return {
      ok: false,
      status: 409,
      error: `Username ${displayUsername} is already taken. Please choose another username.`,
    };
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, status: 400, error: 'Please enter a valid email address.' };
  }
  if (!/^\+?\d{10,15}$/.test(phone) || normalizedPhone.length < 10) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter a valid phone number (e.g. 08031234567).',
    };
  }
  if (password.trim().length < 6 || password.length > 128) {
    return {
      ok: false,
      status: 400,
      error: 'Password must be between 6 and 128 characters.',
    };
  }
  if (!/^\d{4}$/.test(transactionPin)) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter a valid 4-digit Transaction PIN.',
    };
  }

  const db = getSharedFirestore();
  const [userHash, mailHash, phoneHash] = await Promise.all([
    identifierHash('username', usernameKey),
    identifierHash('email', email),
    identifierHash('phone', normalizedPhone),
  ]);

  const [usernameSnap, emailSnap, phoneSnap] = await Promise.all([
    getDoc(doc(db, 'usernames', usernameKey)),
    getDoc(doc(db, 'portalIdentifiers', mailHash)),
    getDoc(doc(db, 'portalIdentifiers', phoneHash)),
  ]);

  if (usernameSnap.exists()) {
    return {
      ok: false,
      status: 409,
      error: `Username ${displayUsername} is already taken. Please choose another username.`,
    };
  }
  if (emailSnap.exists()) {
    return {
      ok: false,
      status: 409,
      error: 'An account with this email already exists. Please log in instead.',
    };
  }
  if (phoneSnap.exists()) {
    return {
      ok: false,
      status: 409,
      error: 'This phone number is already linked to an account. Please log in instead.',
    };
  }

  const accountId = `acc_${randomHex(16)}`;
  const accountHash = await sha256Hex(accountId);
  const salt = randomHex(16);
  const { aesKey, authVerifier } = await deriveKeyAndVerifier(password, salt);
  const pinHash = await sha256Hex(`3xhub:v1:pin:${salt}:${transactionPin}`);
  const fullName = `${firstName} ${lastName}`.trim().toUpperCase();

  const { cipherIv, cipherPayload } = await encryptPayload(aesKey, {
    id: accountId,
    name: fullName,
    username: displayUsername,
    email,
    phone,
    normalizedPhone,
    pinHash,
    isVerified: true,
    createdAt: new Date().toISOString(),
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'usernames', usernameKey), {
    username: displayUsername,
    accountHash,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'portalAccounts', accountId), {
    accountId,
    username: displayUsername,
    salt,
    authVerifier,
    cipherIv,
    cipherPayload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'portalIdentifiers', userHash), {
    identifierHash: userHash,
    kind: 'username',
    accountId,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'portalIdentifiers', mailHash), {
    identifierHash: mailHash,
    kind: 'email',
    accountId,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'portalIdentifiers', phoneHash), {
    identifierHash: phoneHash,
    kind: 'phone',
    accountId,
    createdAt: serverTimestamp(),
  });
  batch.set(
    doc(db, 'users', accountId),
    {
      uid: accountId,
      email,
      fullName,
      displayName: fullName,
      username: displayUsername,
      phone,
      role: 'user',
      walletBalance: 0,
      status: 'active',
      hasTransactionPin: true,
      gmailConnected: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    },
    { merge: true }
  );

  try {
    await batch.commit();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // If a race condition caused an immutable doc create collision, re-check which identifier collided
    const [recheckUser, recheckEmail, recheckPhone] = await Promise.all([
      getDoc(doc(db, 'usernames', usernameKey)).catch(() => null),
      getDoc(doc(db, 'portalIdentifiers', mailHash)).catch(() => null),
      getDoc(doc(db, 'portalIdentifiers', phoneHash)).catch(() => null),
    ]);
    if (recheckUser?.exists()) {
      return {
        ok: false,
        status: 409,
        error: `Username ${displayUsername} was just taken. Please choose another username.`,
      };
    }
    if (recheckEmail?.exists()) {
      return {
        ok: false,
        status: 409,
        error: 'An account with this email already exists. Please log in instead.',
      };
    }
    if (recheckPhone?.exists()) {
      return {
        ok: false,
        status: 409,
        error: 'This phone number is already linked to an account. Please log in instead.',
      };
    }
    console.error('Cloud registration commit error:', msg);
    return {
      ok: false,
      status: 500,
      error: 'Unable to save your account right now. Please check your connection and try again.',
    };
  }

  return {
    ok: true,
    status: 201,
    user: {
      id: accountId,
      name: fullName,
      username: displayUsername,
      email,
      phone,
      isVerified: true,
      pinSalt: salt,
      cloudPinHash: pinHash,
    },
    message: `Account created! Welcome ${fullName}, opening your dashboard...`,
  };
}

export async function loginAccountCloud(
  rawIdentifier: string,
  password: string
): Promise<CloudAuthResult> {
  const trimmed = String(rawIdentifier || '').trim().slice(0, 160);
  if (!trimmed) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter your username, email, or phone number.',
    };
  }
  if (!String(password || '').trim()) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter your password.',
    };
  }

  const db = getSharedFirestore();
  const candidateHashes: string[] = [];

  if (trimmed.includes('@') && !trimmed.startsWith('@')) {
    candidateHashes.push(await identifierHash('email', trimmed.toLowerCase()));
  } else {
    const candidateUsername = normalizeUsername(trimmed);
    if (isValidUsernameFormat(candidateUsername)) {
      candidateHashes.push(await identifierHash('username', candidateUsername));
    }
    const candidatePhone = normalizePhoneNumber(trimmed);
    if (candidatePhone.length >= 10) {
      candidateHashes.push(await identifierHash('phone', candidatePhone));
    }
  }

  if (candidateHashes.length === 0) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid credentials. Check your username, email, phone number, or password.',
    };
  }

  let accountId: string | null = null;
  for (const hash of candidateHashes) {
    const idSnap = await getDoc(doc(db, 'portalIdentifiers', hash));
    if (idSnap.exists()) {
      const data = idSnap.data();
      if (typeof data.accountId === 'string' && data.accountId) {
        accountId = data.accountId;
        break;
      }
    }
  }

  if (!accountId) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid credentials. Check your username, email, phone number, or password.',
    };
  }

  const vaultSnap = await getDoc(doc(db, 'portalAccounts', accountId));
  if (!vaultSnap.exists()) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid credentials. Check your username, email, phone number, or password.',
    };
  }

  const vault = vaultSnap.data();
  const salt = typeof vault.salt === 'string' ? vault.salt : '';
  const storedVerifier = typeof vault.authVerifier === 'string' ? vault.authVerifier : '';
  const cipherIv = typeof vault.cipherIv === 'string' ? vault.cipherIv : '';
  const cipherPayload = typeof vault.cipherPayload === 'string' ? vault.cipherPayload : '';

  if (!salt || !storedVerifier || !cipherIv || !cipherPayload) {
    return {
      ok: false,
      status: 500,
      error: 'Account record could not be verified. Please contact support.',
    };
  }

  const { aesKey, authVerifier } = await deriveKeyAndVerifier(password, salt);
  if (!constantTimeEqualHex(authVerifier, storedVerifier)) {
    return {
      ok: false,
      status: 401,
      error: 'Invalid credentials. Check your username, email, phone number, or password.',
    };
  }

  try {
    const decrypted = await decryptPayload<{
      id?: string;
      name: string;
      username: string;
      email: string;
      phone: string;
      pinHash?: string;
      isVerified?: boolean;
    }>(aesKey, cipherIv, cipherPayload);

    return {
      ok: true,
      status: 200,
      user: {
        id: decrypted.id || accountId,
        name: decrypted.name,
        username: decrypted.username,
        email: decrypted.email,
        phone: decrypted.phone,
        isVerified: true,
        pinSalt: salt,
        cloudPinHash: typeof decrypted.pinHash === 'string' ? decrypted.pinHash : undefined,
      },
    };
  } catch {
    return {
      ok: false,
      status: 401,
      error: 'Invalid credentials. Check your username, email, phone number, or password.',
    };
  }
}

export type CloudAdminRole = 'super_admin' | 'admin_1';

export interface CloudAdminVaultUser {
  role: CloudAdminRole;
  email: string;
  username: string;
  name: string;
}

export async function createAdminVaultCloud(params: {
  role: CloudAdminRole;
  email: string;
  username: string;
  name?: string;
  password: string;
}): Promise<{ ok: boolean; alreadyExists?: boolean; error?: string }> {
  const role = params.role;
  const email = String(params.email || '').trim().toLowerCase().slice(0, 160);
  const username = String(params.username || '').trim().replace(/^@+/, '').slice(0, 32);
  const name = String(params.name || (role === 'super_admin' ? 'Super Admin' : 'Admin 1'))
    .trim()
    .slice(0, 80);
  const password = String(params.password || '');

  if (!email || !username || password.trim().length < 6) {
    return { ok: false, error: 'Invalid admin vault parameters.' };
  }

  const db = getSharedFirestore();
  const ref = doc(db, 'adminVaults', role);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    return { ok: false, alreadyExists: true, error: 'Admin vault already initialized.' };
  }

  const salt = randomHex(16);
  const { aesKey, authVerifier } = await deriveKeyAndVerifier(password, salt);
  const { cipherIv, cipherPayload } = await encryptPayload(aesKey, {
    role,
    email,
    username,
    name,
    updatedAt: new Date().toISOString(),
  });

  await setDoc(ref, {
    role,
    salt,
    authVerifier,
    cipherIv,
    cipherPayload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  return { ok: true };
}

export async function verifyAdminVaultCloud(
  rawIdentifier: string,
  password: string
): Promise<{ ok: boolean; admin?: CloudAdminVaultUser }> {
  const trimmed = String(rawIdentifier || '').trim().slice(0, 160);
  if (!trimmed || !String(password || '').trim()) {
    return { ok: false };
  }

  const normalizedInput = trimmed.toLowerCase();
  const normalizedHandle = trimmed.replace(/^@+/, '').toLowerCase();
  const db = getSharedFirestore();

  for (const role of ['super_admin', 'admin_1'] as const) {
    try {
      const snap = await getDoc(doc(db, 'adminVaults', role));
      if (!snap.exists()) continue;
      const vault = snap.data();
      const salt = typeof vault.salt === 'string' ? vault.salt : '';
      const storedVerifier = typeof vault.authVerifier === 'string' ? vault.authVerifier : '';
      const cipherIv = typeof vault.cipherIv === 'string' ? vault.cipherIv : '';
      const cipherPayload = typeof vault.cipherPayload === 'string' ? vault.cipherPayload : '';
      if (!salt || !storedVerifier || !cipherIv || !cipherPayload) continue;

      const { aesKey, authVerifier } = await deriveKeyAndVerifier(password, salt);
      if (!constantTimeEqualHex(authVerifier, storedVerifier)) continue;

      const decrypted = await decryptPayload<{
        role?: CloudAdminRole;
        email: string;
        username: string;
        name?: string;
      }>(aesKey, cipherIv, cipherPayload);

      const vaultEmail = String(decrypted.email || '').trim().toLowerCase();
      const vaultUsername = String(decrypted.username || '').trim().replace(/^@+/, '');
      const vaultUsernameLower = vaultUsername.toLowerCase();

      if (
        normalizedInput === vaultEmail ||
        normalizedHandle === vaultUsernameLower
      ) {
        return {
          ok: true,
          admin: {
            role: decrypted.role === 'admin_1' ? 'admin_1' : role,
            email: vaultEmail,
            username: vaultUsername,
            name: decrypted.name || (role === 'super_admin' ? 'Super Admin' : 'Admin 1'),
          },
        };
      }
    } catch {
      // Ignore single vault decode failure and check next role
    }
  }

  return { ok: false };
}
