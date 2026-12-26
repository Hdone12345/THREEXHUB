import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Download,
  ExternalLink,
  FileSearch,
  IdCard,
  Landmark,
  Loader2,
  Lock,
  PlusCircle,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  backfillVerificationPortraitClient,
  listAllCloudDocumentsForAdmin,
  listUserVerificationDocuments,
  subscribeToUserVerificationDocuments,
  type CloudStoredDocumentRecord,
} from '../services/cloudStorage';
import {
  downloadVerifiedSlipPdf,
  NIN_SLIP_FORMAT_LIST,
  openVerifiedSlipPdfInNewTab,
  recoverExactOfficialSlipPdfAction,
  refetchOfficialSlipPdfFromServer,
  type NinSlipType,
  type VerifiedIdentitySlipData,
} from './VerifiedSlipModal';
import {
  extractPortraitFromPdfBase64,
  extractPortraitFromPdfUrl,
  extractVerifiedRecordPhotoSrc,
} from '../utils/pdfPortraitExtractor';
import { logAuditEvent } from '../services/adminControlService';

export interface StoredVerifiedRecordItem {
  id: string;
  reference: string;
  apiReference?: string | null;
  identityType: VerifiedIdentitySlipData['identityType'];
  method?: string;
  slipType?: NinSlipType;
  bvnSlipType?: string | null;
  slipLabel: string;
  maskedValue: string;
  fee: number;
  recoveryFee?: number;
  verifiedAt: string;
  verifiedAtMs?: number;
  freeUntilMs?: number;
  freeRemainingMs?: number;
  requiresPaymentToDownload?: boolean;
  hasOfficialPdf?: boolean;
  hasOriginalPdf?: boolean;
  pdfUrl?: string | null;
  agentName: string;
  agentEmail?: string;
  photoUrl?: string | null;
  photo?: string | null;
  image?: string | null;
  base64Image?: string | null;
  passport?: string | null;
  user_data?: { photo?: string | null; image?: string | null; photoUrl?: string | null; passport?: string | null };
  data?: { photo?: string | null; image?: string | null; photoUrl?: string | null; passport?: string | null };
  biodata: {
    nin?: string | null;
    bvn?: string | null;
    fullName: string | null;
    firstName?: string | null;
    lastName?: string | null;
    middleName?: string | null;
    dateOfBirth: string | null;
    gender: string | null;
    phoneNumber: string | null;
    stateOfOrigin: string | null;
    address: string | null;
    photo?: string | null;
    photoUrl?: string | null;
    image?: string | null;
    passport?: string | null;
    trackingId?: string | null;
    residenceLga?: string | null;
    companyName?: string | null;
    rcNumber?: string | null;
    companyStatus?: string | null;
    tinNumber?: string | null;
    accountName?: string | null;
    bankName?: string | null;
    possibleBanks?: string[];
    matchScore?: string | null;
    livenessStatus?: string | null;
  };
  officialPdfBase64?: string | null;
  downloadURL?: string | null;
}

export interface RecoveryDebitTransaction {
  id: string;
  reference: string;
  type: string;
  description: string;
  amount: number;
  status: string;
  timestamp: string;
}

interface VerificationRecoveryPanelProps {
  scope: 'user' | 'admin';
  cloudUserId?: string;
  authSessionToken?: string | null;
  refreshSignal?: number;
  walletBalance?: number;
  onSelectSlip: (slip: VerifiedIdentitySlipData, mode: 'slip' | 'thermal') => void;
  onRunNewVerification?: (prefillQuery?: string) => void;
  onWalletDebited?: (newBalance: number, tx?: RecoveryDebitTransaction) => void;
  onOpenFundWallet?: () => void;
  compact?: boolean;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function formatRemainingWindow(remainingMs: number): string {
  if (remainingMs <= 0) return 'Expired';
  const totalMinutes = Math.floor(remainingMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  if (days >= 1) {
    return `${days}d ${hours}h left`;
  }
  const mins = totalMinutes % 60;
  if (hours >= 1) {
    return `${hours}h ${mins}m left`;
  }
  return `${Math.max(1, mins)}m left`;
}

function formatVerifiedDate(verifiedAtMs?: number, fallback?: string): string {
  if (typeof verifiedAtMs === 'number' && Number.isFinite(verifiedAtMs) && verifiedAtMs > 0) {
    try {
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }).format(new Date(verifiedAtMs));
    } catch {
      // fall through to fallback
    }
  }
  return fallback || '—';
}

export function storedRecordToSlipData(
  rec: StoredVerifiedRecordItem,
  overrideSlipType?: NinSlipType
): VerifiedIdentitySlipData {
  const isNin = rec.identityType === 'nin' || rec.identityType === 'nin_validation';
  const resolvedSlipType = isNin
    ? overrideSlipType || rec.slipType || 'premium_slip'
    : rec.slipType;
  const matchedFormat = NIN_SLIP_FORMAT_LIST.find((f) => f.id === resolvedSlipType);

  return {
    id: rec.id,
    identityType: rec.identityType,
    reference: rec.reference,
    maskedValue: rec.maskedValue,
    slipType: resolvedSlipType,
    slipLabel: isNin ? matchedFormat?.label || rec.slipLabel : rec.slipLabel,
    method: rec.method,
    fee: rec.fee,
    verifiedAt: rec.verifiedAt,
    agentName: rec.agentName,
    recovered: true,
    nin: rec.biodata.nin || null,
    bvn: rec.biodata.bvn || null,
    fullName: rec.biodata.fullName,
    dateOfBirth: rec.biodata.dateOfBirth,
    gender: rec.biodata.gender,
    phoneNumber: rec.biodata.phoneNumber,
    stateOfOrigin: rec.biodata.stateOfOrigin,
    address: rec.biodata.address,
    photo: extractVerifiedRecordPhotoSrc(rec),
    trackingId: rec.biodata.trackingId,
    residenceLga: rec.biodata.residenceLga,
    companyName: rec.biodata.companyName,
    rcNumber: rec.biodata.rcNumber,
    companyStatus: rec.biodata.companyStatus,
    tinNumber: rec.biodata.tinNumber,
    accountName: rec.biodata.accountName,
    bankName: rec.biodata.bankName,
    possibleBanks: rec.biodata.possibleBanks,
    matchScore: rec.biodata.matchScore,
    livenessStatus: rec.biodata.livenessStatus,
    officialPdfBase64: rec.officialPdfBase64 || null,
    downloadURL: rec.downloadURL || rec.pdfUrl || null,
    pdfUrl: rec.pdfUrl || rec.downloadURL || null,
    hasOriginalPdf: Boolean(rec.hasOriginalPdf || rec.hasOfficialPdf || rec.downloadURL || rec.pdfUrl),
    apiReference: rec.apiReference || rec.reference,
    bvnSlipType: rec.bvnSlipType || null,
  };
}

