import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  Loader2,
  MessageSquare,
  Printer,
  Receipt,
  ShieldAlert,
  User as UserIcon,
} from 'lucide-react';
import {
  backfillVerificationPortraitClient,
  type CloudStoredDocumentRecord,
} from '../services/cloudStorage';
import {
  downloadStorageFile,
  isImageAttachment,
  isPdfAttachment,
  type ManualReviewRequestRecord,
  type ReviewRequestStatus,
} from '../services/adminControlService';
import {
  downloadVerifiedSlipPdf,
  openVerifiedSlipPdfInNewTab,
  type NinSlipType,
  type VerifiedIdentitySlipData,
} from './VerifiedSlipModal';
import {
  extractPortraitFromPdfUrl,
  normalizeVerifiedPhotoSrc,
} from '../utils/pdfPortraitExtractor';
import { download3XHubReceiptPdf } from '../utils/pdfActions';

interface PerServiceResultPanelProps {
  serviceId: string;
  serviceLabel: string;
  reviewRequests: ManualReviewRequestRecord[];
  verificationDocs: CloudStoredDocumentRecord[];
  onOpenVerifiedSlip: (slip: VerifiedIdentitySlipData, mode: 'slip' | 'thermal') => void;
}

const NIN_VERIFICATION_SERVICES = new Set([
  'nin',
  'phone',
  'demo',
  'personalization',
  'nin_validation',
  'ipe_clearance',
  'ipe_mod_clearance',
]);

const BVN_VERIFICATION_SERVICES = new Set(['bvn', 'bvn_retrieve', 'nuban_verify']);

function matchesVerificationService(serviceId: string, doc: CloudStoredDocumentRecord): boolean {
  const t = (doc.type || '').toUpperCase();
  const label = (doc.label || '').toLowerCase();
  const method = (doc.method || '').toLowerCase();

  if (serviceId === 'nin') {
    return t.startsWith('NIN_') || Boolean(doc.nin && !doc.bvn);
  }
  if (serviceId === 'phone') {
    return method === 'phone' || label.includes('phone');
  }
  if (serviceId === 'demo') {
    return method === 'demo' || label.includes('demo');
  }
  if (serviceId === 'personalization') {
    return method === 'tracking' || label.includes('personal');
  }
  if (serviceId === 'bvn' || serviceId === 'bvn_retrieve') {
    return t.startsWith('BVN_') || Boolean(doc.bvn);
  }
  if (NIN_VERIFICATION_SERVICES.has(serviceId)) {
    return t.startsWith('NIN_') || Boolean(doc.nin);
  }
  if (BVN_VERIFICATION_SERVICES.has(serviceId)) {
    return t.startsWith('BVN_') || Boolean(doc.bvn);
  }
  return false;
}

function matchesReviewService(serviceId: string, req: ManualReviewRequestRecord): boolean {
  const reqSvc = (req.serviceId || '').toLowerCase().trim();
  const svc = serviceId.toLowerCase().trim();
  if (reqSvc && reqSvc === svc) return true;

  const title = (req.serviceTitle || '').toLowerCase();
  const cat = (req.category || '').toUpperCase();
  if (svc === 'cac' && (cat === 'CAC_FILING' || (title.includes('cac') && !title.includes('annual') && !title.includes('mod')))) return true;
  if (svc === 'cac_annual_return' && title.includes('annual')) return true;
  if (svc === 'cac_modification' && title.includes('cac') && title.includes('mod')) return true;
  if (svc === 'nin_mod' && (cat === 'NIN_MODIFICATION' || (title.includes('nin') && title.includes('mod')))) return true;
  if (svc === 'bvn_mod' && (cat === 'BVN_MODIFICATION' || (title.includes('bvn') && title.includes('mod')))) return true;
  if (svc === 'bvn_onboard' && (cat === 'BVN_ENROLLMENT' || title.includes('onboard') || title.includes('licence') || title.includes('license'))) return true;
  if (svc === 'bvn_deletion' && title.includes('bvn') && title.includes('delet')) return true;
  if (svc === 'attestation' && title.includes('attestation')) return true;
  if (svc === 'newspaper_pub' && (title.includes('newspaper') || title.includes('publication'))) return true;
  if (svc === 'scuml_registration' && title.includes('scuml')) return true;
  if ((svc === 'tin_number' || svc === 'kyb_tin') && (title.includes('tin') || title.includes('tax'))) return true;
  if (svc === 'jamb_services' && title.includes('jamb')) return true;
  return false;
}

