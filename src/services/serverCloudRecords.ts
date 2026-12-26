import { getApps, initializeApp } from 'firebase/app';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  initializeFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import {
  getDownloadURL,
  getStorage,
  ref,
  uploadBytes,
  type FirebaseStorage,
} from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { isValidBvnNumber, normalizeBvnNumber, normalizeNigerianPhone } from '../../lib/verifyplatformConfig';

export type ServerVerificationType =
  | 'BVN_FULL_DETAILS'
  | 'BVN_PREMIUM'
  | 'NIN_BASIC'
  | 'NIN_REGULAR'
  | 'NIN_STANDARD'
  | 'NIN_PREMIUM'
  | 'NIN_VNIN'
  | 'VERIFICATION';

export interface ServerCloudRecordResult {
  ok: boolean;
  docId: string;
  userId: string;
  downloadURL: string;
  pdfUrl: string;
  storagePath: string;
  hasOriginalPdf: boolean;
  photoDownloadURL: string;
  photoUrl: string;
  photoStoragePath: string;
  apiReference: string;
  fileName: string;
  fileSize: number;
  error?: string;
}

export interface ServerStoredVerificationDoc {
  docId: string;
  userId: string;
  reference: string;
  apiReference: string | null;
  type: string;
  nin: string | null;
  bvn: string | null;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  middleName: string | null;
  dateOfBirth: string | null;
  gender: string | null;
  phoneNumber: string | null;
  stateOfOrigin: string | null;
  address: string | null;
  residenceLga: string | null;
  trackingId: string | null;
  photoDownloadURL: string;
  photoUrl: string;
  photoStoragePath: string;
  slipType: string | null;
  method: string | null;
  label: string;
  fileName: string;
  downloadURL: string;
  pdfUrl: string;
  storagePath: string;
  hasOriginalPdf: boolean;
  createdAtMs: number;
}

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PORTRAIT_BYTES = 8 * 1024 * 1024;
const ALLOWED_VERIFICATION_TYPES: ServerVerificationType[] = [
  'BVN_FULL_DETAILS',
  'BVN_PREMIUM',
  'NIN_BASIC',
  'NIN_REGULAR',
  'NIN_STANDARD',
  'NIN_PREMIUM',
  'NIN_VNIN',
  'VERIFICATION',
];

let cachedServerDb: Firestore | null = null;
let cachedServerStorage: FirebaseStorage | null = null;

function getServerFirebaseApp() {
  return getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
}