function cloudVerificationToStoredRecord(doc: CloudStoredDocumentRecord): StoredVerifiedRecordItem {
  const isBvn =
    doc.type === 'BVN_FULL_DETAILS' ||
    doc.type === 'BVN_PREMIUM' ||
    Boolean(doc.bvn && !doc.nin) ||
    doc.label.toLowerCase().includes('bvn');

  let resolvedNinSlip: NinSlipType | undefined;
  if (!isBvn) {
    if (doc.slipType === 'basic_slip' || doc.type === 'NIN_BASIC') resolvedNinSlip = 'basic_slip';
    else if (doc.slipType === 'regular_slip' || doc.type === 'NIN_REGULAR') resolvedNinSlip = 'regular_slip';
    else if (doc.slipType === 'standard_slip' || doc.type === 'NIN_STANDARD') resolvedNinSlip = 'standard_slip';
    else if (doc.slipType === 'vnin_slip' || doc.type === 'NIN_VNIN') resolvedNinSlip = 'vnin_slip';
    else resolvedNinSlip = 'premium_slip';
  }

  const friendlyLabel =
    doc.type === 'BVN_FULL_DETAILS'
      ? 'BVN Full details slip'
      : doc.type === 'BVN_PREMIUM'
        ? 'BVN Premium slip'
        : doc.type === 'NIN_BASIC'
          ? 'NIN Basic slip'
          : doc.type === 'NIN_REGULAR'
            ? 'NIN Regular slip'
            : doc.type === 'NIN_STANDARD'
              ? 'NIN Standard slip'
              : doc.type === 'NIN_VNIN'
                ? 'NIN VNIN slip'
                : doc.type === 'NIN_PREMIUM'
                  ? 'NIN Premium slip'
                  : doc.label || (isBvn ? 'BVN Verified Slip' : 'NIN Verified Slip');

  const verifiedAtMs = doc.createdAtMs || Date.now();
  const freeUntilMs = verifiedAtMs + SEVEN_DAYS_MS;

  const permanentPdfUrl = doc.pdfUrl || doc.downloadURL || null;
  const resolvedBvnSlipType = isBvn
    ? doc.type === 'BVN_PREMIUM' || (doc.slipType || '').toLowerCase().includes('premium')
      ? 'premium'
      : 'full_details'
    : null;

  return {
    id: doc.docId,
    reference: doc.reference,
    apiReference: doc.apiReference || doc.reference,
    identityType: isBvn ? 'bvn' : 'nin',
    method: doc.method || (isBvn ? 'bvn' : 'nin'),
    slipType: resolvedNinSlip,
    bvnSlipType: resolvedBvnSlipType,
    slipLabel: friendlyLabel,
    maskedValue: doc.bvn || doc.nin || doc.reference,
    fee: 0,
    recoveryFee: 140,
    verifiedAt: doc.createdAt,
    verifiedAtMs,
    freeUntilMs,
    freeRemainingMs: Math.max(0, freeUntilMs - Date.now()),
    requiresPaymentToDownload: false,
    hasOfficialPdf: Boolean(doc.hasOriginalPdf || permanentPdfUrl),
    hasOriginalPdf: Boolean(doc.hasOriginalPdf || permanentPdfUrl),
    downloadURL: permanentPdfUrl,
    pdfUrl: permanentPdfUrl,
    photoUrl: doc.photoUrl || doc.photoDownloadURL || null,
    agentName: doc.userId,
    biodata: {
      nin: doc.nin || null,
      bvn: doc.bvn || null,
      fullName: doc.fullName || doc.label || null,
      firstName: doc.firstName || null,
      lastName: doc.lastName || null,
      middleName: doc.middleName || null,
      dateOfBirth: doc.dateOfBirth || null,
      gender: doc.gender || null,
      phoneNumber: doc.phoneNumber || null,
      stateOfOrigin: doc.stateOfOrigin || null,
      address: doc.address || null,
      residenceLga: doc.residenceLga || null,
      photo: doc.photoUrl || doc.photoDownloadURL || null,
      trackingId: doc.trackingId || doc.reference,
    },
    officialPdfBase64: null,
  };
}

