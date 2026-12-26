import {
  collection,
  deleteDoc,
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
  type Firestore,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
  type FirebaseStorage,
} from 'firebase/storage';
import { db as sharedDb, storage as sharedStorage } from '../firebase';
import { sanitizeStorageSegment } from '../../lib/storageSegment';
import { extractPortraitFromPdfBase64 } from '../utils/pdfPortraitExtractor';
import { fetchRemotePdfBlob, triggerPdfBlobDownload } from '../utils/pdfActions';

export type CloudStorageCategory = 'slip_upload' | 'verification' | 'a4_sheet' | 'receipt';

export type CloudMetadataCollection = 'slipUploads' | 'verifications' | 'a4_batches' | 'receipts';

export type VerificationRecordType =
  | 'BVN_FULL_DETAILS'
  | 'BVN_PREMIUM'
  | 'NIN_BASIC'
  | 'NIN_REGULAR'
  | 'NIN_STANDARD'
  | 'NIN_PREMIUM'
  | 'NIN_VNIN'
  | 'VERIFICATION';

export interface CloudStoredDocumentRecord {
  docId: string;
  collectionName: CloudMetadataCollection;
  userId: string;
  category: CloudStorageCategory;
  downloadURL: string;
  pdfUrl?: string;
  storagePath: string;
  hasOriginalPdf?: boolean;
  apiReference?: string;
  fileName: string;
  contentType: string;
  fileSize: number;
  reference: string;
  label: string;
  createdAt: string;
  createdAtMs: number;
  type?: VerificationRecordType;
  bvn?: string;
  nin?: string;
  fullName?: string;
  firstName?: string;
  lastName?: string;
  middleName?: string;
  dateOfBirth?: string;
  gender?: string;
  phoneNumber?: string;
  stateOfOrigin?: string;
  address?: string;
  residenceLga?: string;
  trackingId?: string;
  photoDownloadURL?: string;
  photoUrl?: string;
  photoStoragePath?: string;
  slipType?: string;
  method?: string;
}

export interface CloudUploadResult {
  ok: boolean;
  record: CloudStoredDocumentRecord | null;
  error?: string;
}

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per file (bypasses Vercel serverless limits completely)
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export function getCloudStorage(): FirebaseStorage {
  return sharedStorage;
}

function getMetadataFirestore(): Firestore {
  return sharedDb;
}

export { sanitizeStorageSegment };

function sanitizeFileName(raw: string, fallbackExt: string): string {
  const trimmed = String(raw || '').trim();
  const base = trimmed.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 120);
  if (base.length >= 3) return base;
  return `document_${Date.now()}.${fallbackExt}`;
}

function inferExtension(contentType: string, fileName?: string): string {
  const lower = (fileName || '').toLowerCase();
  if (contentType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (contentType === 'image/png' || lower.endsWith('.png')) return 'png';
  if (contentType === 'image/webp' || lower.endsWith('.webp')) return 'webp';
  return 'jpg';
}

function normalizeMimeType(rawType: string, fileName?: string): string {
  const lower = String(rawType || '').toLowerCase().trim();
  if (lower === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_MIME_TYPES.has(lower)) return lower;
  const nameLower = String(fileName || '').toLowerCase();
  if (nameLower.endsWith('.pdf')) return 'application/pdf';
  if (nameLower.endsWith('.png')) return 'image/png';
  if (nameLower.endsWith('.webp')) return 'image/webp';
  if (nameLower.endsWith('.jpg') || nameLower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/pdf';
}

export function base64ToPdfBlob(pdfBase64: string): Blob | null {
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
    if (!cleaned || cleaned.length < 32) return null;
    const mod = cleaned.length % 4;
    if (mod === 2) cleaned += '==';
    else if (mod === 3) cleaned += '=';
    const binary = window.atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: 'application/pdf' });
  } catch {
    return null;
  }
}

function base64ToImageBlob(
  raw?: string | null
): { blob: Blob; contentType: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' } | null {
  try {
    let cleaned = String(raw || '').trim();
    if (!cleaned || /^https?:\/\//i.test(cleaned)) return null;
    let hintedMime = '';
    const match = cleaned.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,/i);
    if (match) {
      hintedMime = match[1].toLowerCase();
      cleaned = cleaned.slice(match[0].length).trim();
    } else if (/^data:/i.test(cleaned)) {
      return null;
    }
    cleaned = cleaned.replace(/\\\//g, '/').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (cleaned.length < 32) return null;
    const mod = cleaned.length % 4;
    if (mod === 2) cleaned += '==';
    else if (mod === 3) cleaned += '=';
    const binary = window.atob(cleaned);
    if (binary.length < 100 || binary.length > 8 * 1024 * 1024) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { blob: new Blob([bytes], { type: 'image/jpeg' }), contentType: 'image/jpeg', ext: 'jpg' };
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return { blob: new Blob([bytes], { type: 'image/png' }), contentType: 'image/png', ext: 'png' };
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return { blob: new Blob([bytes], { type: 'image/webp' }), contentType: 'image/webp', ext: 'webp' };
    }
    if (hintedMime === 'image/png') {
      return { blob: new Blob([bytes], { type: 'image/png' }), contentType: 'image/png', ext: 'png' };
    }
    if (hintedMime === 'image/webp') {
      return { blob: new Blob([bytes], { type: 'image/webp' }), contentType: 'image/webp', ext: 'webp' };
    }
    return null;
  } catch {
    return null;
  }
}