function getServerFirestore(): Firestore {
  if (cachedServerDb) return cachedServerDb;
  const app = getServerFirebaseApp();
  try {
    cachedServerDb = initializeFirestore(
      app,
      {
        ignoreUndefinedProperties: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    cachedServerDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  return cachedServerDb;
}

function getServerStorage(): FirebaseStorage {
  if (cachedServerStorage) return cachedServerStorage;
  cachedServerStorage = getStorage(getServerFirebaseApp());
  return cachedServerStorage;
}

export function sanitizeServerSegment(raw: string, fallback = 'item', maxLen = 96): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, maxLen);
  if (cleaned.length >= 3) return cleaned;
  return `${fallback}_${Date.now().toString(36)}`;
}

function sanitizeServerPdfFileName(raw: string, fallbackRef: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  if (cleaned.length >= 3) {
    return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned.slice(0, 116)}.pdf`;
  }
  return `3XHub-Slip-${fallbackRef}.pdf`;
}

function decodeBase64PdfBytes(pdfBase64?: string | null): Uint8Array | null {
  try {
    let cleaned = String(pdfBase64 || '').trim();
    if (!cleaned) return null;
    while (/^data:[^;,]+(?:;[^;,]+)*;base64,/i.test(cleaned)) {
      cleaned = cleaned.replace(/^data:[^;,]+(?:;[^;,]+)*;base64,/i, '').trim();
    }
    cleaned = cleaned
      .replace(/\\\//g, '/')
      .replace(/\s+/g, '')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    if (cleaned.length < 32) return null;
    const mod = cleaned.length % 4;
    if (mod === 2) cleaned += '==';
    else if (mod === 3) cleaned += '=';
    const buf = Buffer.from(cleaned, 'base64');
    if (!buf || buf.length === 0 || buf.length > MAX_PDF_BYTES) return null;
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch {
    return null;
  }
}

function isAllowedFirebaseStorageUrl(raw?: string | null): boolean {
  const s = String(raw || '').trim();
  return (
    s.length >= 24 &&
    s.length <= 2048 &&
    /^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(s)
  );
}

function decodeBase64ImageBytes(
  raw?: string | null
): { bytes: Uint8Array; contentType: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' } | null {
  try {
    let cleaned = String(raw || '').trim();
    if (!cleaned || /^https?:\/\//i.test(cleaned)) return null;
    let hintedMime: string | null = null;
    const dataUrlMatch = cleaned.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,/i);
    if (dataUrlMatch) {
      hintedMime = dataUrlMatch[1].toLowerCase();
      cleaned = cleaned.slice(dataUrlMatch[0].length).trim();
    } else if (/^data:/i.test(cleaned)) {
      return null;
    }
    cleaned = cleaned.replace(/\\\//g, '/').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (cleaned.length < 32) return null;
    const mod = cleaned.length % 4;
    if (mod === 2) cleaned += '==';
    else if (mod === 3) cleaned += '=';
    const buf = Buffer.from(cleaned, 'base64');
    if (!buf || buf.length < 100 || buf.length > MAX_PORTRAIT_BYTES) return null;

    // Sniff actual magic bytes (never trust extension/hint alone)
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), contentType: 'image/jpeg', ext: 'jpg' };
    }
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), contentType: 'image/png', ext: 'png' };
    }
    if (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), contentType: 'image/webp', ext: 'webp' };
    }
    if (hintedMime === 'image/png') {
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), contentType: 'image/png', ext: 'png' };
    }
    if (hintedMime === 'image/webp') {
      return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), contentType: 'image/webp', ext: 'webp' };
    }
    return null;
  } catch {
    return null;
  }
}

async function uploadVerificationPortraitToStorage(params: {
  safeUid: string;
  safeRef: string;
  photoInput?: string | null;
}): Promise<{ photoDownloadURL: string; photoStoragePath: string }> {
  const raw = String(params.photoInput || '').trim();
  if (!raw) return { photoDownloadURL: '', photoStoragePath: '' };
  if (isAllowedFirebaseStorageUrl(raw)) {
    return { photoDownloadURL: raw, photoStoragePath: '' };
  }
  const decoded = decodeBase64ImageBytes(raw);
  if (!decoded) return { photoDownloadURL: '', photoStoragePath: '' };

  const primaryPath = `verifications/${params.safeUid}/${params.safeRef}_photo.${decoded.ext}`;
  const fallbackPath = `uploads/${params.safeUid}/slips/verif_photo_${params.safeRef}.${decoded.ext}`;
  const storage = getServerStorage();
  const metadata = {
    contentType: decoded.contentType,
    customMetadata: {
      userId: params.safeUid,
      category: 'verification_photo',
      reference: params.safeRef,
    },
  };

  try {
    const primaryRef = ref(storage, primaryPath);
    await uploadBytes(primaryRef, decoded.bytes, metadata);
    const url = await getDownloadURL(primaryRef);
    return { photoDownloadURL: url, photoStoragePath: primaryPath };
  } catch (primaryErr) {
    try {
      const fallbackRef = ref(storage, fallbackPath);
      await uploadBytes(fallbackRef, decoded.bytes, metadata);
      const url = await getDownloadURL(fallbackRef);
      return { photoDownloadURL: url, photoStoragePath: fallbackPath };
    } catch (fallbackErr) {
      console.warn(
        `[ServerCloudRecords] Portrait Firebase Storage upload skipped (${primaryPath}):`,
        primaryErr instanceof Error ? primaryErr.message : primaryErr,
        fallbackErr instanceof Error ? fallbackErr.message : fallbackErr
      );
      return { photoDownloadURL: '', photoStoragePath: '' };
    }
  }
}

export async function logServerActivity(params: {
  userId: string;
  serviceType: string;
  title: string;
  reference: string;
  amount: number;
  status: 'success' | 'pending' | 'failed';
}): Promise<void> {
  try {
    const db = getServerFirestore();
    const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
    const safeRef = sanitizeServerSegment(params.reference, 'ref', 96);
    const safeDocId = sanitizeServerSegment(`act_${safeRef}`, 'act', 120);
    await setDoc(doc(db, 'activity_logs', safeDocId), {
      docId: safeDocId,
      userId: safeUid,
      serviceType: String(params.serviceType || 'SERVICE').trim().slice(0, 48),
      title: String(params.title || '3X Hub Service').trim().slice(0, 180),
      reference: safeRef,
      amount: Number.isFinite(params.amount) && params.amount >= 0 ? Math.round(params.amount) : 0,
      status: params.status,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('[ServerCloudRecords] activity_logs write skipped:', err instanceof Error ? err.message : err);
  }
}

async function uploadPdfBytesWithFallback(params: {
  safeUid: string;
  safeRef: string;
  safeFileName: string;
  safeType: ServerVerificationType;
  pdfBytes: Uint8Array;
  preferredPath?: string;
  forceNewPath?: boolean;
}): Promise<{ url: string; storagePath: string; err?: string }> {
  const storage = getServerStorage();
  const uniqueSuffix = Date.now().toString(36);
  const primaryPath = params.forceNewPath
    ? `slips/${params.safeUid}/${params.safeRef}_${uniqueSuffix}.pdf`
    : params.preferredPath || `verifications/${params.safeUid}/${params.safeRef}.pdf`;
  const fallbackPath = `slips/${params.safeUid}/${params.safeRef}_${uniqueSuffix}.pdf`;
  const metadata = {
    contentType: 'application/pdf',
    contentDisposition: `inline; filename="${params.safeFileName}"`,
    customMetadata: {
      userId: params.safeUid,
      category: 'verification',
      type: params.safeType,
      reference: params.safeRef,
    },
  };

  try {
    const primaryRef = ref(storage, primaryPath);
    await uploadBytes(primaryRef, params.pdfBytes, metadata);
    const url = await getDownloadURL(primaryRef);
    return { url, storagePath: primaryPath };
  } catch (primaryErr) {
    if (primaryPath === fallbackPath) {
      const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      console.warn(`[ServerCloudRecords] Firebase Storage PDF upload failed (${primaryPath}):`, msg);
      return { url: '', storagePath: primaryPath, err: msg };
    }
    try {
      const fallbackRef = ref(storage, fallbackPath);
      await uploadBytes(fallbackRef, params.pdfBytes, metadata);
      const url = await getDownloadURL(fallbackRef);
      return { url, storagePath: fallbackPath };
    } catch (fallbackErr) {
      const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      console.warn(
        `[ServerCloudRecords] Firebase Storage PDF upload failed (${primaryPath} & ${fallbackPath}):`,
        primaryMsg,
        fallbackMsg
      );
      return { url: '', storagePath: primaryPath, err: fallbackMsg || primaryMsg };
    }
  }
}

/**
 * Server-First Atomic Save for Verification Slips (NIN, BVN, Demo NIN, Personalisation, etc.).
 * 1. Decodes exact raw `pdf_base64` bytes directly (zero modification, zero /tmp disk writes).
 * 2. Uploads exact PDF bytes to Firebase Storage (`verifications/{uid}/{reference}.pdf`, fallback `slips/{uid}/{reference}.pdf`)
 *    with `Content-Type: application/pdf` and `Content-Disposition: inline`.
 * 3. Writes lightweight metadata (`downloadURL`, `pdfUrl`, `storagePath`, `hasOriginalPdf`, `photoUrl`, `apiReference`, ...)
 *    to Firestore `verifications/{docId}` (NEVER stores base64 in Firestore).
 */
export async function persistVerificationSlipServerFirst(params: {
  userId: string;
  reference: string;
  apiReference?: string | null;
  pdfBase64?: string | null;
  photoBase64?: string | null;
  fileName?: string;
  label: string;
  type?: ServerVerificationType;
  bvn?: string | null;
  nin?: string | null;
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  phoneNumber?: string | null;
  stateOfOrigin?: string | null;
  address?: string | null;
  residenceLga?: string | null;
  trackingId?: string | null;
  slipType?: string | null;
  method?: string | null;
  amount?: number;
}): Promise<ServerCloudRecordResult> {
  const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
  const safeRef = sanitizeServerSegment(params.reference, 'verif', 96);
  const safeApiRef = String(params.apiReference || safeRef).trim().slice(0, 120);
  const safeDocId = sanitizeServerSegment(`ver_${safeRef}`, 'ver', 120);
  const defaultStoragePath = `verifications/${safeUid}/${safeRef}.pdf`;
  const safeFileName = sanitizeServerPdfFileName(params.fileName || '', safeRef);
  const safeLabel =
    String(params.label || `Verified Slip (${safeRef})`).trim().slice(0, 180) ||
    `Verified Slip (${safeRef})`;
  const safeType: ServerVerificationType =
    params.type && ALLOWED_VERIFICATION_TYPES.includes(params.type) ? params.type : 'VERIFICATION';
  const cleanBvn = String(params.bvn || '').replace(/\D/g, '');
  const safeBvn = cleanBvn.length === 11 ? cleanBvn : '';
  const cleanNin = String(params.nin || '').replace(/\D/g, '');
  const safeNin = cleanNin.length === 11 ? cleanNin : '';
  const safeFullName = String(params.fullName || '').trim().slice(0, 140);
  const safeFirstName = String(params.firstName || '').trim().slice(0, 80);
  const safeLastName = String(params.lastName || '').trim().slice(0, 80);
  const safeMiddleName = String(params.middleName || '').trim().slice(0, 80);
  const safeDob = String(params.dateOfBirth || '').trim().slice(0, 40);
  const safeGender = String(params.gender || '').trim().slice(0, 24);
  const safePhone = String(params.phoneNumber || '').trim().slice(0, 32);
  const safeState = String(params.stateOfOrigin || '').trim().slice(0, 80);
  const safeAddress = String(params.address || '').trim().slice(0, 240);
  const safeResidenceLga = String(params.residenceLga || '').trim().slice(0, 80);
  const safeTrackingId = String(params.trackingId || '').trim().slice(0, 96);
  const safeSlipType = String(params.slipType || '').trim().slice(0, 40);
  const safeMethod = String(params.method || '').trim().slice(0, 24);

  const db = getServerFirestore();
  const docRef = doc(db, 'verifications', safeDocId);
  const pdfBytes = decodeBase64PdfBytes(params.pdfBase64);

  const fileSize = pdfBytes ? pdfBytes.byteLength : 0;

  // Upload exact original PDF bytes and verified portrait photo directly to Firebase Storage in parallel
  const [pdfUploadRes, portraitUploadRes] = await Promise.all([
    (async () => {
      if (!pdfBytes || pdfBytes.byteLength === 0) {
        return { url: '', storagePath: defaultStoragePath, err: undefined as string | undefined };
      }
      return uploadPdfBytesWithFallback({
        safeUid,
        safeRef,
        safeFileName,
        safeType,
        pdfBytes,
        preferredPath: defaultStoragePath,
      });
    })(),
    uploadVerificationPortraitToStorage({
      safeUid,
      safeRef,
      photoInput: params.photoBase64,
    }),
  ]);

  const downloadURL = pdfUploadRes.url;
  const effectiveStoragePath = pdfUploadRes.storagePath || defaultStoragePath;
  const storageError = pdfUploadRes.err;
  const hasOriginalPdf = Boolean(downloadURL);
  const photoDownloadURL = portraitUploadRes.photoDownloadURL;
  const photoStoragePath = portraitUploadRes.photoStoragePath;

  // Save lightweight metadata + permanent Firebase Storage URLs to Firestore (never storing base64)
  try {
    await setDoc(docRef, {
      docId: safeDocId,
      userId: safeUid,
      category: 'verification',
      type: safeType,
      bvn: safeBvn,
      nin: safeNin,
      fullName: safeFullName,
      firstName: safeFirstName,
      lastName: safeLastName,
      middleName: safeMiddleName,
      dateOfBirth: safeDob,
      gender: safeGender,
      phoneNumber: safePhone,
      stateOfOrigin: safeState,
      address: safeAddress,
      residenceLga: safeResidenceLga,
      trackingId: safeTrackingId,
      photoDownloadURL,
      photoUrl: photoDownloadURL,
      photoStoragePath,
      slipType: safeSlipType,
      method: safeMethod,
      downloadURL,
      pdfUrl: downloadURL,
      storagePath: effectiveStoragePath,
      hasOriginalPdf,
      apiReference: safeApiRef,
      fileName: safeFileName,
      contentType: 'application/pdf',
      fileSize,
      reference: safeRef,
      label: safeLabel,
      createdAt: serverTimestamp(),
    });

    await logServerActivity({
      userId: safeUid,
      serviceType: safeType,
      title: safeLabel,
      reference: safeRef,
      amount: typeof params.amount === 'number' ? params.amount : 0,
      status: 'success',
    });

    return {
      ok: true,
      docId: safeDocId,
      userId: safeUid,
      downloadURL,
      pdfUrl: downloadURL,
      storagePath: effectiveStoragePath,
      hasOriginalPdf,
      photoDownloadURL,
      photoUrl: photoDownloadURL,
      photoStoragePath,
      apiReference: safeApiRef,
      fileName: safeFileName,
      fileSize,
      ...(storageError ? { error: storageError } : {}),
    };
  } catch (fsErr) {
    const errMsg = fsErr instanceof Error ? fsErr.message : String(fsErr);
    console.warn(`[ServerCloudRecords] Firestore verification write failed (${safeDocId}):`, errMsg);
    return {
      ok: Boolean(downloadURL || photoDownloadURL),
      docId: safeDocId,
      userId: safeUid,
      downloadURL,
      pdfUrl: downloadURL,
      storagePath: effectiveStoragePath,
      hasOriginalPdf,
      photoDownloadURL,
      photoUrl: photoDownloadURL,
      photoStoragePath,
      apiReference: safeApiRef,
      fileName: safeFileName,
      fileSize,
      error: errMsg,
    };
  }
}

/**
 * One-time backfill for existing Firestore verification documents that already have a Firebase Storage PDF
 * (`downloadURL`) but were created before portrait photo & biodata fields were stored.
 * Uploads the extracted original portrait directly to Firebase Storage and updates only the empty fields.
 */
export async function backfillVerificationPhotoAndBiodataServerFirst(params: {
  docId: string;
  userId: string;
  reference: string;
  photoBase64?: string | null;
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  phoneNumber?: string | null;
  stateOfOrigin?: string | null;
  address?: string | null;
  residenceLga?: string | null;
  trackingId?: string | null;
  nin?: string | null;
  bvn?: string | null;
}): Promise<{ ok: boolean; photoDownloadURL: string; photoStoragePath: string }> {
  const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
  const safeRef = sanitizeServerSegment(params.reference, 'verif', 96);
  const safeDocId = sanitizeServerSegment(params.docId || `ver_${safeRef}`, 'ver', 120);

  const { photoDownloadURL, photoStoragePath } = await uploadVerificationPortraitToStorage({
    safeUid,
    safeRef,
    photoInput: params.photoBase64,
  });

  const patch: Record<string, string> = {};
  if (photoDownloadURL) {
    patch.photoDownloadURL = photoDownloadURL;
    patch.photoUrl = photoDownloadURL;
  }
  if (photoStoragePath) patch.photoStoragePath = photoStoragePath;
  if (params.fullName && String(params.fullName).trim()) patch.fullName = String(params.fullName).trim().slice(0, 140);
  if (params.firstName && String(params.firstName).trim()) patch.firstName = String(params.firstName).trim().slice(0, 80);
  if (params.lastName && String(params.lastName).trim()) patch.lastName = String(params.lastName).trim().slice(0, 80);
  if (params.middleName && String(params.middleName).trim()) patch.middleName = String(params.middleName).trim().slice(0, 80);
  if (params.dateOfBirth && String(params.dateOfBirth).trim()) patch.dateOfBirth = String(params.dateOfBirth).trim().slice(0, 40);
  if (params.gender && String(params.gender).trim()) patch.gender = String(params.gender).trim().slice(0, 24);
  if (params.phoneNumber && String(params.phoneNumber).trim()) patch.phoneNumber = String(params.phoneNumber).trim().slice(0, 32);
  if (params.stateOfOrigin && String(params.stateOfOrigin).trim()) patch.stateOfOrigin = String(params.stateOfOrigin).trim().slice(0, 80);
  if (params.address && String(params.address).trim()) patch.address = String(params.address).trim().slice(0, 240);
  if (params.residenceLga && String(params.residenceLga).trim()) patch.residenceLga = String(params.residenceLga).trim().slice(0, 80);
  if (params.trackingId && String(params.trackingId).trim()) patch.trackingId = String(params.trackingId).trim().slice(0, 96);
  const cleanNin = String(params.nin || '').replace(/\D/g, '');
  if (cleanNin.length === 11) patch.nin = cleanNin;
  const cleanBvn = String(params.bvn || '').replace(/\D/g, '');
  if (cleanBvn.length === 11) patch.bvn = cleanBvn;

  if (Object.keys(patch).length === 0) {
    return { ok: false, photoDownloadURL: '', photoStoragePath: '' };
  }

  try {
    const db = getServerFirestore();
    const docRef = doc(db, 'verifications', safeDocId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      return { ok: false, photoDownloadURL, photoStoragePath };
    }
    const existing = snap.data() as Record<string, unknown>;
    const existingPhoto = typeof existing.photoDownloadURL === 'string' ? existing.photoDownloadURL.trim() : '';
    if (existingPhoto) {
      return { ok: true, photoDownloadURL: existingPhoto, photoStoragePath: String(existing.photoStoragePath || '') };
    }
    await updateDoc(docRef, patch);
    return { ok: true, photoDownloadURL, photoStoragePath };
  } catch (err) {
    console.warn(
      `[ServerCloudRecords] Verification backfill skipped (${safeDocId}):`,
      err instanceof Error ? err.message : err
    );
    return { ok: false, photoDownloadURL, photoStoragePath };
  }
}

/**
 * Persists recovered exact raw PDF bytes (`contentType: 'application/pdf'`) and real portrait photo
 * directly to Firebase Storage and updates the Firestore verification document strictly adhering to
 * `firestore.rules` (using two separate targeted `updateDoc` calls: Branch 1 for `downloadURL`/`fileSize`,
 * Branch 2 for `photoDownloadURL`/`photoStoragePath`/biodata).
 */
export async function persistRecoveredVerificationAssetsServerFirst(params: {
  docId?: string | null;
  userId: string;
  reference: string;
  apiReference?: string | null;
  pdfBase64?: string | null;
  photoBase64?: string | null;
  fileName?: string | null;
  label?: string | null;
  type?: ServerVerificationType;
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  middleName?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  phoneNumber?: string | null;
  stateOfOrigin?: string | null;
  address?: string | null;
  residenceLga?: string | null;
  trackingId?: string | null;
  nin?: string | null;
  bvn?: string | null;
  slipType?: string | null;
  method?: string | null;
  forceUploadPdf?: boolean;
}): Promise<{
  ok: boolean;
  docId: string;
  downloadURL: string;
  pdfUrl: string;
  storagePath: string;
  hasOriginalPdf: boolean;
  photoDownloadURL: string;
  photoUrl: string;
  photoStoragePath: string;
  apiReference: string;
  fileSize: number;
  error?: string;
}> {
  const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
  const safeRef = sanitizeServerSegment(params.reference, 'verif', 96);
  const safeApiRef = String(params.apiReference || safeRef).trim().slice(0, 120);
  const safeDocId = sanitizeServerSegment(params.docId || `ver_${safeRef}`, 'ver', 120);
  const defaultStoragePath = `verifications/${safeUid}/${safeRef}.pdf`;
  const safeFileName = sanitizeServerPdfFileName(params.fileName || '', safeRef);
  const safeLabel =
    String(params.label || `Verified Slip (${safeRef})`).trim().slice(0, 180) ||
    `Verified Slip (${safeRef})`;
  const safeType: ServerVerificationType =
    params.type && ALLOWED_VERIFICATION_TYPES.includes(params.type) ? params.type : 'VERIFICATION';

  const db = getServerFirestore();
  const docRef = doc(db, 'verifications', safeDocId);
  let existingSnapData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      existingSnapData = snap.data() as Record<string, unknown>;
    }
  } catch {
    existingSnapData = null;
  }

  const effectiveUid =
    existingSnapData && typeof existingSnapData.userId === 'string' && existingSnapData.userId.trim()
      ? sanitizeServerSegment(existingSnapData.userId, safeUid, 120)
      : safeUid;
  let effectiveStoragePath =
    existingSnapData && typeof existingSnapData.storagePath === 'string' && existingSnapData.storagePath.trim()
      ? existingSnapData.storagePath.trim()
      : defaultStoragePath;

  const pdfBytes = decodeBase64PdfBytes(params.pdfBase64);
  const existingDownloadUrl =
    existingSnapData && typeof existingSnapData.downloadURL === 'string'
      ? existingSnapData.downloadURL.trim()
      : '';
  let downloadURL = params.forceUploadPdf ? '' : existingDownloadUrl;
  let fileSize = pdfBytes ? pdfBytes.byteLength : Number(existingSnapData?.fileSize || 0) || 0;
  let storageError: string | undefined;

  let photoDownloadURL =
    existingSnapData && typeof existingSnapData.photoDownloadURL === 'string'
      ? existingSnapData.photoDownloadURL.trim()
      : existingSnapData && typeof existingSnapData.photoUrl === 'string'
        ? existingSnapData.photoUrl.trim()
        : '';
  let photoStoragePath =
    existingSnapData && typeof existingSnapData.photoStoragePath === 'string'
      ? existingSnapData.photoStoragePath.trim()
      : '';

  const [pdfUploadRes, portraitUploadRes] = await Promise.all([
    (async () => {
      if ((downloadURL && !params.forceUploadPdf) || !pdfBytes || pdfBytes.byteLength === 0) {
        return { url: downloadURL, storagePath: effectiveStoragePath, err: undefined as string | undefined };
      }
      return uploadPdfBytesWithFallback({
        safeUid: effectiveUid,
        safeRef,
        safeFileName,
        safeType,
        pdfBytes,
        preferredPath: effectiveStoragePath,
        forceNewPath: Boolean(params.forceUploadPdf),
      });
    })(),
    (async () => {
      if (photoDownloadURL || !params.photoBase64) {
        return { photoDownloadURL, photoStoragePath };
      }
      return uploadVerificationPortraitToStorage({
        safeUid: effectiveUid,
        safeRef,
        photoInput: params.photoBase64,
      });
    })(),
  ]);

  if (pdfUploadRes.url) {
    downloadURL = pdfUploadRes.url;
    effectiveStoragePath = pdfUploadRes.storagePath || effectiveStoragePath;
  } else if (!downloadURL && existingDownloadUrl && !params.forceUploadPdf) {
    downloadURL = existingDownloadUrl;
  }
  storageError = pdfUploadRes.err;
  if (!photoDownloadURL && portraitUploadRes.photoDownloadURL) {
    photoDownloadURL = portraitUploadRes.photoDownloadURL;
    photoStoragePath = portraitUploadRes.photoStoragePath;
  }

  const cleanNin = String(params.nin || '').replace(/\D/g, '');
  const cleanBvn = String(params.bvn || '').replace(/\D/g, '');

  const biodataPatch: Record<string, string> = {};
  if (photoDownloadURL) {
    biodataPatch.photoDownloadURL = photoDownloadURL;
    biodataPatch.photoUrl = photoDownloadURL;
  }
  if (photoStoragePath) biodataPatch.photoStoragePath = photoStoragePath;
  if (params.fullName && String(params.fullName).trim()) biodataPatch.fullName = String(params.fullName).trim().slice(0, 140);
  if (params.firstName && String(params.firstName).trim()) biodataPatch.firstName = String(params.firstName).trim().slice(0, 80);
  if (params.lastName && String(params.lastName).trim()) biodataPatch.lastName = String(params.lastName).trim().slice(0, 80);
  if (params.middleName && String(params.middleName).trim()) biodataPatch.middleName = String(params.middleName).trim().slice(0, 80);
  if (params.dateOfBirth && String(params.dateOfBirth).trim()) biodataPatch.dateOfBirth = String(params.dateOfBirth).trim().slice(0, 40);
  if (params.gender && String(params.gender).trim()) biodataPatch.gender = String(params.gender).trim().slice(0, 24);
  if (params.phoneNumber && String(params.phoneNumber).trim()) biodataPatch.phoneNumber = String(params.phoneNumber).trim().slice(0, 32);
  if (params.stateOfOrigin && String(params.stateOfOrigin).trim()) biodataPatch.stateOfOrigin = String(params.stateOfOrigin).trim().slice(0, 80);
  if (params.address && String(params.address).trim()) biodataPatch.address = String(params.address).trim().slice(0, 240);
  if (params.residenceLga && String(params.residenceLga).trim()) biodataPatch.residenceLga = String(params.residenceLga).trim().slice(0, 80);
  if (params.trackingId && String(params.trackingId).trim()) biodataPatch.trackingId = String(params.trackingId).trim().slice(0, 96);
  if (cleanNin.length === 11) biodataPatch.nin = cleanNin;
  if (cleanBvn.length === 11) biodataPatch.bvn = cleanBvn;

  const hasOriginalPdf = Boolean(downloadURL);

  try {
    if (!existingSnapData) {
      await setDoc(docRef, {
        docId: safeDocId,
        userId: effectiveUid,
        category: 'verification',
        type: safeType,
        bvn: cleanBvn.length === 11 ? cleanBvn : '',
        nin: cleanNin.length === 11 ? cleanNin : '',
        fullName: biodataPatch.fullName || '',
        firstName: biodataPatch.firstName || '',
        lastName: biodataPatch.lastName || '',
        middleName: biodataPatch.middleName || '',
        dateOfBirth: biodataPatch.dateOfBirth || '',
        gender: biodataPatch.gender || '',
        phoneNumber: biodataPatch.phoneNumber || '',
        stateOfOrigin: biodataPatch.stateOfOrigin || '',
        address: biodataPatch.address || '',
        residenceLga: biodataPatch.residenceLga || '',
        trackingId: biodataPatch.trackingId || '',
        photoDownloadURL,
        photoUrl: photoDownloadURL,
        photoStoragePath,
        slipType: String(params.slipType || '').trim().slice(0, 40),
        method: String(params.method || '').trim().slice(0, 24),
        downloadURL,
        pdfUrl: downloadURL,
        storagePath: effectiveStoragePath,
        hasOriginalPdf,
        apiReference: safeApiRef,
        fileName: safeFileName,
        contentType: 'application/pdf',
        fileSize,
        reference: safeRef,
        label: safeLabel,
        createdAt: serverTimestamp(),
      });
    } else {
      const existingUrl = typeof existingSnapData.downloadURL === 'string' ? existingSnapData.downloadURL.trim() : '';
      const existingPdfUrl = typeof existingSnapData.pdfUrl === 'string' ? existingSnapData.pdfUrl.trim() : '';
      const existingPhoto = typeof existingSnapData.photoDownloadURL === 'string' ? existingSnapData.photoDownloadURL.trim() : '';
      const existingPhotoUrl = typeof existingSnapData.photoUrl === 'string' ? existingSnapData.photoUrl.trim() : '';

      // Rule Branch 1: update ONLY ['downloadURL', 'pdfUrl', 'hasOriginalPdf', 'storagePath', 'fileSize', 'apiReference']
      const shouldUpdatePdfFields =
        (!existingUrl ||
          !existingPdfUrl ||
          existingSnapData.hasOriginalPdf !== true ||
          Boolean(params.forceUploadPdf)) &&
        Boolean(downloadURL);
      if (shouldUpdatePdfFields) {
        try {
          await updateDoc(docRef, {
            downloadURL,
            pdfUrl: downloadURL,
            hasOriginalPdf: true,
            storagePath: effectiveStoragePath,
            fileSize,
            apiReference: safeApiRef,
          });
        } catch (err) {
          console.warn(
            `[ServerCloudRecords] Recovered downloadURL/pdfUrl update skipped (${safeDocId}):`,
            err instanceof Error ? err.message : err
          );
        }
      }

      // Rule Branch 2: update photo/biodata in a SEPARATE call when existing photoDownloadURL/photoUrl is empty
      if ((!existingPhoto || !existingPhotoUrl) && Object.keys(biodataPatch).length > 0) {
        try {
          await updateDoc(docRef, biodataPatch);
        } catch (err) {
          console.warn(
            `[ServerCloudRecords] Recovered photo/biodata update skipped (${safeDocId}):`,
            err instanceof Error ? err.message : err
          );
        }
      }
    }

    return {
      ok: Boolean(downloadURL || photoDownloadURL || existingSnapData),
      docId: safeDocId,
      downloadURL,
      pdfUrl: downloadURL,
      storagePath: effectiveStoragePath,
      hasOriginalPdf,
      photoDownloadURL,
      photoUrl: photoDownloadURL,
      photoStoragePath,
      apiReference: safeApiRef,
      fileSize,
      ...(storageError ? { error: storageError } : {}),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[ServerCloudRecords] Recovered asset Firestore save failed (${safeDocId}):`, msg);
    return {
      ok: Boolean(downloadURL || photoDownloadURL),
      docId: safeDocId,
      downloadURL,
      pdfUrl: downloadURL,
      storagePath: effectiveStoragePath,
      hasOriginalPdf,
      photoDownloadURL,
      photoUrl: photoDownloadURL,
      photoStoragePath,
      apiReference: safeApiRef,
      fileSize,
      error: msg,
    };
  }
}