function matchesSearchFilter(rec: StoredVerifiedRecordItem, queryLower: string): boolean {
  if (!queryLower) return true;
  const haystacks = [
    rec.reference,
    rec.maskedValue,
    rec.slipLabel,
    rec.agentName,
    rec.biodata.fullName,
    rec.biodata.nin,
    rec.biodata.bvn,
    rec.biodata.phoneNumber,
    rec.biodata.trackingId,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystacks.includes(queryLower);
}

export default function VerificationRecoveryPanel({
  scope,
  cloudUserId,
  authSessionToken,
  refreshSignal = 0,
  walletBalance,
  onSelectSlip,
  onRunNewVerification,
  onWalletDebited,
  onOpenFundWallet,
  compact = false,
}: VerificationRecoveryPanelProps) {
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [records, setRecords] = useState<StoredVerifiedRecordItem[]>([]);
  const [totalStored, setTotalStored] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [hasLoaded, setHasLoaded] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Paid unlock confirmation & loading state for slips older than 7 days
  const [pendingUnlock, setPendingUnlock] = useState<{
    recordId: string;
    action: 'slip' | 'pdf' | 'open' | 'thermal';
  } | null>(null);
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [pdfBusyActionKey, setPdfBusyActionKey] = useState<string | null>(null);
  const [unlockError, setUnlockError] = useState<{
    recordId: string;
    message: string;
    insufficient?: boolean;
  } | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<{
    src: string;
    name: string;
    identifier: string;
  } | null>(null);
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<Record<string, boolean>>({});
  const portraitScanAttemptedRef = useRef<Set<string>>(new Set());

  const endpoint =
    scope === 'admin' ? '/api/admin/identity/records/search' : '/api/identity/records/search';

  const runSearch = useCallback(
    async (searchText: string) => {
      const trimmed = searchText.trim();
      const queryLower = trimmed.toLowerCase();
      setLoading(true);
      setErrorMsg(null);
      try {
        const url = trimmed ? `${endpoint}?q=${encodeURIComponent(trimmed)}` : endpoint;

        const [apiOutcome, cloudOutcome] = await Promise.allSettled([
          apiFetch(url, {
            method: 'GET',
            tokenOverride: scope === 'user' ? (authSessionToken ?? undefined) : undefined,
          }).then(async (res) => {
            const payload = (await res.json().catch(() => ({}))) as {
              records?: StoredVerifiedRecordItem[];
              totalStored?: number;
              error?: string;
            };
            return { ok: res.ok, payload };
          }),
          scope === 'admin'
            ? listAllCloudDocumentsForAdmin().then((docs) =>
                docs.filter((d) => d.collectionName === 'verifications')
              )
            : cloudUserId
              ? listUserVerificationDocuments(cloudUserId)
              : Promise.resolve([] as CloudStoredDocumentRecord[]),
        ]);

        const backendRecords: StoredVerifiedRecordItem[] =
          apiOutcome.status === 'fulfilled' && apiOutcome.value.ok && Array.isArray(apiOutcome.value.payload.records)
            ? apiOutcome.value.payload.records
            : [];

        const cloudDocs: CloudStoredDocumentRecord[] =
          cloudOutcome.status === 'fulfilled' && Array.isArray(cloudOutcome.value)
            ? cloudOutcome.value
            : [];

        // Build lookup map of Firestore verification downloadURLs by reference
        const mergedByRef = new Map<string, StoredVerifiedRecordItem>();
        for (const rec of backendRecords) {
          mergedByRef.set(rec.reference, rec);
        }
        for (const doc of cloudDocs) {
          const existingRec = mergedByRef.get(doc.reference);
          if (existingRec) {
            const mergedPdfUrl = existingRec.downloadURL || existingRec.pdfUrl || doc.pdfUrl || doc.downloadURL || null;
            const mergedPhotoUrl = existingRec.biodata.photo || doc.photoUrl || doc.photoDownloadURL || null;
            mergedByRef.set(doc.reference, {
              ...existingRec,
              apiReference: existingRec.apiReference || doc.apiReference || doc.reference,
              downloadURL: mergedPdfUrl,
              pdfUrl: mergedPdfUrl,
              hasOfficialPdf: Boolean(existingRec.hasOfficialPdf || existingRec.officialPdfBase64 || doc.hasOriginalPdf || mergedPdfUrl),
              hasOriginalPdf: Boolean(existingRec.hasOriginalPdf || existingRec.officialPdfBase64 || doc.hasOriginalPdf || mergedPdfUrl),
              photoUrl: existingRec.photoUrl || mergedPhotoUrl,
              biodata: {
                ...existingRec.biodata,
                bvn: existingRec.biodata.bvn || doc.bvn || null,
                nin: existingRec.biodata.nin || doc.nin || null,
                fullName: existingRec.biodata.fullName || doc.fullName || null,
                firstName: existingRec.biodata.firstName || doc.firstName || null,
                lastName: existingRec.biodata.lastName || doc.lastName || null,
                middleName: existingRec.biodata.middleName || doc.middleName || null,
                dateOfBirth: existingRec.biodata.dateOfBirth || doc.dateOfBirth || null,
                gender: existingRec.biodata.gender || doc.gender || null,
                phoneNumber: existingRec.biodata.phoneNumber || doc.phoneNumber || null,
                stateOfOrigin: existingRec.biodata.stateOfOrigin || doc.stateOfOrigin || null,
                address: existingRec.biodata.address || doc.address || null,
                residenceLga: existingRec.biodata.residenceLga || doc.residenceLga || null,
                photo: mergedPhotoUrl,
                trackingId: existingRec.biodata.trackingId || doc.trackingId || doc.reference,
              },
            });
          } else {
            const mapped = cloudVerificationToStoredRecord(doc);
            if (matchesSearchFilter(mapped, queryLower)) {
              mergedByRef.set(doc.reference, mapped);
            }
          }
        }

        const mergedList = Array.from(mergedByRef.values()).sort(
          (a, b) => (b.verifiedAtMs || 0) - (a.verifiedAtMs || 0)
        );

        const backendTotal =
          apiOutcome.status === 'fulfilled' &&
          apiOutcome.value.ok &&
          typeof apiOutcome.value.payload.totalStored === 'number'
            ? apiOutcome.value.payload.totalStored
            : 0;
        const totalCount = Math.max(mergedList.length, backendTotal, cloudDocs.length);

        if (
          mergedList.length === 0 &&
          cloudDocs.length === 0 &&
          apiOutcome.status === 'fulfilled' &&
          !apiOutcome.value.ok
        ) {
          setErrorMsg(
            apiOutcome.value.payload.error ||
              'Unable to search stored verification records right now.'
          );
        }

        setRecords(mergedList);
        setTotalStored(totalCount);
        setActiveQuery(trimmed);
        setHasLoaded(true);
      } catch {
        setErrorMsg('Network error while searching stored verification records.');
        setHasLoaded(true);
      } finally {
        setLoading(false);
      }
    },
    [endpoint, scope, authSessionToken, cloudUserId]
  );

  // Real-time Firestore listener (backed by IndexedDB offline cache) so slips load instantly on refresh & never disappear
  useEffect(() => {
    if (scope !== 'user' || !cloudUserId) return;
    const queryLower = activeQuery.trim().toLowerCase();
    const unsubscribe = subscribeToUserVerificationDocuments(cloudUserId, (cloudDocs) => {
      setRecords((prev) => {
        const mergedByRef = new Map<string, StoredVerifiedRecordItem>();
        for (const rec of prev) {
          mergedByRef.set(rec.reference, rec);
        }
        for (const doc of cloudDocs) {
          const existingRec = mergedByRef.get(doc.reference);
          if (existingRec) {
            const mergedPdfUrl = existingRec.downloadURL || existingRec.pdfUrl || doc.pdfUrl || doc.downloadURL || null;
            const mergedPhotoUrl = existingRec.biodata.photo || doc.photoUrl || doc.photoDownloadURL || null;
            mergedByRef.set(doc.reference, {
              ...existingRec,
              apiReference: existingRec.apiReference || doc.apiReference || doc.reference,
              downloadURL: mergedPdfUrl,
              pdfUrl: mergedPdfUrl,
              hasOfficialPdf: Boolean(
                existingRec.hasOfficialPdf || existingRec.officialPdfBase64 || doc.hasOriginalPdf || mergedPdfUrl
              ),
              hasOriginalPdf: Boolean(
                existingRec.hasOriginalPdf || existingRec.officialPdfBase64 || doc.hasOriginalPdf || mergedPdfUrl
              ),
              photoUrl: existingRec.photoUrl || mergedPhotoUrl,
              biodata: {
                ...existingRec.biodata,
                bvn: existingRec.biodata.bvn || doc.bvn || null,
                nin: existingRec.biodata.nin || doc.nin || null,
                fullName: existingRec.biodata.fullName || doc.fullName || null,
                firstName: existingRec.biodata.firstName || doc.firstName || null,
                lastName: existingRec.biodata.lastName || doc.lastName || null,
                middleName: existingRec.biodata.middleName || doc.middleName || null,
                dateOfBirth: existingRec.biodata.dateOfBirth || doc.dateOfBirth || null,
                gender: existingRec.biodata.gender || doc.gender || null,
                phoneNumber: existingRec.biodata.phoneNumber || doc.phoneNumber || null,
                stateOfOrigin: existingRec.biodata.stateOfOrigin || doc.stateOfOrigin || null,
                address: existingRec.biodata.address || doc.address || null,
                residenceLga: existingRec.biodata.residenceLga || doc.residenceLga || null,
                photo: mergedPhotoUrl,
                trackingId: existingRec.biodata.trackingId || doc.trackingId || doc.reference,
              },
            });
          } else {
            const mapped = cloudVerificationToStoredRecord(doc);
            if (matchesSearchFilter(mapped, queryLower)) {
              mergedByRef.set(doc.reference, mapped);
            }
          }
        }
        return Array.from(mergedByRef.values()).sort(
          (a, b) => (b.verifiedAtMs || 0) - (a.verifiedAtMs || 0)
        );
      });
      setTotalStored((prev) => Math.max(prev, cloudDocs.length));
      setHasLoaded(true);
    });
    return () => {
      unsubscribe();
    };
  }, [scope, cloudUserId, activeQuery]);

  useEffect(() => {
    void runSearch('');
  }, [runSearch, refreshSignal]);

  // Automatic portrait photo & missing DOB hydration for verified records whose photo wasn't yet saved to Firebase Storage
  useEffect(() => {
    const candidates = records
      .filter((rec) => {
        if (portraitScanAttemptedRef.current.has(rec.reference)) return false;
        const hasValidPhoto = Boolean(extractVerifiedRecordPhotoSrc(rec)) && !brokenPhotoIds[rec.id];
        if (hasValidPhoto) return false;
        return Boolean(rec.downloadURL || rec.officialPdfBase64 || rec.hasOfficialPdf);
      })
      .slice(0, 6);

    if (candidates.length === 0) return;

    let cancelled = false;
    candidates.forEach((rec) => {
      portraitScanAttemptedRef.current.add(rec.reference);
    });

    void (async () => {
      for (const rec of candidates) {
        if (cancelled) break;
        try {
          const fallbackApiPdfUrl =
            rec.hasOfficialPdf && (rec.id || rec.reference)
              ? `/api/identity/records/${encodeURIComponent(rec.id || rec.reference)}/pdf`
              : null;
          const extracted = rec.officialPdfBase64
            ? await extractPortraitFromPdfBase64(rec.officialPdfBase64)
            : rec.downloadURL
              ? await extractPortraitFromPdfUrl(rec.downloadURL, authSessionToken)
              : fallbackApiPdfUrl
                ? await extractPortraitFromPdfUrl(fallbackApiPdfUrl, authSessionToken)
                : null;

          if (!extracted || cancelled) continue;
          if (!extracted.photoDataUrl && !extracted.dateOfBirth) continue;

          // Immediately display the extracted portrait photo & DOB in the row
          setRecords((prev) =>
            prev.map((item) =>
              item.reference === rec.reference
                ? {
                    ...item,
                    biodata: {
                      ...item.biodata,
                      photo: item.biodata.photo || extracted.photoDataUrl || null,
                      dateOfBirth: item.biodata.dateOfBirth || extracted.dateOfBirth || null,
                      gender: item.biodata.gender || extracted.gender || null,
                      phoneNumber: item.biodata.phoneNumber || extracted.phoneNumber || null,
                      nin: item.biodata.nin || extracted.nin || null,
                    },
                  }
                : item
            )
          );

          // Permanently upload the extracted portrait to Firebase Storage & backfill Firestore using authenticated user session
          if (extracted.photoDataUrl && (cloudUserId || rec.agentName)) {
            const bf = await backfillVerificationPortraitClient({
              docId: rec.id.startsWith('ver_') ? rec.id : undefined,
              userId: cloudUserId || rec.agentName || 'user',
              reference: rec.reference,
              photoDataUrl: extracted.photoDataUrl,
              dateOfBirth: extracted.dateOfBirth || undefined,
              gender: extracted.gender || undefined,
              phoneNumber: extracted.phoneNumber || undefined,
              nin: extracted.nin || undefined,
            });
            if (!cancelled && bf.photoDownloadURL) {
              setRecords((prev) =>
                prev.map((item) =>
                  item.reference === rec.reference
                    ? {
                        ...item,
                        biodata: {
                          ...item.biodata,
                          photo: bf.photoDownloadURL,
                        },
                      }
                    : item
                )
              );
            }
          }
        } catch {
          // Non-fatal single-record extraction skip
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [records, authSessionToken, cloudUserId, brokenPhotoIds]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(queryInput);
  };

  const handleClear = () => {
    setQueryInput('');
    void runSearch('');
  };

  const getRecordExpiryInfo = (rec: StoredVerifiedRecordItem) => {
    if (scope === 'admin') {
      return { isExpired: false, remainingMs: SEVEN_DAYS_MS, recoveryFee: rec.recoveryFee || rec.fee || 140 };
    }
    const freeUntilMs =
      typeof rec.freeUntilMs === 'number'
        ? rec.freeUntilMs
        : typeof rec.verifiedAtMs === 'number'
          ? rec.verifiedAtMs + SEVEN_DAYS_MS
          : Date.now() + SEVEN_DAYS_MS;
    const remainingMs =
      typeof rec.freeRemainingMs === 'number'
        ? Math.max(0, rec.freeRemainingMs)
        : Math.max(0, freeUntilMs - Date.now());
    const isExpired = Boolean(rec.requiresPaymentToDownload) || remainingMs <= 0;
    const recoveryFee =
      typeof rec.recoveryFee === 'number' && rec.recoveryFee > 0
        ? rec.recoveryFee
        : rec.fee > 0
          ? rec.fee
          : 140;
    return { isExpired, remainingMs, recoveryFee };
  };

  const applyRefetchedToRecord = (
    targetId: string,
    targetRef: string,
    refetched: {
      downloadURL?: string | null;
      pdfUrl?: string | null;
      officialPdfBase64?: string | null;
      photoDownloadURL?: string | null;
      apiReference?: string | null;
      biodata?: Record<string, unknown> | null;
    }
  ): StoredVerifiedRecordItem | null => {
    let updatedItem: StoredVerifiedRecordItem | null = null;
    setRecords((prev) =>
      prev.map((item) => {
        if (item.id !== targetId && item.reference !== targetRef) return item;
        const incomingBio = (refetched.biodata || {}) as Partial<StoredVerifiedRecordItem['biodata']>;
        const mergedPhoto =
          refetched.photoDownloadURL || incomingBio.photo || item.biodata.photo || null;
        const mergedPdfUrl = refetched.pdfUrl || refetched.downloadURL || item.downloadURL || item.pdfUrl || null;
        updatedItem = {
          ...item,
          hasOfficialPdf: true,
          hasOriginalPdf: true,
          apiReference: refetched.apiReference || item.apiReference || item.reference,
          downloadURL: mergedPdfUrl,
          pdfUrl: mergedPdfUrl,
          photoUrl: mergedPhoto || item.photoUrl || null,
          officialPdfBase64: refetched.officialPdfBase64 || item.officialPdfBase64 || null,
          biodata: {
            ...item.biodata,
            ...Object.fromEntries(
              Object.entries(incomingBio).filter(
                ([, val]) => val !== null && val !== undefined && val !== ''
              )
            ),
            photo: mergedPhoto,
          },
        };
        return updatedItem;
      })
    );
    return updatedItem;
  };

  const executeRecordAction = async (
    rec: StoredVerifiedRecordItem,
    action: 'slip' | 'pdf' | 'open' | 'thermal',
    overrideSlipType?: NinSlipType
  ) => {
    const isNin = rec.identityType === 'nin' || rec.identityType === 'nin_validation';
    const isOfficialSlipType =
      rec.identityType === 'nin' ||
      rec.identityType === 'bvn' ||
      rec.identityType === 'nin_validation';
    const slipObj = storedRecordToSlipData(rec, isNin ? overrideSlipType : undefined);
    setUnlockError((prev) => (prev?.recordId === rec.id ? null : prev));

    if (action === 'pdf' || action === 'open') {
      const busyKey = `${rec.id}:${action}`;
      setPdfBusyActionKey(busyKey);
      try {
        if (isOfficialSlipType) {
          const result = await recoverExactOfficialSlipPdfAction(
            slipObj,
            action === 'pdf' ? 'download' : 'open',
            authSessionToken
          );
          if (result.refetched) {
            applyRefetchedToRecord(rec.id, rec.reference, result.refetched);
            // If recovered slip still has no photo stored, extract & persist portrait immediately
            const existingPhoto =
              result.refetched.photoDownloadURL ||
              extractVerifiedRecordPhotoSrc(rec);
            if (!existingPhoto) {
              void (async () => {
                try {
                  const extracted = result.refetched?.officialPdfBase64
                    ? await extractPortraitFromPdfBase64(result.refetched.officialPdfBase64)
                    : result.refetched?.downloadURL
                      ? await extractPortraitFromPdfUrl(result.refetched.downloadURL, authSessionToken)
                      : null;
                  if (extracted?.photoDataUrl) {
                    setRecords((prev) =>
                      prev.map((item) =>
                        item.reference === rec.reference
                          ? { ...item, photoUrl: extracted.photoDataUrl, biodata: { ...item.biodata, photo: extracted.photoDataUrl } }
                          : item
                      )
                    );
                    await backfillVerificationPortraitClient({
                      docId: rec.id.startsWith('ver_') ? rec.id : undefined,
                      userId: cloudUserId || rec.agentName || 'user',
                      reference: rec.reference,
                      photoDataUrl: extracted.photoDataUrl,
                    });
                  }
                } catch {
                  // non-fatal portrait backfill
                }
              })();
            }
          }
          void logAuditEvent({
            actorRole: scope === 'admin' ? 'admin' : 'user',
            action: 'RECOVER_SLIP',
            targetId: rec.reference,
            referenceId: rec.reference,
            summary: `${action === 'pdf' ? 'Downloaded' : 'Opened'} official ${rec.slipLabel} (${rec.reference})`,
            status: result.ok ? 'success' : 'failed',
          });
          if (!result.ok) {
            setUnlockError({
              recordId: rec.id,
              message:
                result.error ||
                '3XHUB could not recover the exact original PDF slip right now. Please try again.',
            });
          }
        } else if (action === 'pdf') {
          await downloadVerifiedSlipPdf(slipObj, authSessionToken);
          void logAuditEvent({
            actorRole: scope === 'admin' ? 'admin' : 'user',
            action: 'RECOVER_SLIP',
            targetId: rec.reference,
            referenceId: rec.reference,
            summary: `Downloaded ${rec.slipLabel} (${rec.reference})`,
            status: 'success',
          });
        } else {
          await openVerifiedSlipPdfInNewTab(slipObj, authSessionToken);
          void logAuditEvent({
            actorRole: scope === 'admin' ? 'admin' : 'user',
            action: 'RECOVER_SLIP',
            targetId: rec.reference,
            referenceId: rec.reference,
            summary: `Opened ${rec.slipLabel} (${rec.reference})`,
            status: 'success',
          });
        }
      } finally {
        setPdfBusyActionKey((prev) => (prev === busyKey ? null : prev));
      }
      return;
    }

    if (
      action === 'slip' &&
      isOfficialSlipType &&
      !rec.officialPdfBase64 &&
      !rec.downloadURL &&
      !rec.hasOfficialPdf
    ) {
      const busyKey = `${rec.id}:slip`;
      setPdfBusyActionKey(busyKey);
      try {
        const refetched = await refetchOfficialSlipPdfFromServer(slipObj, authSessionToken);
        if (refetched.ok) {
          applyRefetchedToRecord(rec.id, rec.reference, refetched);
          onSelectSlip(
            {
              ...slipObj,
              officialPdfBase64: refetched.officialPdfBase64 || slipObj.officialPdfBase64 || null,
              downloadURL: refetched.downloadURL || slipObj.downloadURL || null,
              pdfUrl: refetched.pdfUrl || slipObj.pdfUrl || null,
              photo: refetched.photoDownloadURL || slipObj.photo || null,
            },
            'slip'
          );
          return;
        }
        setUnlockError({
          recordId: rec.id,
          message:
            refetched.error ||
            'Original PDF slip is not archived yet for this record. Opening preview.',
        });
      } finally {
        setPdfBusyActionKey((prev) => (prev === busyKey ? null : prev));
      }
    }

    onSelectSlip(slipObj, action);
  };

  const handleRequestAction = (
    rec: StoredVerifiedRecordItem,
    action: 'slip' | 'pdf' | 'open' | 'thermal',
    chosenSlipType: NinSlipType
  ) => {
    const { isExpired } = getRecordExpiryInfo(rec);
    if (!isExpired) {
      executeRecordAction(rec, action, chosenSlipType);
      return;
    }
    setUnlockError(null);
    setPendingUnlock({ recordId: rec.id, action });
  };

  const handleConfirmPaidUnlock = async (
    rec: StoredVerifiedRecordItem,
    action: 'slip' | 'pdf' | 'open' | 'thermal',
    chosenSlipType: NinSlipType
  ) => {
    setUnlockingId(rec.id);
    setUnlockError(null);
    try {
      const res = await apiFetch(`/api/identity/records/${encodeURIComponent(rec.id)}/unlock`, {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        charged?: boolean;
        amountCharged?: number;
        walletBalance?: number;
        transaction?: RecoveryDebitTransaction;
        record?: StoredVerifiedRecordItem;
        error?: string;
      };

      if (!res.ok || !data.record) {
        setUnlockError({
          recordId: rec.id,
          message:
            data.error ||
            'Unable to deduct recovery fee from your wallet. Please check your balance and try again.',
          insufficient: res.status === 402,
        });
        return;
      }

      const unlockedRec = data.record;
      setRecords((prev) => prev.map((item) => (item.id === rec.id ? unlockedRec : item)));
      setPendingUnlock(null);

      if (typeof data.walletBalance === 'number') {
        onWalletDebited?.(data.walletBalance, data.transaction);
      }

      void executeRecordAction(unlockedRec, action, chosenSlipType);
    } catch {
      setUnlockError({
        recordId: rec.id,
        message: 'Network error while unlocking slip. Please try again.',
      });
    } finally {
      setUnlockingId(null);
    }
  };

  return (
    <div
      className={
        compact
          ? 'space-y-4'
          : 'bg-[#0D1629] rounded-3xl p-5 sm:p-6 shadow-[0_12px_36px_rgba(2,6,23,0.5)] border border-white/[0.08] space-y-5'
      }
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
            <FileSearch className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base sm:text-lg font-bold text-slate-50">
                {scope === 'admin'
                  ? 'Search & Recover All Verified Records'
                  : 'Search & Recover Lost Slip'}
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                {scope === 'admin' ? 'Permanent Archive · Admin' : 'Permanent Search · 7 Days Free Download'}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {scope === 'admin'
                ? 'Permanently search any completed verification across all agents by exact full name, NIN, phone number, or reference ID with portrait photo.'
                : 'Search any record forever by exact full name, NIN number, or phone number — shows exact portrait photo & details immediately. Free download for 7 days; wallet fee applies after 7 days.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void runSearch(queryInput)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh ({totalStored})</span>
        </button>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            maxLength={100}
            placeholder={
              scope === 'admin'
                ? 'Search full/partial name, NIN, phone, reference ID, or agent...'
                : 'Search by full/partial name, NIN, phone number, or reference ID...'
            }
            className="w-full pl-10 pr-9 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
          />
          {queryInput && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Clear search query"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-65 text-slate-950 font-extrabold text-xs sm:text-sm tracking-wide transition cursor-pointer shrink-0"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Searching...</span>
            </>
          ) : (
            <>
              <Search className="w-4 h-4" />
              <span>Search Records</span>
            </>
          )}
        </button>
      </form>

      {/* Error State */}
      {errorMsg && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-400/30 text-rose-200 text-xs">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Results List or Loading Skeleton or Empty / No Match State */}
      {(loading || !hasLoaded) && records.length === 0 ? (
        <div className="space-y-3" aria-label="Loading saved verification records">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="p-4 rounded-2xl bg-[#070D1B] border border-white/[0.08] flex items-center justify-between gap-4 animate-pulse"
            >
              <div className="flex items-center gap-3 flex-1 min-w-0">
                <div className="w-14 h-14 rounded-2xl bg-white/[0.06] shrink-0" />
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="h-3.5 w-48 max-w-full rounded bg-white/[0.08]" />
                  <div className="h-3 w-32 rounded bg-white/[0.05]" />
                  <div className="h-2.5 w-56 max-w-full rounded bg-white/[0.04]" />
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="h-8 w-24 rounded-xl bg-white/[0.06]" />
                <div className="h-8 w-28 rounded-xl bg-white/[0.06]" />
              </div>
            </div>
          ))}
        </div>
      ) : !loading && hasLoaded && records.length === 0 ? (
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/12 border border-amber-400/25 text-amber-300 flex items-center justify-center mx-auto">
            <FileSearch className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <p className="text-sm font-bold text-white">No matching previous record found</p>
            <p className="text-xs text-slate-400 leading-relaxed">
              {activeQuery
                ? `No completed verification matched "${activeQuery}". You can clear your search or run a new live verification.`
                : scope === 'admin'
                  ? 'No completed verifications have been saved yet. New live verifications will appear here automatically.'
                  : 'You have not saved any completed verification yet. Run a live verification and your slip will remain free to recover here for 7 days.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {activeQuery && (
              <button
                type="button"
                onClick={handleClear}
                className="px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-200 transition cursor-pointer"
              >
                Show All Saved Records
              </button>
            )}
            {onRunNewVerification && (
              <button
                type="button"
                onClick={() => onRunNewVerification(activeQuery || queryInput.trim())}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-extrabold transition cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Run New Verification</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {activeQuery && records.length > 0 && (
            <div className="flex items-center justify-between text-xs text-slate-400 px-1">
              <span>
                Showing <strong className="text-emerald-300">{records.length}</strong> matching{' '}
                {records.length === 1 ? 'record' : 'records'} for{' '}
                <span className="text-white font-semibold">"{activeQuery}"</span>
              </span>
              <button
                type="button"
                onClick={handleClear}
                className="text-sky-400 hover:text-sky-300 font-semibold cursor-pointer"
              >
                Clear Filter
              </button>
            </div>
          )}

          {/* Desktop / Tablet Column Header Row */}
          {records.length > 0 && (
            <div className="hidden md:grid md:grid-cols-[60px_minmax(130px,1.25fr)_118px_108px_minmax(130px,1.25fr)_96px_minmax(118px,1fr)] items-center gap-3 px-4 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06] text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <span>Photo</span>
              <span>Tracking / Ref ID</span>
              <span>Date</span>
              <span>Status</span>
              <span>Full Name</span>
              <span>DOB</span>
              <span>NIN / ID</span>
            </div>
          )}

          {records.map((rec) => {
            const isNin = rec.identityType === 'nin' || rec.identityType === 'nin_validation';
            const chosenSlipType: NinSlipType = rec.slipType || 'premium_slip';
            const { isExpired, remainingMs, recoveryFee } = getRecordExpiryInfo(rec);
            const hasOfficial = Boolean(
              rec.officialPdfBase64 || rec.hasOfficialPdf || rec.downloadURL
            );
            const isConfirmingThis = pendingUnlock?.recordId === rec.id;
            const isUnlockingThis = unlockingId === rec.id;
            const rowUnlockErr = unlockError?.recordId === rec.id ? unlockError : null;
            const displayName =
              rec.biodata.fullName ||
              rec.biodata.companyName ||
              rec.biodata.accountName ||
              rec.maskedValue;
            const displayId = rec.biodata.nin || rec.biodata.bvn || rec.maskedValue;
            const displayRef =
              rec.biodata.trackingId && rec.biodata.trackingId !== rec.biodata.nin
                ? rec.biodata.trackingId
                : rec.reference;
            const formattedDate = formatVerifiedDate(rec.verifiedAtMs, rec.verifiedAt);
            const resolvedPhotoSrc = brokenPhotoIds[rec.id]
              ? null
              : extractVerifiedRecordPhotoSrc(rec);

            return (
              <div
                key={rec.id}
                className={`p-3.5 sm:p-4 rounded-2xl bg-[#070D1B] border transition space-y-3 ${
                  isExpired
                    ? 'border-amber-400/30 hover:border-amber-400/50'
                    : 'border-white/10 hover:border-sky-400/30'
                }`}
              >
                {/* Desktop / Tablet Horizontal Tabular Row (matches reference screenshot) */}
                <div className="hidden md:grid md:grid-cols-[60px_minmax(130px,1.25fr)_118px_108px_minmax(130px,1.25fr)_96px_minmax(118px,1fr)] items-center gap-3">
                  {/* 1. Portrait Photo */}
                  <div className="flex items-center justify-start">
                    {resolvedPhotoSrc ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewPhoto({
                            src: resolvedPhotoSrc,
                            name: displayName,
                            identifier: displayId,
                          })
                        }
                        title="Click to enlarge verified portrait photo"
                        className={`relative group shrink-0 w-14 h-16 rounded-xl overflow-hidden cursor-pointer focus:outline-none border-2 shadow-md transition hover:scale-105 bg-slate-900 ${
                          isExpired
                            ? 'border-amber-400/60'
                            : 'border-emerald-400/35 group-hover:border-sky-400/70'
                        }`}
                      >
                        <img
                          src={resolvedPhotoSrc}
                          alt="Verified photo"
                          onError={() =>
                            setBrokenPhotoIds((prev) => ({ ...prev, [rec.id]: true }))
                          }
                          className="w-full h-full object-cover object-top rounded-xl"
                        />
                        {isExpired && (
                          <span
                            title="7-day free download expired — pay from wallet to download slip"
                            className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow border border-[#070D1B]"
                          >
                            <Lock className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </button>
                    ) : (
                      <div
                        className={`w-14 h-16 rounded-2xl flex items-center justify-center shrink-0 border ${
                          isExpired
                            ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                            : isNin
                              ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                              : 'bg-sky-500/15 border-sky-400/30 text-sky-300'
                        }`}
                      >
                        {isExpired ? (
                          <Lock className="w-5 h-5" />
                        ) : isNin ? (
                          <IdCard className="w-5 h-5" />
                        ) : (
                          <Landmark className="w-5 h-5" />
                        )}
                      </div>
                    )}
                  </div>

                  {/* 2. Tracking / Reference ID */}
                  <div className="min-w-0">
                    <span
                      title={displayRef}
                      className="font-mono text-xs sm:text-[13px] font-semibold text-sky-400 tracking-wide break-all leading-snug block"
                    >
                      {displayRef}
                    </span>
                  </div>

                  {/* 3. Date & Time */}
                  <div className="text-xs text-slate-300 leading-snug">
                    {formattedDate}
                  </div>

                  {/* 4. Status Pill */}
                  <div>
                    <span className="inline-flex items-center justify-center px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-xs font-bold text-emerald-300 whitespace-nowrap">
                      Successful
                    </span>
                  </div>

                  {/* 5. Full Name */}
                  <div className="min-w-0">
                    <p className="text-sm font-extrabold text-white uppercase tracking-wide leading-snug break-words">
                      {displayName}
                    </p>
                    {rec.biodata.gender && (
                      <span className="text-[10px] font-semibold uppercase text-slate-400">
                        {rec.biodata.gender}
                      </span>
                    )}
                  </div>

                  {/* 6. Date of Birth */}
                  <div className="text-xs font-medium text-slate-200 tabular-nums leading-snug">
                    {rec.biodata.dateOfBirth || '—'}
                  </div>

                  {/* 7. NIN / BVN & Phone */}
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-mono text-xs sm:text-[13px] font-bold text-cyan-300 tracking-wide break-all">
                      {displayId}
                    </p>
                    {rec.biodata.phoneNumber && (
                      <p className="font-mono text-[11px] text-emerald-300/90 break-all">
                        {rec.biodata.phoneNumber}
                      </p>
                    )}
                  </div>
                </div>

                {/* Mobile Compact Layout (< md) */}
                <div className="md:hidden space-y-3">
                  <div className="flex items-center gap-3">
                    {resolvedPhotoSrc ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewPhoto({
                            src: resolvedPhotoSrc,
                            name: displayName,
                            identifier: displayId,
                          })
                        }
                        title="Click to enlarge verified portrait photo"
                        className={`relative group shrink-0 w-14 h-16 rounded-xl overflow-hidden cursor-pointer focus:outline-none border-2 shadow-md bg-slate-900 ${
                          isExpired ? 'border-amber-400/60' : 'border-emerald-400/35'
                        }`}
                      >
                        <img
                          src={resolvedPhotoSrc}
                          alt="Verified photo"
                          onError={() =>
                            setBrokenPhotoIds((prev) => ({ ...prev, [rec.id]: true }))
                          }
                          className="w-full h-full object-cover object-top rounded-xl"
                        />
                        {isExpired && (
                          <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow border border-[#070D1B]">
                            <Lock className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </button>
                    ) : (
                      <div
                        className={`w-14 h-16 rounded-2xl flex items-center justify-center shrink-0 border ${
                          isExpired
                            ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                            : isNin
                              ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                              : 'bg-sky-500/15 border-sky-400/30 text-sky-300'
                        }`}
                      >
                        {isExpired ? (
                          <Lock className="w-5 h-5" />
                        ) : isNin ? (
                          <IdCard className="w-5 h-5" />
                        ) : (
                          <Landmark className="w-5 h-5" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-extrabold text-white uppercase tracking-wide leading-tight break-words">
                          {displayName}
                        </p>
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-[11px] font-bold text-emerald-300 shrink-0">
                          Successful
                        </span>
                      </div>
                      <p className="font-mono text-xs font-bold text-cyan-300">{displayId}</p>
                      {rec.biodata.phoneNumber && (
                        <p className="font-mono text-[11px] text-emerald-300/90">
                          {rec.biodata.phoneNumber}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.06] text-[11px]">
                    <div className="min-w-0">
                      <span className="block text-[9px] uppercase tracking-wider text-slate-500 font-bold">
                        Ref / ID
                      </span>
                      <span className="font-mono text-sky-400 font-semibold break-all">
                        {displayRef}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] uppercase tracking-wider text-slate-500 font-bold">
                        DOB
                      </span>
                      <span className="text-slate-200 font-medium tabular-nums">
                        {rec.biodata.dateOfBirth || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[9px] uppercase tracking-wider text-slate-500 font-bold">
                        Date
                      </span>
                      <span className="text-slate-300 leading-tight block">{formattedDate}</span>
                    </div>
                  </div>
                </div>

                {/* Slim Metadata & Actions Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-white/[0.06]">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {rec.slipLabel && (
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 font-semibold text-slate-300">
                        {rec.slipLabel}
                      </span>
                    )}
                    {scope === 'user' && (
                      isExpired ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-[10px] font-extrabold text-amber-300">
                          <Lock className="w-3 h-3" />
                          7-Day Free Window Expired · ₦{recoveryFee.toLocaleString()}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-[10px] font-bold text-sky-300">
                          <Clock className="w-3 h-3" />
                          Free · {formatRemainingWindow(remainingMs)}
                        </span>
                      )
                    )}
                    {scope === 'admin' && (
                      <span className="text-sky-300 inline-flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        Agent: {rec.agentName}
                        {rec.agentEmail ? ` (${rec.agentEmail})` : ''}
                      </span>
                    )}
                  </div>

                  {/* Free / Paid Recovery Action Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">

                    <button
                      type="button"
                      disabled={isUnlockingThis || pdfBusyActionKey === `${rec.id}:slip`}
                      onClick={() => handleRequestAction(rec, 'slip', chosenSlipType)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-extrabold text-xs transition cursor-pointer disabled:opacity-60 ${
                        isExpired
                          ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                          : 'bg-emerald-400 hover:bg-emerald-300 text-slate-950'
                      }`}
                    >
                      {pdfBusyActionKey === `${rec.id}:slip` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isExpired ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : (
                        <Printer className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isExpired
                          ? `Pay ₦${recoveryFee.toLocaleString()} & View`
                          : hasOfficial
                            ? 'Recover / View Slip'
                            : 'Recover Official PDF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isUnlockingThis || pdfBusyActionKey === `${rec.id}:open`}
                      onClick={() => handleRequestAction(rec, 'open', chosenSlipType)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-cyan-200 font-bold text-xs transition cursor-pointer disabled:opacity-60"
                      title="Open / View PDF in New Tab"
                    >
                      {pdfBusyActionKey === `${rec.id}:open` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ExternalLink className="w-3.5 h-3.5" />
                      )}
                      <span>Open PDF</span>
                    </button>

                    <button
                      type="button"
                      disabled={isUnlockingThis || pdfBusyActionKey === `${rec.id}:pdf`}
                      onClick={() => handleRequestAction(rec, 'pdf', chosenSlipType)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-bold text-xs transition cursor-pointer disabled:opacity-60 ${
                        isExpired
                          ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-200'
                          : 'bg-sky-500/15 hover:bg-sky-500/25 border-sky-400/30 text-sky-200'
                      }`}
                    >
                      {pdfBusyActionKey === `${rec.id}:pdf` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isExpired
                          ? `Pay ₦${recoveryFee.toLocaleString()} · PDF`
                          : 'Download PDF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isUnlockingThis}
                      onClick={() => handleRequestAction(rec, 'thermal', chosenSlipType)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 font-semibold text-xs transition cursor-pointer disabled:opacity-60"
                      title="Open Receipt"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>Receipt</span>
                    </button>
                  </div>
                </div>

                {/* Inline Wallet Payment Confirmation Strip when > 7 Days Expired */}
                {isConfirmingThis && isExpired && (
                  <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5 text-xs">
                      <p className="font-extrabold text-amber-200 inline-flex items-center gap-1.5">
                        <Wallet className="w-4 h-4 text-amber-300" />
                        <span>
                          7-Day Free Window Ended — Deduct ₦{recoveryFee.toLocaleString()} from Wallet?
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-300">
                        Paying ₦{recoveryFee.toLocaleString()} from your wallet immediately unlocks &amp; downloads this slip and grants a fresh 7-day free access window.
                        {typeof walletBalance === 'number' && (
                          <span className="ml-1 text-sky-300 font-semibold">
                            (Wallet Balance: ₦{walletBalance.toLocaleString()})
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isUnlockingThis}
                        onClick={() =>
                          void handleConfirmPaidUnlock(rec, pendingUnlock.action, chosenSlipType)
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs cursor-pointer transition disabled:opacity-60"
                      >
                        {isUnlockingThis ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>Processing...</span>
                          </>
                        ) : (
                          <>
                            <Wallet className="w-3.5 h-3.5" />
                            <span>Pay ₦{recoveryFee.toLocaleString()} &amp; Unlock</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={isUnlockingThis}
                        onClick={() => {
                          setPendingUnlock(null);
                          setUnlockError(null);
                        }}
                        className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-300 font-bold text-xs cursor-pointer transition"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Wallet Error (e.g. Insufficient Balance) */}
                {rowUnlockErr && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/35 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                      <span>{rowUnlockErr.message}</span>
                    </div>
                    {rowUnlockErr.insufficient && onOpenFundWallet && (
                      <button
                        type="button"
                        onClick={onOpenFundWallet}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs cursor-pointer transition shrink-0"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>Fund Wallet</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Tap-to-Enlarge Verified Portrait Photo Preview Modal */}
      {previewPhoto && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewPhoto(null)}
          className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-[#0B1427] border border-emerald-400/35 p-4 shadow-2xl space-y-3 text-center"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
                Verified Portrait Photo
              </span>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                aria-label="Close photo preview"
                className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewPhoto.src}
              alt={previewPhoto.name}
              className="w-full max-h-80 object-contain rounded-2xl border border-white/15 bg-slate-950"
            />
            <div className="space-y-0.5">
              <p className="text-sm font-extrabold text-white uppercase">{previewPhoto.name}</p>
              <p className="text-xs font-mono text-cyan-300">{previewPhoto.identifier}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