async function uploadVerificationPortraitClient(params: {
  safeUid: string;
  safeRef: string;
  photoInput?: string | null;
}): Promise<{ photoDownloadURL: string; photoStoragePath: string }> {
  const raw = String(params.photoInput || '').trim();
  if (!raw) return { photoDownloadURL: '', photoStoragePath: '' };
  if (/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(raw)) {
    return { photoDownloadURL: raw, photoStoragePath: '' };
  }
  const decoded = base64ToImageBlob(raw);
  if (!decoded) return { photoDownloadURL: '', photoStoragePath: '' };

  const storage = getCloudStorage();
  const primaryPath = `verifications/${params.safeUid}/${params.safeRef}_photo.${decoded.ext}`;
  const fallbackPath = `uploads/${params.safeUid}/slips/verif_photo_${params.safeRef}.${decoded.ext}`;

  const tryUpload = async (targetPath: string): Promise<string> => {
    const sRef = ref(storage, targetPath);
    await new Promise<void>((resolve, reject) => {
      const task = uploadBytesResumable(sRef, decoded.blob, {
        contentType: decoded.contentType,
        customMetadata: {
          userId: params.safeUid,
          category: 'verification_photo',
          reference: params.safeRef,
        },
      });
      task.on('state_changed', undefined, (err) => reject(err), () => resolve());
    });
    return getDownloadURL(sRef);
  };

  try {
    const url = await tryUpload(primaryPath);
    return { photoDownloadURL: url, photoStoragePath: primaryPath };
  } catch {
    try {
      const url = await tryUpload(fallbackPath);
      return { photoDownloadURL: url, photoStoragePath: fallbackPath };
    } catch {
      return { photoDownloadURL: '', photoStoragePath: '' };
    }
  }
}

/**
 * Permanently uploads an extracted verified person's portrait photo to Firebase Storage
 * (using the authenticated browser session) and backfills `photoDownloadURL` + any missing
 * biodata fields on `verifications/{docId}` in Firestore.
 */