/**
 * Persists a server-received document/image/PDF attachment directly from memory into Firebase Storage
 * under `uploads/{uid}/slips/{docId}.{ext}` (ZERO local filesystem or /tmp writes) and saves only
 * lightweight metadata (`downloadURL`, `storagePath`, `fileName`, `contentType`, `fileSize`) to Firestore.
 */
export async function uploadServerAttachmentToFirebaseStorage(params: {
  userId: string;
  reference: string;
  label: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ ok: boolean; downloadURL: string; storagePath: string; docId: string; error?: string }> {
  const allowedMimes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
  const safeMime = params.mimeType === 'image/jpg' ? 'image/jpeg' : String(params.mimeType || '').toLowerCase().trim();
  if (!allowedMimes.has(safeMime)) {
    return {
      ok: false,
      downloadURL: '',
      storagePath: '',
      docId: '',
      error: 'Unsupported attachment MIME type.',
    };
  }
  if (!params.buffer || params.buffer.length <= 0 || params.buffer.length > MAX_PDF_BYTES) {
    return {
      ok: false,
      downloadURL: '',
      storagePath: '',
      docId: '',
      error: 'Attachment size must be between 1 byte and 25 MB.',
    };
  }

  const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
  const safeRef = sanitizeServerSegment(params.reference, 'req', 96);
  const uniqueSuffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const safeDocId = sanitizeServerSegment(`doc_${safeRef}_${uniqueSuffix}`, 'doc', 120);
  const ext =
    safeMime === 'application/pdf'
      ? 'pdf'
      : safeMime === 'image/png'
        ? 'png'
        : safeMime === 'image/webp'
          ? 'webp'
          : 'jpg';
  const storagePath = `uploads/${safeUid}/slips/${safeDocId}.${ext}`;
  const rawName = String(params.fileName || `${safeDocId}.${ext}`)
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  const safeFileName = rawName.length >= 3 ? rawName : `${safeDocId}.${ext}`;
  const safeLabel = String(params.label || safeFileName).trim().slice(0, 160) || safeFileName;
  const bytes = new Uint8Array(params.buffer.buffer, params.buffer.byteOffset, params.buffer.byteLength);

  try {
    const storage = getServerStorage();
    const storageRef = ref(storage, storagePath);
    await uploadBytes(storageRef, bytes, {
      contentType: safeMime,
      ...(safeMime === 'application/pdf'
        ? { contentDisposition: `attachment; filename="${safeFileName}"` }
        : {}),
      customMetadata: {
        userId: safeUid,
        category: 'slip_upload',
        reference: safeRef,
      },
    });
    const downloadURL = await getDownloadURL(storageRef);

    const db = getServerFirestore();
    await setDoc(doc(db, 'slipUploads', safeDocId), {
      docId: safeDocId,
      userId: safeUid,
      category: 'slip_upload',
      downloadURL,
      storagePath,
      fileName: safeFileName,
      contentType: safeMime,
      fileSize: params.buffer.length,
      reference: safeRef,
      label: safeLabel,
      createdAt: serverTimestamp(),
    });

    return { ok: true, downloadURL, storagePath, docId: safeDocId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[ServerCloudRecords] Attachment Firebase Storage upload failed (${storagePath}):`, msg);
    return { ok: false, downloadURL: '', storagePath, docId: safeDocId, error: msg };
  }
}

/**
 * Server-First Atomic Save for BVN Retrieval requests (persisted to Firestore BEFORE HTTP response).
 */
export async function persistBvnRetrievalServerFirst(params: {
  userId: string;
  phoneNumber: string;
  firstName: string;
  lastName: string;
  retrievedBvn: string | null;
  status: 'pending' | 'completed' | 'failed';
  amount: number;
  reference: string;
  providerTransactionId?: string;
  providerTicketId?: string;
  statusMessage?: string;
}): Promise<{ ok: boolean; docId: string; error?: string }> {
  const db = getServerFirestore();
  const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
  const safeRef = sanitizeServerSegment(params.reference, 'bvnr', 96);
  const safeDocId = sanitizeServerSegment(`bvnr_${safeRef}`, 'bvnr', 120);
  const safePhone = normalizeNigerianPhone(params.phoneNumber);
  const safeFirstName = String(params.firstName || '').trim().slice(0, 60);
  const safeLastName = String(params.lastName || '').trim().slice(0, 60);
  const cleanBvn = params.retrievedBvn ? normalizeBvnNumber(params.retrievedBvn) : '';
  const safeBvn = isValidBvnNumber(cleanBvn) ? cleanBvn : null;
  const safeStatus: 'pending' | 'completed' | 'failed' = safeBvn
    ? 'completed'
    : params.status === 'failed'
      ? 'failed'
      : 'pending';
  const safeAmount = Number.isFinite(params.amount) && params.amount >= 0 ? Math.round(params.amount) : 0;
  const safeProviderTxId = String(params.providerTransactionId || safeRef).trim().slice(0, 96);
  const safeProviderTicketId = String(params.providerTicketId || '').trim().slice(0, 96);
  const safeMessage = String(
    params.statusMessage ||
      (safeStatus === 'completed'
        ? 'BVN retrieved successfully.'
        : 'Submitted. Most requests are completed within 24 hours.')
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

    await logServerActivity({
      userId: safeUid,
      serviceType: 'BVN_RETRIEVAL',
      title: `BVN Retrieval · ${safeFirstName} ${safeLastName} (${safePhone})`,
      reference: safeRef,
      amount: safeAmount,
      status: safeStatus === 'completed' ? 'success' : safeStatus,
    });

    return { ok: true, docId: safeDocId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.warn(`[ServerCloudRecords] bvn_retrievals save failed (${safeDocId}):`, errMsg);
    return { ok: false, docId: safeDocId, error: errMsg };
  }
}

export async function updateBvnRetrievalServerFirst(params: {
  reference: string;
  retrievedBvn: string | null;
  status: 'pending' | 'completed' | 'failed';
  statusMessage?: string;
  providerTransactionId?: string;
  providerTicketId?: string;
}): Promise<void> {
  if (!params.reference) return;
  try {
    const db = getServerFirestore();
    const safeRef = sanitizeServerSegment(params.reference, 'bvnr', 96);
    const safeDocId = sanitizeServerSegment(`bvnr_${safeRef}`, 'bvnr', 120);
    const cleanBvn = params.retrievedBvn ? normalizeBvnNumber(params.retrievedBvn) : '';
    const safeBvn = isValidBvnNumber(cleanBvn) ? cleanBvn : null;
    const safeStatus = safeBvn
      ? 'completed'
      : params.status === 'failed'
        ? 'failed'
        : 'pending';
    const payload: Record<string, unknown> = {
      retrievedBvn: safeBvn,
      status: safeStatus,
      statusMessage: String(params.statusMessage || 'Status updated.').trim().slice(0, 240),
      updatedAt: serverTimestamp(),
    };
    if (typeof params.providerTransactionId === 'string') {
      payload.providerTransactionId = params.providerTransactionId.trim().slice(0, 96);
    }
    if (typeof params.providerTicketId === 'string') {
      payload.providerTicketId = params.providerTicketId.trim().slice(0, 96);
    }
    await updateDoc(doc(db, 'bvn_retrievals', safeDocId), payload);
  } catch (err) {
    console.warn('[ServerCloudRecords] bvn_retrievals update skipped:', err instanceof Error ? err.message : err);
  }
}

/**
 * Server-First Atomic Save for Buy Data orders (`data_orders`) and all VTU orders (`activity_logs`).
 */
export async function persistVtuOrderServerFirst(params: {
  userId: string;
  serviceType: string;
  serviceLabel: string;
  network?: string;
  planId?: string;
  planSize?: string;
  planType?: string;
  validity?: string;
  phoneNumber?: string;
  target: string;
  amount: number;
  status: 'pending' | 'success' | 'failed';
  reference: string;
  providerReference?: string;
  message?: string;
}): Promise<{ ok: boolean; docId: string; dataOrderSaved: boolean }> {
  const db = getServerFirestore();
  const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
  const safeRef = sanitizeServerSegment(params.reference, 'vtu', 96);
  const safeAmount = Number.isFinite(params.amount) && params.amount >= 1 ? Math.round(params.amount) : 1;
  const safeStatus: 'pending' | 'success' | 'failed' =
    params.status === 'success' ? 'success' : params.status === 'failed' ? 'failed' : 'pending';
  const safeProviderRef = String(params.providerReference || safeRef).trim().slice(0, 96);
  const safeMessage = String(params.message || 'Order processed.').trim().slice(0, 240);

  let dataOrderSaved = false;
  const safeDocId = sanitizeServerSegment(`data_${safeRef}`, 'data', 120);

  if (params.serviceType === 'data') {
    const normalizedNet = String(params.network || 'MTN').toUpperCase();
    const safeNet = ['MTN', 'GLO', 'AIRTEL', '9MOBILE'].includes(normalizedNet) ? normalizedNet : 'MTN';
    const rawPlanType = String(params.planType || 'SME').toUpperCase();
    const safePlanType = ['GIFTING', 'SME', 'CGIFTING', 'DATATRANSFER'].includes(rawPlanType)
      ? rawPlanType
      : 'SME';
    const safePhone = normalizeNigerianPhone(params.phoneNumber || params.target);

    if (/^0\d{10}$/.test(safePhone)) {
      try {
        await setDoc(doc(db, 'data_orders', safeDocId), {
          docId: safeDocId,
          userId: safeUid,
          network: safeNet,
          planId: String(params.planId || 'data_plan').trim().slice(0, 96) || 'data_plan',
          planSize: String(params.planSize || 'Data').trim().slice(0, 32) || 'Data',
          planType: safePlanType,
          validity: String(params.validity || '30 days').trim().slice(0, 80) || '30 days',
          phoneNumber: safePhone,
          amount: safeAmount,
          status: safeStatus,
          reference: safeRef,
          providerReference: safeProviderRef,
          message: safeMessage,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        dataOrderSaved = true;
      } catch (err) {
        console.warn('[ServerCloudRecords] data_orders save failed:', err instanceof Error ? err.message : err);
      }
    }
  }

  await logServerActivity({
    userId: safeUid,
    serviceType: `VTU_${String(params.serviceType || 'ORDER').toUpperCase()}`.slice(0, 48),
    title: `${params.serviceLabel} · ${params.target}`.slice(0, 180),
    reference: safeRef,
    amount: safeAmount,
    status: safeStatus,
  });

  return { ok: true, docId: safeDocId, dataOrderSaved };
}

/**
 * Idempotently settle a pending VTU / Buy Data order in Cloud Firestore (used by reconcileOrder
 * cron/history checks and optional webhooks across Vercel serverless cold starts).
 * Respects firestore.rules terminal-state locking: only transitions pending -> success | failed.
 */
export async function settleVtuOrderInFirestore(params: {
  reference: string;
  providerReference?: string;
  status: 'pending' | 'success' | 'failed';
  message: string;
}): Promise<{
  found: boolean;
  transitioned: boolean;
  previousStatus?: string;
  userId?: string;
  amount?: number;
  reference: string;
}> {
  const safeRef = sanitizeServerSegment(params.reference, 'vtu', 96);
  const safeDocId = sanitizeServerSegment(`data_${safeRef}`, 'data', 120);
  try {
    const db = getServerFirestore();
    let docRef = doc(db, 'data_orders', safeDocId);
    let snap = await getDoc(docRef);

    // Also allow lookup by providerReference (Bigisub transaction_id / reference) when called from webhook
    if (!snap.exists() && params.reference.trim()) {
      const altQuery = query(
        collection(db, 'data_orders'),
        where('providerReference', '==', params.reference.trim()),
        limit(1)
      );
      const altSnap = await getDocs(altQuery);
      if (!altSnap.empty) {
        snap = altSnap.docs[0];
        docRef = snap.ref;
      }
    }

    if (!snap.exists()) {
      return { found: false, transitioned: false, reference: safeRef };
    }
    const existing = snap.data();
    const resolvedRef = typeof existing.reference === 'string' && existing.reference ? existing.reference : safeRef;
    const previousStatus = String(existing.status || 'pending');
    const userId = typeof existing.userId === 'string' ? existing.userId : undefined;
    const amount = typeof existing.amount === 'number' && Number.isFinite(existing.amount) ? existing.amount : undefined;

    if (previousStatus !== 'pending' || params.status === 'pending') {
      return {
        found: true,
        transitioned: false,
        previousStatus,
        userId,
        amount,
        reference: resolvedRef,
      };
    }

    const safeProviderRef = String(
      params.providerReference || existing.providerReference || resolvedRef
    )
      .trim()
      .slice(0, 96);
    const safeMessage = String(params.message || `Order settled: ${params.status}`)
      .trim()
      .slice(0, 240);

    await updateDoc(docRef, {
      status: params.status,
      providerReference: safeProviderRef,
      message: safeMessage,
      updatedAt: serverTimestamp(),
    });

    return {
      found: true,
      transitioned: true,
      previousStatus,
      userId,
      amount,
      reference: resolvedRef,
    };
  } catch (err) {
    console.warn(
      '[ServerCloudRecords] settleVtuOrderInFirestore skipped:',
      err instanceof Error ? err.message : err
    );
    return { found: false, transitioned: false, reference: safeRef };
  }
}

/**
 * List pending data_orders from Cloud Firestore older than a threshold (used by /api/vtu/reconcile cron).
 */
export async function listPendingVtuOrdersFromFirestore(maxCount = 40): Promise<
  Array<{
    reference: string;
    providerReference: string;
    userId: string;
    phoneNumber: string;
    network: string;
    amount: number;
    createdAtMs: number;
  }>
> {
  try {
    const db = getServerFirestore();
    const q = query(collection(db, 'data_orders'), where('status', '==', 'pending'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      let ms = Date.now();
      if (d.createdAt instanceof Timestamp) {
        ms = d.createdAt.toDate().getTime();
      } else if (
        d.createdAt &&
        typeof d.createdAt === 'object' &&
        'seconds' in d.createdAt &&
        typeof (d.createdAt as { seconds?: unknown }).seconds === 'number'
      ) {
        ms = ((d.createdAt as { seconds: number }).seconds || 0) * 1000;
      }
      return {
        reference: String(d.reference || docSnap.id),
        providerReference: String(d.providerReference || ''),
        userId: String(d.userId || ''),
        phoneNumber: String(d.phoneNumber || ''),
        network: String(d.network || 'MTN'),
        amount: typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0,
        createdAtMs: ms,
      };
    });
  } catch (err) {
    console.warn(
      '[ServerCloudRecords] listPendingVtuOrdersFromFirestore skipped:',
      err instanceof Error ? err.message : err
    );
    return [];
  }
}

function mapServerVerificationDoc(
  docId: string,
  d: Record<string, unknown>
): ServerStoredVerificationDoc {
  let ms = Date.now();
  if (d.createdAt instanceof Timestamp) {
    ms = d.createdAt.toDate().getTime();
  } else if (
    d.createdAt &&
    typeof d.createdAt === 'object' &&
    'seconds' in d.createdAt &&
    typeof (d.createdAt as { seconds?: unknown }).seconds === 'number'
  ) {
    ms = ((d.createdAt as { seconds: number }).seconds || 0) * 1000;
  }
  const cleanStr = (val: unknown): string | null =>
    typeof val === 'string' && val.trim() ? val.trim() : null;
  const resolvedDownloadUrl = String(d.pdfUrl || d.downloadURL || '').trim();
  const resolvedPhotoUrl = String(d.photoDownloadURL || d.photoUrl || '').trim();
  return {
    docId: String(d.docId || docId),
    userId: String(d.userId || ''),
    reference: String(d.reference || docId),
    apiReference: cleanStr(d.apiReference) || String(d.reference || docId),
    type: String(d.type || 'VERIFICATION'),
    nin: cleanStr(d.nin),
    bvn: cleanStr(d.bvn),
    fullName: cleanStr(d.fullName),
    firstName: cleanStr(d.firstName),
    lastName: cleanStr(d.lastName),
    middleName: cleanStr(d.middleName),
    dateOfBirth: cleanStr(d.dateOfBirth),
    gender: cleanStr(d.gender),
    phoneNumber: cleanStr(d.phoneNumber),
    stateOfOrigin: cleanStr(d.stateOfOrigin),
    address: cleanStr(d.address),
    residenceLga: cleanStr(d.residenceLga),
    trackingId: cleanStr(d.trackingId),
    photoDownloadURL: resolvedPhotoUrl,
    photoUrl: resolvedPhotoUrl,
    photoStoragePath: typeof d.photoStoragePath === 'string' ? d.photoStoragePath : '',
    slipType: cleanStr(d.slipType),
    method: cleanStr(d.method),
    label: String(d.label || d.fileName || docId),
    fileName: String(d.fileName || `${docId}.pdf`),
    downloadURL: resolvedDownloadUrl,
    pdfUrl: resolvedDownloadUrl,
    storagePath: String(d.storagePath || ''),
    hasOriginalPdf: Boolean(d.hasOriginalPdf || resolvedDownloadUrl),
    createdAtMs: ms,
  };
}

/**
 * Stateless Firestore query for a user's verification records (used by backend search on cold starts).
 */
export async function listServerUserVerifications(
  rawUserId: string
): Promise<ServerStoredVerificationDoc[]> {
  if (!rawUserId || !rawUserId.trim()) return [];
  try {
    const db = getServerFirestore();
    const safeUid = sanitizeServerSegment(rawUserId, 'user', 120);
    const q = query(collection(db, 'verifications'), where('userId', '==', safeUid), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => mapServerVerificationDoc(docSnap.id, docSnap.data()))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    console.warn('[ServerCloudRecords] listServerUserVerifications failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

/**
 * Stateless Firestore query for Admin verification history across restarts/redeploys.
 */
export async function listAllServerVerificationsForAdmin(
  maxCount = 60
): Promise<ServerStoredVerificationDoc[]> {
  try {
    const db = getServerFirestore();
    const bounded = Math.min(60, Math.max(1, Math.round(maxCount)));
    const q = query(collection(db, 'verifications'), limit(bounded));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => mapServerVerificationDoc(docSnap.id, docSnap.data()))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    console.warn('[ServerCloudRecords] listAllServerVerificationsForAdmin failed:', err instanceof Error ? err.message : err);
    return [];
  }
}

/**
 * Looks up a single verification record from Firestore by docId (`ver_<ref>`) or reference field.
 * Used by authenticated backend PDF streaming endpoints after restarts/cold starts.
 */
export async function getServerVerificationDocByIdOrRef(
  idOrRef: string
): Promise<ServerStoredVerificationDoc | null> {
  const cleaned = String(idOrRef || '').trim();
  if (!cleaned || cleaned.length > 140) return null;
  try {
    const db = getServerFirestore();
    const safeCandidate = sanitizeServerSegment(cleaned, '', 120);
    if (!safeCandidate) return null;

    // 1. Direct docId hit (either already prefixed with `ver_` or bare reference)
    const directIds = safeCandidate.startsWith('ver_')
      ? [safeCandidate]
      : [`ver_${safeCandidate}`, safeCandidate];
    for (const candidateDocId of directIds) {
      const snap = await getDoc(doc(db, 'verifications', candidateDocId));
      if (snap.exists()) {
        return mapServerVerificationDoc(snap.id, snap.data());
      }
    }

    // 2. Fallback query by `reference`
    const q = query(collection(db, 'verifications'), where('reference', '==', safeCandidate), limit(1));
    const qSnap = await getDocs(q);
    if (!qSnap.empty) {
      const d = qSnap.docs[0];
      return mapServerVerificationDoc(d.id, d.data());
    }
    return null;
  } catch (err) {
    console.warn(
      '[ServerCloudRecords] getServerVerificationDocByIdOrRef failed:',
      err instanceof Error ? err.message : err
    );
    return null;
  }
}

export interface ServerReviewAttachment {
  label: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  downloadURL?: string;
  storagePath?: string;
}

/**
 * Server-First persistence for Manual Review Workflow requests (CAC, NIN Modification, BVN Modification, etc.).
 * Writes directly to Firestore `review_requests/{requestId}` with `status: 'Pending Review'` so requests
 * survive server restarts and appear live in both the Admin Review Queue and the User's per-service Result panel.
 */
export async function persistReviewRequestServerFirst(params: {
  requestId: string;
  reference: string;
  userId: string;
  userEmail: string;
  userName: string;
  userPhone?: string;
  paymentStatus?: 'PAID' | 'REFUNDED' | 'PENDING';
  submittedFields?: Record<string, string>;
  category: string;
  serviceId: string;
  serviceTitle: string;
  targetIdentity: string;
  details: string;
  fee: number;
  attachments?: ServerReviewAttachment[];
}): Promise<{ ok: boolean; requestId: string; error?: string }> {
  const safeId = sanitizeServerSegment(params.requestId || `rev_${params.reference}`, 'rev', 120);
  const safeUid = sanitizeServerSegment(params.userId, 'user', 120);
  const safeRef = sanitizeServerSegment(params.reference, 'REF', 96);

  const safeAttachments = Array.isArray(params.attachments)
    ? params.attachments
        .filter((att) => att && typeof att.downloadURL === 'string' && isAllowedFirebaseStorageUrl(att.downloadURL))
        .slice(0, 10)
        .map((att) => ({
          label: String(att.label || 'Document').trim().slice(0, 80),
          fileName: String(att.fileName || 'document').trim().slice(0, 120),
          mimeType: String(att.mimeType || 'application/pdf').trim().slice(0, 64),
          sizeBytes: Number.isFinite(att.sizeBytes) ? Math.max(0, Math.round(att.sizeBytes)) : 0,
          downloadURL: String(att.downloadURL || '').trim().slice(0, 2048),
          storagePath: String(att.storagePath || '').trim().slice(0, 320),
        }))
    : [];

  const safeSubmittedFields: Record<string, string> = {};
  if (params.submittedFields && typeof params.submittedFields === 'object') {
    for (const [k, v] of Object.entries(params.submittedFields)) {
      if (Object.keys(safeSubmittedFields).length >= 45) break;
      const cleanKey = String(k || '').trim().slice(0, 64);
      const cleanVal = String(v ?? '').trim().slice(0, 240);
      if (cleanKey && cleanVal && !cleanVal.startsWith('data:')) {
        safeSubmittedFields[cleanKey] = cleanVal;
      }
    }
  }

  const safePaymentStatus: 'PAID' | 'REFUNDED' | 'PENDING' =
    params.paymentStatus === 'REFUNDED' || params.paymentStatus === 'PENDING'
      ? params.paymentStatus
      : 'PAID';

  try {
    const db = getServerFirestore();
    await setDoc(doc(db, 'review_requests', safeId), {
      requestId: safeId,
      reference: safeRef,
      userId: safeUid,
      userEmail: String(params.userEmail || '').trim().toLowerCase().slice(0, 160),
      userName: String(params.userName || '3X Hub User').trim().slice(0, 120),
      userPhone: String(params.userPhone || '').trim().slice(0, 32),
      paymentStatus: safePaymentStatus,
      submittedFields: safeSubmittedFields,
      category: String(params.category || 'CAC_FILING').trim().slice(0, 48),
      serviceId: String(params.serviceId || 'manual').trim().slice(0, 64),
      serviceTitle: String(params.serviceTitle || 'Manual Service').trim().slice(0, 140),
      targetIdentity: String(params.targetIdentity || '').trim().slice(0, 180),
      details: String(params.details || '').trim().slice(0, 1800),
      fee: Number.isFinite(params.fee) && params.fee >= 0 ? Math.round(params.fee) : 0,
      status: 'Pending Review',
      adminComment: '',
      resultDownloadURL: '',
      resultStoragePath: '',
      resultFileName: '',
      attachments: safeAttachments,
      reviewedBy: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { ok: true, requestId: safeId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[ServerCloudRecords] review_requests write skipped (${safeId}):`, msg);
    return { ok: false, requestId: safeId, error: msg };
  }
}

interface CachedServiceVisibility {
  status: 'active' | 'hidden' | 'suspended';
  suspendMessage: string;
  allowedUserIds: string[];
  fetchedAt: number;
}

const SERVICE_VISIBILITY_CACHE = new Map<string, CachedServiceVisibility>();
const SERVICE_VISIBILITY_TTL_MS = 5_000;

export async function checkServerServiceAccess(
  serviceId: string,
  user: {
    uid?: string | null;
    altIds?: Array<string | null | undefined>;
    email?: string | null;
    isAdmin?: boolean;
  }
): Promise<{
  allowed: boolean;
  status: 'active' | 'hidden' | 'suspended';
  message: string;
}> {
  if (user.isAdmin) {
    return { allowed: true, status: 'active', message: '' };
  }
  const sid = String(serviceId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!sid) {
    return { allowed: true, status: 'active', message: '' };
  }

  let cfg = SERVICE_VISIBILITY_CACHE.get(sid);
  if (!cfg || Date.now() - cfg.fetchedAt > SERVICE_VISIBILITY_TTL_MS) {
    try {
      const db = getServerFirestore();
      const snap = await getDoc(doc(db, 'services', sid));
      if (!snap.exists()) {
        cfg = { status: 'active', suspendMessage: '', allowedUserIds: [], fetchedAt: Date.now() };
      } else {
        const d = snap.data() as Record<string, unknown>;
        const rawStatus = String(d.status || 'active');
        const status: 'active' | 'hidden' | 'suspended' =
          rawStatus === 'hidden' || rawStatus === 'suspended' ? rawStatus : 'active';
        const suspendMessage = String(d.suspendMessage ?? d.suspendReason ?? '').trim();
        const merged = new Set<string>();
        for (const list of [d.allowedUserIds, d.allowedUsers]) {
          if (Array.isArray(list)) {
            for (const entry of list) {
              if (typeof entry === 'string' && entry.trim().length >= 3) {
                merged.add(entry.trim().toLowerCase());
              }
            }
          }
        }
        cfg = {
          status,
          suspendMessage,
          allowedUserIds: Array.from(merged),
          fetchedAt: Date.now(),
        };
      }
      SERVICE_VISIBILITY_CACHE.set(sid, cfg);
    } catch (err) {
      console.warn(`[ServerCloudRecords] Service visibility check skipped (${sid}):`, err);
      return { allowed: true, status: 'active', message: '' };
    }
  }

  if (cfg.status === 'active') {
    return { allowed: true, status: 'active', message: '' };
  }

  const candidateIds = new Set<string>();
  if (user.uid && user.uid.trim()) candidateIds.add(user.uid.trim().toLowerCase());
  if (user.email && user.email.trim()) candidateIds.add(user.email.trim().toLowerCase());
  if (Array.isArray(user.altIds)) {
    for (const v of user.altIds) {
      if (typeof v === 'string' && v.trim()) candidateIds.add(v.trim().toLowerCase());
    }
  }

  const isAllowlisted = cfg.allowedUserIds.some((entry) => candidateIds.has(entry));
  if (isAllowlisted) {
    return { allowed: true, status: cfg.status, message: '' };
  }

  if (cfg.status === 'hidden') {
    return {
      allowed: false,
      status: 'hidden',
      message: 'This service is currently unavailable.',
    };
  }

  return {
    allowed: false,
    status: 'suspended',
    message:
      cfg.suspendMessage ||
      'This service is temporarily suspended by the administrator. Please check back later.',
  };
}