export function hasPerServiceResults(
  serviceId: string,
  reviewRequests: ManualReviewRequestRecord[],
  verificationDocs: CloudStoredDocumentRecord[]
): boolean {
  return (
    reviewRequests.some((r) => matchesReviewService(serviceId, r)) ||
    verificationDocs.some((d) => matchesVerificationService(serviceId, d))
  );
}

function normalizeSlipType(raw?: string): NinSlipType {
  if (
    raw === 'information_slip' ||
    raw === 'basic_slip' ||
    raw === 'regular_slip' ||
    raw === 'standard_slip' ||
    raw === 'premium_slip' ||
    raw === 'vnin_slip'
  ) {
    return raw;
  }
  return 'premium_slip';
}

function buildSlipFromDoc(doc: CloudStoredDocumentRecord): VerifiedIdentitySlipData {
  const isBvn =
    (doc.type || '').toUpperCase().startsWith('BVN') || (Boolean(doc.bvn) && !doc.nin);
  const nameParts = (doc.fullName || '').trim().split(/\s+/).filter(Boolean);
  const firstName = doc.firstName || nameParts[0] || '';
  const lastName = doc.lastName || (nameParts.length > 1 ? nameParts[nameParts.length - 1] : '');
  const middleName =
    doc.middleName || (nameParts.length > 2 ? nameParts.slice(1, -1).join(' ') : '');
  const idVal = doc.nin || doc.bvn || doc.reference;

  return {
    identityType: isBvn ? 'bvn' : 'nin',
    reference: doc.reference,
    maskedValue: idVal,
    slipType: normalizeSlipType(doc.slipType),
    slipLabel: doc.label || (isBvn ? 'BVN Verified Slip' : 'NIN Verified Slip'),
    method: doc.method || (isBvn ? 'bvn' : 'nin'),
    fee: 0,
    verifiedAt: doc.createdAt || 'Saved Record',
    agentName: '3X Hub Cloud Archive',
    recovered: true,
    nin: doc.nin || null,
    bvn: doc.bvn || null,
    trackingId: doc.trackingId || doc.reference,
    firstName,
    lastName,
    middleName,
    fullName: doc.fullName || doc.label || 'Verified Subject',
    dateOfBirth: doc.dateOfBirth || null,
    gender: doc.gender || null,
    phoneNumber: doc.phoneNumber || null,
    address: doc.address || null,
    stateOfOrigin: doc.stateOfOrigin || null,
    residenceLga: doc.residenceLga || null,
    photo: doc.photoDownloadURL || null,
    pdfUrl: doc.downloadURL || null,
    downloadURL: doc.downloadURL || null,
  };
}

function statusPillClass(status: ReviewRequestStatus): string {
  if (status === 'Completed / Released') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35';
  }
  if (status === 'Rejected') {
    return 'bg-rose-500/15 text-rose-300 border-rose-400/35';
  }
  if (status === 'Action Required') {
    return 'bg-amber-500/15 text-amber-300 border-amber-400/35';
  }
  if (status === 'In Progress') {
    return 'bg-sky-500/15 text-sky-300 border-sky-400/35';
  }
  return 'bg-purple-500/15 text-purple-300 border-purple-400/35';
}