export async function backfillVerificationPortraitClient(params: {
  docId?: string | null;
  userId: string;
  reference: string;
  photoDataUrl?: string | null;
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
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const safeRef = sanitizeStorageSegment(params.reference, 'verif', 96);
  const safeDocId = params.docId
    ? sanitizeStorageSegment(params.docId, `ver_${safeRef}`, 120)
    : sanitizeStorageSegment(`ver_${safeRef}`, 'ver', 120);

  const portraitRes = await uploadVerificationPortraitClient({
    safeUid,
    safeRef,
    photoInput: params.photoDataUrl,
  });

  const patch: Record<string, string> = {};
  if (portraitRes.photoDownloadURL) {
    patch.photoDownloadURL = portraitRes.photoDownloadURL;
    patch.photoUrl = portraitRes.photoDownloadURL;
  }
  if (portraitRes.photoStoragePath) patch.photoStoragePath = portraitRes.photoStoragePath;

  const cleanNin = String(params.nin || '').replace(/\D/g, '');
  const cleanBvn = String(params.bvn || '').replace(/\D/g, '');

  const assignIfStr = (key: string, val: string | null | undefined, maxLen: number) => {
    const cleaned = String(val || '').trim().slice(0, maxLen);
    if (cleaned) patch[key] = cleaned;
  };
  assignIfStr('fullName', params.fullName, 140);
  assignIfStr('firstName', params.firstName, 80);
  assignIfStr('lastName', params.lastName, 80);
  assignIfStr('middleName', params.middleName, 80);
  assignIfStr('dateOfBirth', params.dateOfBirth, 40);
  assignIfStr('gender', params.gender, 24);
  assignIfStr('phoneNumber', params.phoneNumber, 32);
  assignIfStr('stateOfOrigin', params.stateOfOrigin, 80);
  assignIfStr('address', params.address, 240);
  assignIfStr('residenceLga', params.residenceLga, 80);
  assignIfStr('trackingId', params.trackingId, 96);
  if (cleanNin.length === 11) patch.nin = cleanNin;
  if (cleanBvn.length === 11) patch.bvn = cleanBvn;

  if (Object.keys(patch).length === 0) {
    return { ok: false, photoDownloadURL: '', photoStoragePath: '' };
  }

  try {
    const db = getMetadataFirestore();
    const docRef = doc(db, 'verifications', safeDocId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      return {
        ok: Boolean(portraitRes.photoDownloadURL),
        photoDownloadURL: portraitRes.photoDownloadURL,
        photoStoragePath: portraitRes.photoStoragePath,
      };
    }
    const existing = snap.data() as Record<string, unknown>;
    const existingPhoto = typeof existing.photoDownloadURL === 'string' ? existing.photoDownloadURL.trim() : '';
    const existingPhotoUrl = typeof existing.photoUrl === 'string' ? existing.photoUrl.trim() : '';
    if (existingPhoto && existingPhotoUrl) {
      return {
        ok: true,
        photoDownloadURL: existingPhoto,
        photoStoragePath: typeof existing.photoStoragePath === 'string' ? existing.photoStoragePath : '',
      };
    }

    // Only fill fields that are currently empty so we never overwrite verified data
    const filteredPatch: Record<string, string> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'photoDownloadURL' || k === 'photoUrl' || k === 'photoStoragePath') {
        filteredPatch[k] = v;
      } else {
        const cur = typeof existing[k] === 'string' ? (existing[k] as string).trim() : '';
        if (!cur) filteredPatch[k] = v;
      }
    }

    if (Object.keys(filteredPatch).length > 0) {
      await updateDoc(docRef, filteredPatch);
    }
    return {
      ok: true,
      photoDownloadURL: portraitRes.photoDownloadURL,
      photoStoragePath: portraitRes.photoStoragePath,
    };
  } catch (err) {
    console.warn(
      `[CloudStorage] Verification portrait backfill skipped (${safeDocId}):`,
      err instanceof Error ? err.message : err
    );
    return {
      ok: Boolean(portraitRes.photoDownloadURL),
      photoDownloadURL: portraitRes.photoDownloadURL,
      photoStoragePath: portraitRes.photoStoragePath,
    };
  }
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCreatedAt(value: unknown): { label: string; ms: number } {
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

function collectionForCategory(category: CloudStorageCategory): CloudMetadataCollection {
  if (category === 'verification') return 'verifications';
  if (category === 'a4_sheet') return 'a4_batches';
  if (category === 'receipt') return 'receipts';
  return 'slipUploads';
}

async function uploadBlobAndSaveMetadata(params: {
  userId: string;
  category: CloudStorageCategory;
  storagePath: string;
  docId: string;
  blob: Blob;
  fileName: string;
  contentType: string;
  reference: string;
  label: string;
  onProgress?: (percent: number) => void;
}): Promise<CloudUploadResult> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const safeDocId = sanitizeStorageSegment(params.docId, 'doc', 120);
  const safeContentType = normalizeMimeType(params.contentType, params.fileName);
  const ext = inferExtension(safeContentType, params.fileName);
  const safeFileName = sanitizeFileName(params.fileName, ext);
  const safeRef = sanitizeStorageSegment(params.reference || safeDocId, 'REF', 96);
  const safeLabel = String(params.label || safeFileName).trim().slice(0, 160) || safeFileName;

  if (!ALLOWED_MIME_TYPES.has(safeContentType)) {
    return {
      ok: false,
      record: null,
      error: 'Unsupported file type. Only PDF, PNG, JPG, and WEBP files are allowed.',
    };
  }
  if (params.blob.size <= 0 || params.blob.size > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      record: null,
      error: 'File size must be between 1 byte and 25 MB.',
    };
  }

  try {
    const storage = getCloudStorage();
    const storageRef = ref(storage, params.storagePath);

    await new Promise<void>((resolve, reject) => {
      const task = uploadBytesResumable(storageRef, params.blob, {
        contentType: safeContentType,
        ...(safeContentType === 'application/pdf'
          ? { contentDisposition: `attachment; filename="${safeFileName}"` }
          : {}),
        customMetadata: {
          userId: safeUid,
          category: params.category,
          reference: safeRef,
        },
      });
      task.on(
        'state_changed',
        (snap) => {
          if (params.onProgress && snap.totalBytes > 0) {
            const pct = Math.min(100, Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
            params.onProgress(pct);
          }
        },
        (err) => reject(err),
        () => resolve()
      );
    });

    const downloadURL = await getDownloadURL(storageRef);
    const collectionName = collectionForCategory(params.category);
    const db = getMetadataFirestore();

    // Save ONLY lightweight metadata in Firestore — NEVER store pdf_base64 or binary dataUrl!
    await setDoc(doc(db, collectionName, safeDocId), {
      docId: safeDocId,
      userId: safeUid,
      category: params.category,
      downloadURL,
      storagePath: params.storagePath,
      fileName: safeFileName,
      contentType: safeContentType,
      fileSize: Math.round(params.blob.size),
      reference: safeRef,
      label: safeLabel,
      createdAt: serverTimestamp(),
    });

    const now = formatCreatedAt(null);
    return {
      ok: true,
      record: {
        docId: safeDocId,
        collectionName,
        userId: safeUid,
        category: params.category,
        downloadURL,
        storagePath: params.storagePath,
        fileName: safeFileName,
        contentType: safeContentType,
        fileSize: Math.round(params.blob.size),
        reference: safeRef,
        label: safeLabel,
        createdAt: now.label,
        createdAtMs: now.ms,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`Firebase Storage upload skipped/failed (${params.storagePath}):`, msg);
    return {
      ok: false,
      record: null,
      error: msg,
    };
  }
}

/**
 * 1. User-uploaded NIN slips (PDF/PNG/JPG/WEBP) -> `uploads/{uid}/slips/{fileId}`
 * Direct browser-to-Firebase Storage upload (zero Vercel serverless payload usage).
 */
export async function uploadUserSlipToFirebaseStorage(params: {
  userId: string;
  file: File | Blob;
  fileName: string;
  fileId?: string;
  label?: string;
  onProgress?: (percent: number) => void;
}): Promise<CloudUploadResult> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const contentType = normalizeMimeType(params.file.type, params.fileName);
  const ext = inferExtension(contentType, params.fileName);
  const fileId = sanitizeStorageSegment(
    params.fileId || `slip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    'slip',
    96
  );
  const storagePath = `uploads/${safeUid}/slips/${fileId}.${ext}`;

  return uploadBlobAndSaveMetadata({
    userId: safeUid,
    category: 'slip_upload',
    storagePath,
    docId: fileId,
    blob: params.file,
    fileName: params.fileName,
    contentType,
    reference: fileId,
    label: params.label || params.fileName,
    onProgress: params.onProgress,
  });
}

/**
 * 1b. AI Passport Photo Studio finished PNG -> Firebase Storage (`users/{uid}/passports/{id}.png`
 * with automatic fallback to `uploads/{uid}/slips/passport_{id}.png` if storage rules haven't
 * been redeployed yet) + logs entry to Firestore `activity_logs` & `slipUploads`.
 */
export async function uploadPassportPhotoToFirebaseStorage(params: {
  userId: string;
  blob: Blob;
  label?: string;
  aspectLabel?: string;
  bgHex?: string;
  onProgress?: (percent: number) => void;
}): Promise<CloudUploadResult> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const passportId = sanitizeStorageSegment(
    `passport_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'passport',
    88
  );
  const fileName = `${passportId}.png`;
  const cleanLabel =
    String(
      params.label ||
        `AI Passport Photo (${params.aspectLabel || '35×45mm'} · ${params.bgHex || '#FFFFFF'})`
    )
      .trim()
      .slice(0, 160);

  // Attempt primary path `users/{uid}/passports/{id}.png` first, falling back to authorized `uploads/{uid}/slips/{id}.png`
  const storage = getCloudStorage();
  const primaryPath = `users/${safeUid}/passports/${fileName}`;
  const fallbackPath = `uploads/${safeUid}/slips/${fileName}`;

  const tryUploadPath = async (targetPath: string): Promise<string> => {
    const storageRef = ref(storage, targetPath);
    await new Promise<void>((resolve, reject) => {
      const task = uploadBytesResumable(storageRef, params.blob, {
        contentType: 'image/png',
        contentDisposition: `attachment; filename="${fileName}"`,
        customMetadata: {
          userId: safeUid,
          category: 'passport_studio',
          reference: passportId,
        },
      });
      task.on(
        'state_changed',
        (snap) => {
          if (params.onProgress && snap.totalBytes > 0) {
            const pct = Math.min(100, Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
            params.onProgress(pct);
          }
        },
        (err) => reject(err),
        () => resolve()
      );
    });
    return getDownloadURL(storageRef);
  };

  let finalStoragePath = primaryPath;
  let downloadURL = '';
  try {
    downloadURL = await tryUploadPath(primaryPath);
  } catch {
    try {
      finalStoragePath = fallbackPath;
      downloadURL = await tryUploadPath(fallbackPath);
    } catch (fallbackErr) {
      const msg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      return { ok: false, record: null, error: msg };
    }
  }

  const db = getMetadataFirestore();
  // Always log in Firestore `activity_logs` so it shows up in History
  try {
    const logDocId = sanitizeStorageSegment(`act_${passportId}`, 'act', 120);
    await setDoc(doc(db, 'activity_logs', logDocId), {
      docId: logDocId,
      userId: safeUid,
      serviceType: 'passport_studio',
      title: cleanLabel,
      reference: passportId,
      amount: 0,
      status: 'success',
      createdAt: serverTimestamp(),
    });
  } catch (logErr) {
    console.warn('Could not log passport studio activity:', logErr);
  }

  // Also save lightweight metadata into `slipUploads` when stored under `uploads/{uid}/slips/...` so Cloud Files Manager lists it immediately
  if (finalStoragePath.startsWith('uploads/')) {
    try {
      await setDoc(doc(db, 'slipUploads', passportId), {
        docId: passportId,
        userId: safeUid,
        category: 'slip_upload',
        downloadURL,
        storagePath: finalStoragePath,
        fileName,
        contentType: 'image/png',
        fileSize: Math.round(params.blob.size),
        reference: passportId,
        label: cleanLabel,
        createdAt: serverTimestamp(),
      });
    } catch (metaErr) {
      console.warn('Could not save passport cloud metadata:', metaErr);
    }
  }

  const now = formatCreatedAt(null);
  return {
    ok: true,
    record: {
      docId: passportId,
      collectionName: 'slipUploads',
      userId: safeUid,
      category: 'slip_upload',
      downloadURL,
      storagePath: finalStoragePath,
      fileName,
      contentType: 'image/png',
      fileSize: Math.round(params.blob.size),
      reference: passportId,
      label: cleanLabel,
      createdAt: now.label,
      createdAtMs: now.ms,
    },
  };
}

/**
 * 2. Verified 3X Hub slips (converted from pdf_base64 to PDF Blob) -> `verifications/{uid}/{reference}.pdf`
 * GUARANTEED RECORD SAVING: Writes the lightweight Firestore `verifications` record FIRST (never blocking on Storage),
 * then uploads the authentic PDF to Firebase Storage and updates `downloadURL` in a try/catch block.
 * NEVER stores pdf_base64 or binary blobs in Firestore.
 */
export async function uploadVerifiedSlipPdfToFirebaseStorage(params: {
  userId: string;
  reference: string;
  apiReference?: string | null;
  pdfBase64: string;
  photoBase64?: string | null;
  fileName?: string;
  label?: string;
  type?: VerificationRecordType;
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
  onProgress?: (percent: number) => void;
}): Promise<CloudUploadResult> {
  // Always decode & upload the EXACT original upstream PDF bytes untouched (no rasterization or rewriting).
  const pdfBlob = base64ToPdfBlob(params.pdfBase64);
  if (!pdfBlob) {
    return { ok: false, record: null, error: 'Invalid 3X Hub PDF payload.' };
  }
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const safeRef = sanitizeStorageSegment(params.reference, 'verif', 96);
  const safeApiRef = String(params.apiReference || safeRef).trim().slice(0, 120);
  const safeDocId = sanitizeStorageSegment(`ver_${safeRef}`, 'ver', 120);
  const primaryStoragePath = `verifications/${safeUid}/${safeRef}.pdf`;
  const fallbackStoragePath = `slips/${safeUid}/${safeRef}.pdf`;
  const safeFileName = sanitizeFileName(params.fileName || `3XHUB_Slip_${safeRef}.pdf`, 'pdf');
  const safeLabel =
    String(params.label || `Verified Slip (${safeRef})`).trim().slice(0, 160) ||
    `Verified Slip (${safeRef})`;

  const allowedTypes: VerificationRecordType[] = [
    'BVN_FULL_DETAILS',
    'BVN_PREMIUM',
    'NIN_BASIC',
    'NIN_REGULAR',
    'NIN_STANDARD',
    'NIN_PREMIUM',
    'NIN_VNIN',
    'VERIFICATION',
  ];
  const safeType: VerificationRecordType =
    params.type && allowedTypes.includes(params.type) ? params.type : 'VERIFICATION';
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
  const blobSize = Math.max(0, Math.round(pdfBlob.size));

  const uploadExactPdf = async (preferredPath: string): Promise<{ url: string; path: string }> => {
    const storage = getCloudStorage();
    const tryPath = async (targetPath: string) => {
      const storageRef = ref(storage, targetPath);
      await new Promise<void>((resolve, reject) => {
        const task = uploadBytesResumable(storageRef, pdfBlob, {
          contentType: 'application/pdf',
          contentDisposition: `inline; filename="${safeFileName}"`,
          customMetadata: {
            userId: safeUid,
            category: 'verification',
            type: safeType,
            reference: safeRef,
          },
        });
        task.on(
          'state_changed',
          (snap) => {
            if (params.onProgress && snap.totalBytes > 0) {
              const pct = Math.min(100, Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
              params.onProgress(pct);
            }
          },
          (err) => reject(err),
          () => resolve()
        );
      });
      const url = await getDownloadURL(storageRef);
      return { url, path: targetPath };
    };
    try {
      return await tryPath(preferredPath);
    } catch {
      if (preferredPath === fallbackStoragePath) throw new Error('PDF upload failed.');
      return tryPath(fallbackStoragePath);
    }
  };

  const db = getMetadataFirestore();
  const docRef = doc(db, 'verifications', safeDocId);

  // Extract portrait photo & missing DOB/gender directly from the PDF if not already provided
  let resolvedPhotoInput = String(params.photoBase64 || '').trim();
  let resolvedDob = safeDob;
  let resolvedGender = safeGender;
  let resolvedPhone = safePhone;
  let resolvedNin = safeNin;

  if (!resolvedPhotoInput || !resolvedDob) {
    try {
      const extracted = await extractPortraitFromPdfBase64(params.pdfBase64);
      if (!resolvedPhotoInput && extracted.photoDataUrl) {
        resolvedPhotoInput = extracted.photoDataUrl;
      }
      if (!resolvedDob && extracted.dateOfBirth) {
        resolvedDob = extracted.dateOfBirth.slice(0, 40);
      }
      if (!resolvedGender && extracted.gender) {
        resolvedGender = extracted.gender.slice(0, 24);
      }
      if (!resolvedPhone && extracted.phoneNumber) {
        resolvedPhone = extracted.phoneNumber.slice(0, 32);
      }
      if (!resolvedNin && extracted.nin && extracted.nin.length === 11) {
        resolvedNin = extracted.nin;
      }
    } catch {
      // Non-fatal PDF extraction skip
    }
  }

  // If the server already created the Firestore record, backfill any missing PDF downloadURL/pdfUrl and/or portrait photo
  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const existingMapped = mapMetadataDoc('verifications', existingSnap.id, existingSnap.data());
      let updatedDownloadURL = existingMapped.downloadURL || existingMapped.pdfUrl || '';
      let updatedStoragePath = existingMapped.storagePath || primaryStoragePath;
      let updatedPhotoURL = existingMapped.photoDownloadURL || existingMapped.photoUrl || '';
      let updatedPhotoPath = existingMapped.photoStoragePath || '';

      // 1. If PDF downloadURL is still empty on the server-created doc, upload exact PDF now
      if (!updatedDownloadURL || !existingMapped.pdfUrl) {
        try {
          const uploaded = await uploadExactPdf(existingMapped.storagePath || primaryStoragePath);
          updatedDownloadURL = uploaded.url;
          updatedStoragePath = uploaded.path;
          await updateDoc(docRef, {
            downloadURL: updatedDownloadURL,
            pdfUrl: updatedDownloadURL,
            hasOriginalPdf: true,
            storagePath: updatedStoragePath,
            fileSize: blobSize,
            apiReference: safeApiRef,
          });
        } catch (pdfUploadErr) {
          console.warn(
            `[CloudStorage] Existing verification PDF backfill skipped (${safeDocId}):`,
            pdfUploadErr instanceof Error ? pdfUploadErr.message : pdfUploadErr
          );
        }
      }

      // 2. If portrait photo is missing on the server-created doc, upload portrait now & backfill allowed fields
      if (!updatedPhotoURL && resolvedPhotoInput) {
        const bf = await backfillVerificationPortraitClient({
          docId: safeDocId,
          userId: safeUid,
          reference: safeRef,
          photoDataUrl: resolvedPhotoInput,
          fullName: safeFullName || undefined,
          firstName: safeFirstName || undefined,
          lastName: safeLastName || undefined,
          middleName: safeMiddleName || undefined,
          dateOfBirth: resolvedDob || undefined,
          gender: resolvedGender || undefined,
          phoneNumber: resolvedPhone || undefined,
          stateOfOrigin: safeState || undefined,
          address: safeAddress || undefined,
          residenceLga: safeResidenceLga || undefined,
          trackingId: safeTrackingId || undefined,
          nin: resolvedNin || undefined,
          bvn: safeBvn || undefined,
        });
        if (bf.photoDownloadURL) {
          updatedPhotoURL = bf.photoDownloadURL;
          updatedPhotoPath = bf.photoStoragePath;
        }
      }

      return {
        ok: true,
        record: {
          ...existingMapped,
          downloadURL: updatedDownloadURL || existingMapped.downloadURL,
          pdfUrl: updatedDownloadURL || existingMapped.pdfUrl || existingMapped.downloadURL,
          storagePath: updatedStoragePath,
          hasOriginalPdf: Boolean(updatedDownloadURL || existingMapped.hasOriginalPdf),
          apiReference: existingMapped.apiReference || safeApiRef,
          photoDownloadURL: updatedPhotoURL || existingMapped.photoDownloadURL,
          photoUrl: updatedPhotoURL || existingMapped.photoUrl || existingMapped.photoDownloadURL,
          photoStoragePath: updatedPhotoPath || existingMapped.photoStoragePath,
          dateOfBirth: existingMapped.dateOfBirth || resolvedDob || undefined,
          gender: existingMapped.gender || resolvedGender || undefined,
          phoneNumber: existingMapped.phoneNumber || resolvedPhone || undefined,
          nin: existingMapped.nin || resolvedNin || undefined,
        },
      };
    }
  } catch {
    // Proceed with create/upload if read check fails
  }

  let firestoreSaved = false;

  // Step 1: Upload verified portrait photo (if available) and persist metadata first
  const portraitRes = await uploadVerificationPortraitClient({
    safeUid,
    safeRef,
    photoInput: resolvedPhotoInput,
  });

  try {
    await setDoc(docRef, {
      docId: safeDocId,
      userId: safeUid,
      category: 'verification',
      type: safeType,
      bvn: safeBvn,
      nin: resolvedNin,
      fullName: safeFullName,
      firstName: safeFirstName,
      lastName: safeLastName,
      middleName: safeMiddleName,
      dateOfBirth: resolvedDob,
      gender: resolvedGender,
      phoneNumber: resolvedPhone,
      stateOfOrigin: safeState,
      address: safeAddress,
      residenceLga: safeResidenceLga,
      trackingId: safeTrackingId,
      photoDownloadURL: portraitRes.photoDownloadURL,
      photoUrl: portraitRes.photoDownloadURL,
      photoStoragePath: portraitRes.photoStoragePath,
      slipType: safeSlipType,
      method: safeMethod,
      downloadURL: '',
      pdfUrl: '',
      storagePath: primaryStoragePath,
      hasOriginalPdf: false,
      apiReference: safeApiRef,
      fileName: safeFileName,
      contentType: 'application/pdf',
      fileSize: blobSize,
      reference: safeRef,
      label: safeLabel,
      createdAt: serverTimestamp(),
    });
    firestoreSaved = true;
  } catch (fsErr) {
    const msg = fsErr instanceof Error ? fsErr.message : String(fsErr);
    console.warn(`Firestore verification metadata write failed (${safeDocId}):`, msg);
  }

  // Step 2: Upload the exact original PDF directly from browser to Firebase Storage
  let downloadURL = '';
  let effectiveStoragePath = primaryStoragePath;
  let storageError: string | undefined;
  try {
    const uploaded = await uploadExactPdf(primaryStoragePath);
    downloadURL = uploaded.url;
    effectiveStoragePath = uploaded.path;

    // Step 3: Attach permanent downloadURL/pdfUrl to the Firestore verification record
    if (firestoreSaved) {
      await updateDoc(docRef, {
        downloadURL,
        pdfUrl: downloadURL,
        hasOriginalPdf: true,
        storagePath: effectiveStoragePath,
        fileSize: blobSize,
        apiReference: safeApiRef,
      });
    } else {
      await setDoc(docRef, {
        docId: safeDocId,
        userId: safeUid,
        category: 'verification',
        type: safeType,
        bvn: safeBvn,
        nin: resolvedNin,
        fullName: safeFullName,
        firstName: safeFirstName,
        lastName: safeLastName,
        middleName: safeMiddleName,
        dateOfBirth: resolvedDob,
        gender: resolvedGender,
        phoneNumber: resolvedPhone,
        stateOfOrigin: safeState,
        address: safeAddress,
        residenceLga: safeResidenceLga,
        trackingId: safeTrackingId,
        photoDownloadURL: portraitRes.photoDownloadURL,
        photoUrl: portraitRes.photoDownloadURL,
        photoStoragePath: portraitRes.photoStoragePath,
        slipType: safeSlipType,
        method: safeMethod,
        downloadURL,
        pdfUrl: downloadURL,
        storagePath: effectiveStoragePath,
        hasOriginalPdf: true,
        apiReference: safeApiRef,
        fileName: safeFileName,
        contentType: 'application/pdf',
        fileSize: blobSize,
        reference: safeRef,
        label: safeLabel,
        createdAt: serverTimestamp(),
      });
      firestoreSaved = true;
    }
  } catch (err) {
    storageError = err instanceof Error ? err.message : String(err);
    console.warn(`Firebase Storage verification PDF upload failed (${primaryStoragePath}):`, storageError);
  }

  const now = formatCreatedAt(null);
  if (!firestoreSaved && !downloadURL) {
    return {
      ok: false,
      record: null,
      error: storageError || 'Unable to save verification record to Firebase.',
    };
  }

  return {
    ok: true,
    record: {
      docId: safeDocId,
      collectionName: 'verifications',
      userId: safeUid,
      category: 'verification',
      type: safeType,
      bvn: safeBvn || undefined,
      nin: resolvedNin || undefined,
      fullName: safeFullName || undefined,
      firstName: safeFirstName || undefined,
      lastName: safeLastName || undefined,
      middleName: safeMiddleName || undefined,
      dateOfBirth: resolvedDob || undefined,
      gender: resolvedGender || undefined,
      phoneNumber: resolvedPhone || undefined,
      stateOfOrigin: safeState || undefined,
      address: safeAddress || undefined,
      residenceLga: safeResidenceLga || undefined,
      trackingId: safeTrackingId || undefined,
      photoDownloadURL: portraitRes.photoDownloadURL || undefined,
      photoUrl: portraitRes.photoDownloadURL || undefined,
      photoStoragePath: portraitRes.photoStoragePath || undefined,
      slipType: safeSlipType || undefined,
      method: safeMethod || undefined,
      downloadURL,
      pdfUrl: downloadURL,
      storagePath: effectiveStoragePath,
      hasOriginalPdf: Boolean(downloadURL),
      apiReference: safeApiRef,
      fileName: safeFileName,
      contentType: 'application/pdf',
      fileSize: blobSize,
      reference: safeRef,
      label: safeLabel,
      createdAt: now.label,
      createdAtMs: now.ms,
    },
    error: storageError,
  };
}

