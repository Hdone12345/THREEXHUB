import { getApps, initializeApp } from 'firebase/app';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

export type ProfileGender = '' | 'Male' | 'Female';

export interface PortalUserProfileData {
  profileId: string;
  fullName: string;
  gender: ProfileGender;
  dateOfBirth: string;
  state: string;
  lga: string;
  passportUrl: string;
  passportStoragePath: string;
  updatedAt?: string;
}

export interface PortalUserProfileInput {
  fullName: string;
  gender: ProfileGender;
  dateOfBirth: string;
  state: string;
  lga: string;
  passportUrl: string;
  passportStoragePath: string;
}

let cachedProfileDb: Firestore | null = null;

function getProfileFirestore(): Firestore {
  if (cachedProfileDb) return cachedProfileDb;
  const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  if (typeof window !== 'undefined') {
    cachedProfileDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
    return cachedProfileDb;
  }
  try {
    cachedProfileDb = initializeFirestore(
      app,
      { ignoreUndefinedProperties: true },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    cachedProfileDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  return cachedProfileDb;
}

export function sanitizeCloudProfileId(rawUserId: string): string {
  const cleaned = String(rawUserId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length >= 3) return cleaned;
  return `usr_${cleaned || 'unknown'}`;
}

function sanitizePassportUrl(raw: unknown): string {
  const url = String(raw || '').trim();
  if (!url) return '';
  if (
    url.length >= 24 &&
    url.length <= 2048 &&
    /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//.test(url)
  ) {
    return url;
  }
  return '';
}

function sanitizePassportStoragePath(raw: unknown): string {
  const storagePath = String(raw || '').trim();
  if (!storagePath) return '';
  if (
    storagePath.length >= 8 &&
    storagePath.length <= 320 &&
    /^uploads\/[a-zA-Z0-9_-]+\/slips\/[a-zA-Z0-9_.-]+$/.test(storagePath)
  ) {
    return storagePath;
  }
  return '';
}

function sanitizeGender(raw: unknown): ProfileGender {
  const val = String(raw || '').trim();
  if (val === 'Male' || val === 'Female') return val;
  return '';
}

function sanitizeDob(raw: unknown): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  return '';
}

function mapTimestampIso(val: unknown): string | undefined {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (
    val &&
    typeof val === 'object' &&
    'seconds' in val &&
    typeof (val as { seconds?: unknown }).seconds === 'number'
  ) {
    return new Date(((val as { seconds: number }).seconds || 0) * 1000).toISOString();
  }
  return undefined;
}

export async function getCloudUserProfile(rawUserId: string): Promise<PortalUserProfileData | null> {
  const profileId = sanitizeCloudProfileId(rawUserId);
  const db = getProfileFirestore();
  const profileRef = doc(db, 'portalProfiles', profileId);

  try {
    let snap;
    if (typeof window !== 'undefined') {
      snap = await getDoc(profileRef);
    } else {
      try {
        snap = await getDocFromServer(profileRef);
      } catch {
        snap = await getDoc(profileRef);
      }
    }
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      profileId,
      fullName: String(data.fullName || '').trim().slice(0, 120),
      gender: sanitizeGender(data.gender),
      dateOfBirth: sanitizeDob(data.dateOfBirth),
      state: String(data.state || '').trim().slice(0, 64),
      lga: String(data.lga || '').trim().slice(0, 80),
      passportUrl: sanitizePassportUrl(data.passportUrl),
      passportStoragePath: sanitizePassportStoragePath(data.passportStoragePath),
      updatedAt: mapTimestampIso(data.updatedAt),
    };
  } catch (err) {
    console.warn('Could not fetch cloud user profile:', err);
    return null;
  }
}

export async function saveCloudUserProfile(
  rawUserId: string,
  input: PortalUserProfileInput
): Promise<PortalUserProfileData> {
  const profileId = sanitizeCloudProfileId(rawUserId);
  const fullName = String(input.fullName || '').trim().slice(0, 120);
  if (!fullName) {
    throw new Error('Full name is required.');
  }

  const gender = sanitizeGender(input.gender);
  const dateOfBirth = sanitizeDob(input.dateOfBirth);
  const state = String(input.state || '').trim().slice(0, 64);
  const lga = String(input.lga || '').trim().slice(0, 80);
  const passportUrl = sanitizePassportUrl(input.passportUrl);
  const passportStoragePath = passportUrl ? sanitizePassportStoragePath(input.passportStoragePath) : '';

  const db = getProfileFirestore();
  const profileRef = doc(db, 'portalProfiles', profileId);

  await runTransaction(db, async (tx) => {
    const existingSnap = await tx.get(profileRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Record<string, unknown>;
      tx.update(profileRef, {
        profileId,
        fullName,
        gender,
        dateOfBirth,
        state,
        lga,
        passportUrl,
        passportStoragePath,
        createdAt: existingData.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      tx.set(profileRef, {
        profileId,
        fullName,
        gender,
        dateOfBirth,
        state,
        lga,
        passportUrl,
        passportStoragePath,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  });

  return {
    profileId,
    fullName,
    gender,
    dateOfBirth,
    state,
    lga,
    passportUrl,
    passportStoragePath,
    updatedAt: new Date().toISOString(),
  };
}