function ManualReviewResultCard({ req }: { req: ManualReviewRequestRecord }) {
  const [downloading, setDownloading] = useState(false);
  const [showPdfPreview, setShowPdfPreview] = useState(false);

  const hasResult = Boolean(req.resultDownloadURL);
  const resultIsImage =
    hasResult && isImageAttachment(req.resultFileName || req.resultDownloadURL);
  const resultIsPdf =
    hasResult && isPdfAttachment(req.resultFileName || req.resultDownloadURL);

  const handleDownload = async () => {
    if (!req.resultDownloadURL) return;
    setDownloading(true);
    try {
      await downloadStorageFile(
        req.resultDownloadURL,
        req.resultFileName || `${req.reference}_result.pdf`
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="p-3.5 rounded-2xl bg-[#070D1B]/90 border border-white/10 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[11px] font-bold text-sky-300">{req.reference}</span>
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${statusPillClass(req.status)}`}
        >
          {req.status === 'Completed / Released' ? (
            <CheckCircle2 className="w-3 h-3" />
          ) : req.status === 'Rejected' || req.status === 'Action Required' ? (
            <ShieldAlert className="w-3 h-3" />
          ) : (
            <Clock className="w-3 h-3" />
          )}
          {req.status}
        </span>
      </div>

      <div className="space-y-0.5">
        <p className="text-xs font-bold text-white">{req.serviceTitle}</p>
        {req.targetIdentity && (
          <p className="text-[11px] font-mono text-emerald-300 truncate">{req.targetIdentity}</p>
        )}
        <p className="text-[10px] text-slate-400">{req.createdAtLabel}</p>
      </div>

      {req.adminComment && (
        <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-400/25 flex items-start gap-2">
          <MessageSquare className="w-3.5 h-3.5 text-sky-300 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-sky-300">
              Admin Note
            </p>
            <p className="text-xs text-slate-100 leading-relaxed break-words">
              {req.adminComment}
            </p>
          </div>
        </div>
      )}

      {req.attachments && req.attachments.length > 0 && (
        <div className="pt-1 space-y-1.5">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Uploaded Files ({req.attachments.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {req.attachments.map((att, idx) => (
              <a
                key={`${req.requestId}_att_${idx}`}
                href={att.downloadURL || '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-[10px] font-semibold text-sky-200 inline-flex items-center gap-1 transition"
              >
                <FileText className="w-3 h-3 text-amber-300 shrink-0" />
                <span className="truncate max-w-[140px]">{att.label || att.fileName}</span>
              </a>
            ))}
          </div>
        </div>
      )}

      {hasResult && (
        <div className="space-y-2 pt-1">
          {resultIsImage && (
            <a
              href={req.resultDownloadURL}
              target="_blank"
              rel="noopener noreferrer"
              className="block rounded-xl overflow-hidden border border-emerald-400/30 bg-slate-950"
            >
              <img
                src={req.resultDownloadURL}
                alt={req.resultFileName || 'Released document'}
                className="w-full max-h-52 object-contain"
              />
            </a>
          )}

          {resultIsPdf && showPdfPreview && (
            <iframe
              src={req.resultDownloadURL}
              title={req.resultFileName || 'Released PDF result'}
              className="w-full h-64 rounded-xl border border-emerald-400/30 bg-white"
            />
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={downloading}
              onClick={handleDownload}
              className="glow-btn flex-1 py-2 px-3 rounded-xl text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span className="truncate">
                Download{req.resultFileName ? ` (${req.resultFileName})` : ' Result'}
              </span>
            </button>

            {resultIsPdf && (
              <button
                type="button"
                onClick={() => setShowPdfPreview((prev) => !prev)}
                className="py-2 px-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-slate-100 font-bold text-xs inline-flex items-center gap-1 transition cursor-pointer"
                title="Preview PDF inline"
              >
                <Eye className="w-3.5 h-3.5 text-sky-300" />
                {showPdfPreview ? 'Hide' : 'Preview'}
              </button>
            )}

            <a
              href={req.resultDownloadURL}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in New Tab"
              className="py-2 px-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-slate-100 font-bold text-xs inline-flex items-center gap-1 transition"
            >
              <ExternalLink className="w-3.5 h-3.5 text-emerald-300" />
            </a>

            <button
              type="button"
              onClick={() =>
                void download3XHubReceiptPdf({
                  reference: req.reference || req.requestId,
                  serviceName: req.serviceTitle || '3XHUB Service',
                  amount: Number(req.fee || 0),
                  statusLabel: req.status,
                  dateLabel:
                    req.updatedAtMs || req.createdAtMs
                      ? new Date(req.updatedAtMs || req.createdAtMs).toLocaleString()
                      : undefined,
                  customerName: req.userName || undefined,
                  message: req.adminComment || undefined,
                  details: [
                    { label: 'Submission ID', value: req.reference || req.requestId },
                    { label: 'Payment', value: req.paymentStatus || 'PAID' },
                  ],
                })
              }
              title="Download 3XHUB Receipt PDF"
              className="py-2 px-2.5 rounded-xl bg-white/[0.07] hover:bg-sky-500/20 border border-white/15 hover:border-sky-400/35 text-slate-100 font-bold text-xs inline-flex items-center gap-1 transition cursor-pointer"
            >
              <Receipt className="w-3.5 h-3.5 text-sky-300" />
              Receipt
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function UserManualSubmissionsPanel({
  reviewRequests,
}: {
  reviewRequests: ManualReviewRequestRecord[];
}) {
  if (reviewRequests.length === 0) return null;

  return (
    <div className="bg-[#0D1629] rounded-3xl p-5 sm:p-6 shadow-[0_12px_36px_rgba(2,6,23,0.5)] border border-white/[0.08] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
            <FileCheck2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              Manual Service Submissions &amp; Released Documents
            </h2>
            <p className="text-xs text-slate-400">
              Live status, Admin comments, and completed PDF/image downloads for your NIN, BVN, CAC, TIN, Attestation &amp; Newspaper requests.
            </p>
          </div>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-bold">
          {reviewRequests.length} {reviewRequests.length === 1 ? 'request' : 'requests'}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {reviewRequests.map((req) => (
          <ManualReviewResultCard key={req.requestId} req={req} />
        ))}
      </div>
    </div>
  );
}

export default function PerServiceResultPanel({
  serviceId,
  serviceLabel,
  reviewRequests,
  verificationDocs,
  onOpenVerifiedSlip,
}: PerServiceResultPanelProps) {
  const matchingReviews = useMemo(
    () => reviewRequests.filter((r) => matchesReviewService(serviceId, r)).slice(0, 8),
    [reviewRequests, serviceId]
  );

  const matchingVerifications = useMemo(
    () => verificationDocs.filter((d) => matchesVerificationService(serviceId, d)).slice(0, 8),
    [verificationDocs, serviceId]
  );

  const [hydratedPhotos, setHydratedPhotos] = useState<Record<string, string>>({});
  const [busyDocKey, setBusyDocKey] = useState<string | null>(null);
  const scannedRefs = useRef<Set<string>>(new Set());

  useEffect(() => {
    const candidates = matchingVerifications
      .filter((doc) => !doc.photoDownloadURL && doc.downloadURL && !scannedRefs.current.has(doc.docId))
      .slice(0, 4);
    if (candidates.length === 0) return;

    let cancelled = false;
    candidates.forEach((d) => scannedRefs.current.add(d.docId));

    void (async () => {
      for (const doc of candidates) {
        if (cancelled || !doc.downloadURL) break;
        try {
          const extracted = await extractPortraitFromPdfUrl(doc.downloadURL);
          if (!cancelled && extracted.photoDataUrl) {
            setHydratedPhotos((prev) => ({ ...prev, [doc.docId]: extracted.photoDataUrl! }));
            const bf = await backfillVerificationPortraitClient({
              docId: doc.docId,
              userId: doc.userId,
              reference: doc.reference,
              photoDataUrl: extracted.photoDataUrl,
              dateOfBirth: extracted.dateOfBirth || undefined,
              gender: extracted.gender || undefined,
              phoneNumber: extracted.phoneNumber || undefined,
            });
            if (!cancelled && bf.photoDownloadURL) {
              setHydratedPhotos((prev) => ({ ...prev, [doc.docId]: bf.photoDownloadURL }));
            }
          }
        } catch {
          // Non-fatal
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [matchingVerifications]);

  if (matchingReviews.length === 0 && matchingVerifications.length === 0) {
    return null;
  }

  return (
    <div className="w-full space-y-3 max-h-[470px] overflow-y-auto pr-1">
      <div className="flex items-center justify-between gap-2 pb-1 border-b border-white/[0.08]">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-emerald-300">
          <FileCheck2 className="w-3.5 h-3.5" />
          {serviceLabel} · Live Results
        </span>
        <span className="text-[10px] font-semibold text-slate-400">
          {matchingReviews.length + matchingVerifications.length} saved
        </span>
      </div>

      {/* Live Manual Review Requests (CAC / NIN Mod / BVN Mod / TIN / Attestation / Newspaper) */}
      {matchingReviews.map((req) => (
        <ManualReviewResultCard key={req.requestId} req={req} />
      ))}

      {/* Saved Verified Identity Slips with Original Portrait Photo & Reliable Open/Download PDF */}
      {matchingVerifications.map((doc) => {
        const photoSrc = normalizeVerifiedPhotoSrc(doc.photoDownloadURL || hydratedPhotos[doc.docId]);
        const slip: VerifiedIdentitySlipData = {
          ...buildSlipFromDoc(doc),
          photo: photoSrc,
        };
        const identityNum = doc.nin || doc.bvn || doc.reference;
        const isDownloading = busyDocKey === `${doc.docId}:dl`;
        const isOpening = busyDocKey === `${doc.docId}:open`;
        return (
          <div
            key={doc.docId}
            className="p-3.5 rounded-2xl bg-[#070D1B]/90 border border-emerald-400/20 space-y-2.5"
          >
            <div className="flex items-center gap-3">
              {photoSrc ? (
                <img
                  src={photoSrc}
                  alt={doc.fullName || 'Verified portrait'}
                  className="w-12 h-14 rounded-xl object-cover object-top border border-emerald-400/35 shrink-0 bg-slate-900"
                />
              ) : (
                <div className="w-12 h-14 rounded-xl bg-emerald-500/10 border border-emerald-400/25 text-emerald-300 flex items-center justify-center shrink-0">
                  <UserIcon className="w-5 h-5" />
                </div>
              )}

              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-extrabold text-white truncate">
                  {doc.fullName || doc.label || 'Verified Record'}
                </p>
                <p className="text-[11px] font-mono text-emerald-300 truncate">{identityNum}</p>
                <p className="text-[10px] text-slate-400 truncate">
                  {doc.slipType ? `${doc.slipType.replace(/_/g, ' ').toUpperCase()} · ` : ''}
                  {doc.createdAt || 'Saved in Cloud'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => onOpenVerifiedSlip(slip, 'slip')}
                className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-200 text-[11px] font-bold cursor-pointer transition"
              >
                <Printer className="w-3.5 h-3.5" />
                View Slip
              </button>
              <button
                type="button"
                disabled={isOpening}
                onClick={async () => {
                  setBusyDocKey(`${doc.docId}:open`);
                  await openVerifiedSlipPdfInNewTab(slip);
                  setBusyDocKey(null);
                }}
                className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/30 text-cyan-200 text-[11px] font-bold cursor-pointer transition disabled:opacity-50"
              >
                {isOpening ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
                Open PDF
              </button>
              <button
                type="button"
                disabled={isDownloading}
                onClick={async () => {
                  setBusyDocKey(`${doc.docId}:dl`);
                  await downloadVerifiedSlipPdf(slip);
                  setBusyDocKey(null);
                }}
                className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/30 text-sky-200 text-[11px] font-bold cursor-pointer transition disabled:opacity-50"
              >
                {isDownloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                PDF
              </button>
              <button
                type="button"
                onClick={() => onOpenVerifiedSlip(slip, 'thermal')}
                className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 text-[11px] font-bold cursor-pointer transition"
              >
                <Receipt className="w-3.5 h-3.5" />
                Receipt
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