/**
 * 3. Generated A4 5-Card Plastic ID PDFs -> `a4_sheets/{uid}/{batchId}.pdf`
 * Saves ONLY lightweight metadata in Firestore `a4_batches` collection.
 */
export async function uploadA4SheetPdfToFirebaseStorage(params: {
  userId: string;
  pdfBlob: Blob;
  batchId?: string;
  fileName: string;
  cardCount?: number;
  pageCount?: number;
  onProgress?: (percent: number) => void;
}): Promise<CloudUploadResult> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const batchId = sanitizeStorageSegment(
    params.batchId || `a4_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    'a4',
    96
  );
  const storagePath = `a4_sheets/${safeUid}/${batchId}.pdf`;
  const summaryParts: string[] = [];
  if (params.cardCount) summaryParts.push(`${params.cardCount} Card${params.cardCount > 1 ? 's' : ''}`);
  if (params.pageCount) summaryParts.push(`${params.pageCount} A4 Page${params.pageCount > 1 ? 's' : ''}`);
  const label = summaryParts.length > 0 ? `A4 Plastic ID Sheet (${summaryParts.join(' · ')})` : params.fileName;

  return uploadBlobAndSaveMetadata({
    userId: safeUid,
    category: 'a4_sheet',
    storagePath,
    docId: batchId,
    blob: params.pdfBlob,
    fileName: params.fileName,
    contentType: 'application/pdf',
    reference: batchId,
    label,
    onProgress: params.onProgress,
  });
}

/**
 * 4. Payment receipts / proofs -> `receipts/{uid}/{txId}`
 * Saves ONLY lightweight metadata in Firestore `receipts` collection.
 */
export async function uploadPaymentReceiptToFirebaseStorage(params: {
  userId: string;
  txId: string;
  blob: Blob;
  fileName?: string;
  label?: string;
  onProgress?: (percent: number) => void;
}): Promise<CloudUploadResult> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const safeTxId = sanitizeStorageSegment(params.txId, 'rcpt', 96);
  const contentType = normalizeMimeType(params.blob.type || 'image/png', params.fileName);
  const ext = inferExtension(contentType, params.fileName);
  const storagePath = `receipts/${safeUid}/${safeTxId}.${ext}`;
  const fileName = params.fileName || `3XHub-Receipt-${safeTxId}.${ext}`;

  return uploadBlobAndSaveMetadata({
    userId: safeUid,
    category: 'receipt',
    storagePath,
    docId: `rcpt_${safeTxId}`,
    blob: params.blob,
    fileName,
    contentType,
    reference: safeTxId,
    label: params.label || `Payment Receipt (${safeTxId})`,
    onProgress: params.onProgress,
  });
}

function mapMetadataDoc(
  collectionName: CloudMetadataCollection,
  id: string,
  data: Record<string, unknown>
): CloudStoredDocumentRecord {
  const ts = formatCreatedAt(data.createdAt);
  const category = (
    data.category === 'slip_upload' ||
    data.category === 'verification' ||
    data.category === 'a4_sheet' ||
    data.category === 'receipt'
      ? data.category
      : collectionName === 'verifications'
        ? 'verification'
        : collectionName === 'a4_batches'
          ? 'a4_sheet'
          : collectionName === 'receipts'
            ? 'receipt'
            : 'slip_upload'
  ) as CloudStorageCategory;

  const resolvedDownloadUrl = String(data.pdfUrl || data.downloadURL || '').trim();
  const resolvedPhotoUrl = (() => {
    const raw =
      data.photoDownloadURL ||
      data.photoUrl ||
      data.photo ||
      data.image ||
      data.passport ||
      data.base64Image;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  })();

  return {
    docId: String(data.docId || id),
    collectionName,
    userId: String(data.userId || ''),
    category,
    downloadURL: resolvedDownloadUrl,
    pdfUrl: resolvedDownloadUrl || undefined,
    storagePath: String(data.storagePath || ''),
    hasOriginalPdf: Boolean(data.hasOriginalPdf || resolvedDownloadUrl),
    apiReference: typeof data.apiReference === 'string' && data.apiReference.trim() ? data.apiReference.trim() : String(data.reference || id),
    fileName: String(data.fileName || id),
    contentType: String(data.contentType || 'application/pdf'),
    fileSize: typeof data.fileSize === 'number' && Number.isFinite(data.fileSize) ? data.fileSize : 0,
    reference: String(data.reference || id),
    label: String(data.label || data.fileName || id),
    createdAt: ts.label,
    createdAtMs: ts.ms,
    type: typeof data.type === 'string' ? (data.type as VerificationRecordType) : undefined,
    bvn: typeof data.bvn === 'string' && data.bvn ? data.bvn : undefined,
    nin: typeof data.nin === 'string' && data.nin ? data.nin : undefined,
    fullName: typeof data.fullName === 'string' && data.fullName ? data.fullName : undefined,
    firstName: typeof data.firstName === 'string' && data.firstName ? data.firstName : undefined,
    lastName: typeof data.lastName === 'string' && data.lastName ? data.lastName : undefined,
    middleName: typeof data.middleName === 'string' && data.middleName ? data.middleName : undefined,
    dateOfBirth: typeof data.dateOfBirth === 'string' && data.dateOfBirth ? data.dateOfBirth : undefined,
    gender: typeof data.gender === 'string' && data.gender ? data.gender : undefined,
    phoneNumber: typeof data.phoneNumber === 'string' && data.phoneNumber ? data.phoneNumber : undefined,
    stateOfOrigin: typeof data.stateOfOrigin === 'string' && data.stateOfOrigin ? data.stateOfOrigin : undefined,
    address: typeof data.address === 'string' && data.address ? data.address : undefined,
    residenceLga: typeof data.residenceLga === 'string' && data.residenceLga ? data.residenceLga : undefined,
    trackingId: typeof data.trackingId === 'string' && data.trackingId ? data.trackingId : undefined,
    photoDownloadURL: resolvedPhotoUrl,
    photoUrl: resolvedPhotoUrl,
    photoStoragePath:
      typeof data.photoStoragePath === 'string' && data.photoStoragePath ? data.photoStoragePath : undefined,
    slipType: typeof data.slipType === 'string' && data.slipType ? data.slipType : undefined,
    method: typeof data.method === 'string' && data.method ? data.method : undefined,
  };
}

const ALL_COLLECTIONS: CloudMetadataCollection[] = [
  'verifications',
  'a4_batches',
  'slipUploads',
  'receipts',
];

/**
 * Lists lightweight cloud file metadata for a specific user across all 4 Firebase Storage categories.
 */
export async function listUserCloudDocuments(rawUserId: string): Promise<CloudStoredDocumentRecord[]> {
  const db = getMetadataFirestore();
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  const results: CloudStoredDocumentRecord[] = [];

  await Promise.all(
    ALL_COLLECTIONS.map(async (colName) => {
      try {
        const q = query(collection(db, colName), where('userId', '==', safeUid), limit(50));
        const snap = await getDocs(q);
        snap.docs.forEach((docSnap) => {
          results.push(mapMetadataDoc(colName, docSnap.id, docSnap.data()));
        });
      } catch (err) {
        console.warn(`Could not list ${colName} metadata:`, err);
      }
    })
  );

  return results.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * Lists verified NIN & BVN slip records from Firestore `verifications` for a specific user.
 * Uses only a single `where('userId', '==', safeUid)` filter + `limit(50)` and sorts in JS (zero composite index).
 */
export async function listUserVerificationDocuments(
  rawUserId: string
): Promise<CloudStoredDocumentRecord[]> {
  if (!rawUserId || !rawUserId.trim()) return [];
  const db = getMetadataFirestore();
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  try {
    const q = query(collection(db, 'verifications'), where('userId', '==', safeUid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((docSnap) => mapMetadataDoc('verifications', docSnap.id, docSnap.data()))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (err) {
    console.warn('Could not list user verification records from Firestore:', err);
    return [];
  }
}

/**
 * Real-time Firestore `onSnapshot` listener for a user's verified NIN/BVN/service PDF slips.
 * Hydrates immediately from IndexedDB cache on refresh or offline and stays in live sync.
 */
export function subscribeToUserVerificationDocuments(
  rawUserId: string,
  onData: (records: CloudStoredDocumentRecord[], meta: { fromCache: boolean }) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!rawUserId || !rawUserId.trim()) return () => {};
  const db = getMetadataFirestore();
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  const q = query(collection(db, 'verifications'), where('userId', '==', safeUid), limit(60));
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (snap) => {
      const records = snap.docs
        .map((docSnap) => mapMetadataDoc('verifications', docSnap.id, docSnap.data()))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(records, { fromCache: snap.metadata.fromCache });
    },
    (err) => {
      console.warn('Real-time verifications subscription error:', err);
      onError?.(err);
    }
  );
}

/**
 * Real-time Firestore `onSnapshot` listener across all 4 user cloud storage collections
 * (`verifications`, `a4_batches`, `slipUploads`, `receipts`) with offline persistence.
 */
export function subscribeToUserCloudDocuments(
  rawUserId: string,
  onData: (records: CloudStoredDocumentRecord[], meta: { fromCache: boolean }) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!rawUserId || !rawUserId.trim()) return () => {};
  const db = getMetadataFirestore();
  const safeUid = sanitizeStorageSegment(rawUserId, 'user', 120);
  const buckets = new Map<CloudMetadataCollection, CloudStoredDocumentRecord[]>();
  const cacheFlags = new Map<CloudMetadataCollection, boolean>();

  const emitMerged = () => {
    const merged: CloudStoredDocumentRecord[] = [];
    for (const list of buckets.values()) {
      merged.push(...list);
    }
    merged.sort((a, b) => b.createdAtMs - a.createdAtMs);
    const anyFromCache = Array.from(cacheFlags.values()).some(Boolean);
    onData(merged, { fromCache: anyFromCache });
  };

  const unsubscribers = ALL_COLLECTIONS.map((colName) => {
    const q = query(collection(db, colName), where('userId', '==', safeUid), limit(50));
    return onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        buckets.set(
          colName,
          snap.docs.map((docSnap) => mapMetadataDoc(colName, docSnap.id, docSnap.data()))
        );
        cacheFlags.set(colName, snap.metadata.fromCache);
        emitMerged();
      },
      (err) => {
        console.warn(`Real-time ${colName} subscription error:`, err);
        onError?.(err);
      }
    );
  });

  return () => {
    unsubscribers.forEach((unsub) => unsub());
  };
}

/**
 * Directly downloads a stored PDF or document from Firebase Storage by its permanent downloadURL.
 * Works reliably days or months later without touching Vercel memory or /tmp.
 */
export async function downloadFirebaseStoragePdf(
  downloadURL: string,
  fileName?: string,
  authSessionToken?: string | null
): Promise<boolean> {
  const safeUrl = String(downloadURL || '').trim();
  if (!/^https:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i.test(safeUrl)) {
    return false;
  }
  const safeName = sanitizeFileName(fileName || '3XHub-Document.pdf', 'pdf');

  // Attempt blob fetch (direct CORS or authenticated backend proxy) and serve exact original PDF bytes untouched
  try {
    const rawBlob = await fetchRemotePdfBlob(safeUrl, authSessionToken);
    if (rawBlob) {
      triggerPdfBlobDownload(rawBlob, safeName);
      return true;
    }
  } catch {
    // Fallback to direct anchor navigation if programmatic fetch fails
  }

  const link = document.createElement('a');
  link.href = safeUrl;
  link.download = safeName;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}

/**
 * Admin cleanup listing: fetches up to 60 recent cloud file metadata docs per collection (requires Super Admin).
 */
export async function listAllCloudDocumentsForAdmin(): Promise<CloudStoredDocumentRecord[]> {
  const db = getMetadataFirestore();
  const results: CloudStoredDocumentRecord[] = [];

  await Promise.all(
    ALL_COLLECTIONS.map(async (colName) => {
      try {
        const q = query(collection(db, colName), limit(60));
        const snap = await getDocs(q);
        snap.docs.forEach((docSnap) => {
          results.push(mapMetadataDoc(colName, docSnap.id, docSnap.data()));
        });
      } catch (err) {
        console.warn(`Admin list ${colName} skipped:`, err);
      }
    })
  );

  return results.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * Deletes an old slip, A4 sheet, or receipt from Firebase Storage via `deleteObject(ref(storage, storagePath))`
 * and removes its lightweight Firestore metadata record so cloud storage stays clean.
 */
export async function deleteCloudStoredDocument(
  record: Pick<CloudStoredDocumentRecord, 'docId' | 'collectionName' | 'storagePath'>
): Promise<{ ok: boolean; error?: string }> {
  const storage = getCloudStorage();
  const db = getMetadataFirestore();

  try {
    if (record.storagePath) {
      try {
        await deleteObject(ref(storage, record.storagePath));
      } catch (storageErr) {
        const code = (storageErr as { code?: string })?.code || '';
        // Ignore if object was already deleted from Firebase Storage
        if (code !== 'storage/object-not-found') {
          throw storageErr;
        }
      }
    }

    await deleteDoc(doc(db, record.collectionName, record.docId));
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to delete file from Firebase Storage.';
    return { ok: false, error: message };
  }
}

const PASSPORT_ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_PASSPORT_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Uploads a user's profile passport photo directly from the browser to Firebase Storage
 * under `uploads/{uid}/slips/passport_{ts}.{ext}` (zero Vercel storage / zero base64 in Firestore).
 */
export async function uploadUserPassportPhoto(params: {
  userId: string;
  file: File;
  previousStoragePath?: string;
  onProgress?: (percent: number) => void;
}): Promise<{ ok: boolean; downloadURL?: string; storagePath?: string; error?: string }> {
  const safeUid = sanitizeStorageSegment(params.userId, 'user', 120);
  const safeContentType = normalizeMimeType(params.file.type, params.file.name);

  if (!PASSPORT_ALLOWED_MIME.has(safeContentType)) {
    return {
      ok: false,
      error: 'Please upload a PNG, JPG, or WEBP image for your passport photo.',
    };
  }
  if (params.file.size <= 0 || params.file.size > MAX_PASSPORT_BYTES) {
    return {
      ok: false,
      error: 'Passport photo must be smaller than 5 MB.',
    };
  }

  const ext = inferExtension(safeContentType, params.file.name);
  const fileId = `passport_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const storagePath = `uploads/${safeUid}/slips/${fileId}`;

  try {
    const storage = getCloudStorage();
    const storageRef = ref(storage, storagePath);

    await new Promise<void>((resolve, reject) => {
      const task = uploadBytesResumable(storageRef, params.file, {
        contentType: safeContentType,
        customMetadata: {
          userId: safeUid,
          category: 'profile_passport',
        },
      });
      task.on(
        'state_changed',
        (snap) => {
          if (params.onProgress && snap.totalBytes > 0) {
            const pct = Math.min(100, Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
            params.onProgress(pct);
          }
        },
        (err) => reject(err),
        () => resolve()
      );
    });

    const downloadURL = await getDownloadURL(storageRef);

    // Immutable storage policy: every new passport upload uses a unique filename;
    // normal users never overwrite or delete previously uploaded photos.
    return { ok: true, downloadURL, storagePath };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Unable to upload passport photo to Firebase Storage.';
    return { ok: false, error: message };
  }
}

