import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Home,
  Loader2,
  Receipt,
  RotateCcw,
  X,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  base64ToPdfBytes,
  build3XHubFilename,
  download3XHubReceiptPdf,
  fetchRemotePdfBlob,
  open3XHubReceiptPdfInNewTab,
  openPdfUrlOrBlobInNewTab,
  stripVerifyPlatformFromPdfBytes,
  stripVerifyPlatformText,
  triggerPdfBlobDownload,
} from '../utils/pdfActions';
import { normalizeVerifiedPhotoSrc } from '../utils/pdfPortraitExtractor';

export type SuccessModalTheme =
  | 'emerald'
  | 'sky'
  | 'indigo'
  | 'amber'
  | 'orange'
  | 'purple'
  | 'rose'
  | 'teal'
  | 'cyan';

export interface SuccessDetailItem {
  label: string;
  value: string;
}

export interface TransactionSuccessPayload {
  title?: string;
  message: string;
  reference?: string;
  amount?: number;
  serviceId?: string;
  serviceName?: string;
  theme?: SuccessModalTheme;
  statusLabel?: string;
  dateLabel?: string;
  photoUrl?: string | null;
  recordId?: string | null;
  pdfUrl?: string | null;
  pdfBase64?: string | null;
  pdfFilename?: string | null;
  details?: SuccessDetailItem[];
  isManualOrder?: boolean;
  primaryButtonLabel?: string;
  secondaryButtonLabel?: string;
  backToHomeLabel?: string;
  onPrimaryAction?: () => void;
  onSecondaryAction?: () => void;
  onBackToHome?: () => void;
}

export interface TransactionSuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message: string;
  reference?: string;
  amount?: number;
  serviceId?: string;
  serviceName?: string;
  theme?: SuccessModalTheme;
  statusLabel?: string;
  dateLabel?: string;
  photoUrl?: string | null;
  recordId?: string | null;
  pdfUrl?: string | null;
  pdfBase64?: string | null;
  pdfFilename?: string | null;
  details?: SuccessDetailItem[];
  isManualOrder?: boolean;
  customerName?: string;
  authSessionToken?: string | null;
  primaryButtonLabel?: string;
  secondaryButtonLabel?: string;
  backToHomeLabel?: string;
  onPrimaryAction?: () => void;
  onSecondaryAction?: () => void;
  onBackToHome: () => void;
}

interface ThemePalette {
  accentHex: string;
  borderClass: string;
  topGlowClass: string;
  primaryBtnClass: string;
  pdfBtnClass: string;
  focusRingClass: string;
}

const THEME_PALETTES: Record<SuccessModalTheme, ThemePalette> = {
  sky: {
    accentHex: '#38BDF8',
    borderClass: 'border-sky-400/25',
    topGlowClass: 'from-sky-500/18 via-emerald-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-sky-400 to-cyan-400 hover:from-sky-300 hover:to-cyan-300 text-slate-950 shadow-[0_10px_24px_rgba(56,189,248,0.32)]',
    pdfBtnClass:
      'bg-sky-500/12 hover:bg-sky-500/22 border-sky-400/30 text-sky-200',
    focusRingClass: 'focus-visible:ring-sky-400',
  },
  emerald: {
    accentHex: '#10B981',
    borderClass: 'border-emerald-400/25',
    topGlowClass: 'from-emerald-500/18 via-teal-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950 shadow-[0_10px_24px_rgba(16,185,129,0.32)]',
    pdfBtnClass:
      'bg-emerald-500/12 hover:bg-emerald-500/22 border-emerald-400/30 text-emerald-200',
    focusRingClass: 'focus-visible:ring-emerald-400',
  },
  indigo: {
    accentHex: '#6366F1',
    borderClass: 'border-indigo-400/25',
    topGlowClass: 'from-indigo-500/18 via-sky-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-indigo-400 to-sky-400 hover:from-indigo-300 hover:to-sky-300 text-slate-950 shadow-[0_10px_24px_rgba(99,102,241,0.32)]',
    pdfBtnClass:
      'bg-indigo-500/12 hover:bg-indigo-500/22 border-indigo-400/30 text-indigo-200',
    focusRingClass: 'focus-visible:ring-indigo-400',
  },
  amber: {
    accentHex: '#F59E0B',
    borderClass: 'border-amber-400/25',
    topGlowClass: 'from-amber-500/18 via-emerald-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-amber-400 to-yellow-400 hover:from-amber-300 hover:to-yellow-300 text-slate-950 shadow-[0_10px_24px_rgba(245,158,11,0.3)]',
    pdfBtnClass:
      'bg-amber-500/12 hover:bg-amber-500/22 border-amber-400/30 text-amber-200',
    focusRingClass: 'focus-visible:ring-amber-400',
  },
  orange: {
    accentHex: '#F97316',
    borderClass: 'border-orange-400/25',
    topGlowClass: 'from-orange-500/18 via-amber-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-orange-400 to-amber-400 hover:from-orange-300 hover:to-amber-300 text-slate-950 shadow-[0_10px_24px_rgba(249,115,22,0.3)]',
    pdfBtnClass:
      'bg-orange-500/12 hover:bg-orange-500/22 border-orange-400/30 text-orange-200',
    focusRingClass: 'focus-visible:ring-orange-400',
  },
  purple: {
    accentHex: '#A855F7',
    borderClass: 'border-purple-400/25',
    topGlowClass: 'from-purple-500/18 via-indigo-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-purple-400 to-indigo-400 hover:from-purple-300 hover:to-indigo-300 text-slate-950 shadow-[0_10px_24px_rgba(168,85,247,0.3)]',
    pdfBtnClass:
      'bg-purple-500/12 hover:bg-purple-500/22 border-purple-400/30 text-purple-200',
    focusRingClass: 'focus-visible:ring-purple-400',
  },
  rose: {
    accentHex: '#F43F5E',
    borderClass: 'border-rose-400/25',
    topGlowClass: 'from-rose-500/18 via-pink-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-rose-400 to-pink-400 hover:from-rose-300 hover:to-pink-300 text-slate-950 shadow-[0_10px_24px_rgba(244,63,94,0.3)]',
    pdfBtnClass:
      'bg-rose-500/12 hover:bg-rose-500/22 border-rose-400/30 text-rose-200',
    focusRingClass: 'focus-visible:ring-rose-400',
  },
  teal: {
    accentHex: '#14B8A6',
    borderClass: 'border-teal-400/25',
    topGlowClass: 'from-teal-500/18 via-emerald-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-teal-400 to-emerald-400 hover:from-teal-300 hover:to-emerald-300 text-slate-950 shadow-[0_10px_24px_rgba(20,184,166,0.3)]',
    pdfBtnClass:
      'bg-teal-500/12 hover:bg-teal-500/22 border-teal-400/30 text-teal-200',
    focusRingClass: 'focus-visible:ring-teal-400',
  },
  cyan: {
    accentHex: '#06B6D4',
    borderClass: 'border-cyan-400/25',
    topGlowClass: 'from-cyan-500/18 via-sky-500/8 to-transparent',
    primaryBtnClass:
      'bg-gradient-to-r from-cyan-400 to-sky-400 hover:from-cyan-300 hover:to-sky-300 text-slate-950 shadow-[0_10px_24px_rgba(6,182,212,0.3)]',
    pdfBtnClass:
      'bg-cyan-500/12 hover:bg-cyan-500/22 border-cyan-400/30 text-cyan-200',
    focusRingClass: 'focus-visible:ring-cyan-400',
  },
};

export function resolveThemeForService(
  serviceId?: string,
  explicitTheme?: SuccessModalTheme
): SuccessModalTheme {
  if (explicitTheme) return explicitTheme;
  const id = String(serviceId || '').toLowerCase();
  if (id.includes('bvn') || id.includes('bank') || id.includes('nuban')) return 'indigo';
  if (id.includes('buy_data') || id === 'data' || id.includes('isp') || id.includes('tin') || id.includes('vehicle')) {
    return 'sky';
  }
  if (id.includes('exam') || id.includes('education') || id.includes('betting')) return 'orange';
  if (id.includes('electricity') || id.includes('cable') || id.includes('meter') || id.includes('recharge')) {
    return 'amber';
  }
  if (id.includes('personal') || id.includes('cac') || id.includes('marketing') || id.includes('social')) {
    return 'purple';
  }
  if (id.includes('validation') || id.includes('ipe') || id.includes('attestation')) return 'teal';
  if (id.includes('mod') || id.includes('newspaper') || id.includes('delink') || id.includes('crm')) {
    return 'rose';
  }
  if (id.includes('sms') || id.includes('demo') || id.includes('phone')) return 'cyan';
  if (id.includes('nin') || id.includes('airtime') || id.includes('wallet') || id.includes('funding')) {
    return 'emerald';
  }
  return 'sky';
}

export default function TransactionSuccessModal({
  isOpen,
  onClose,
  title,
  message,
  reference,
  amount,
  serviceId,
  serviceName,
  theme,
  statusLabel,
  dateLabel,
  photoUrl,
  recordId,
  pdfUrl,
  pdfBase64,
  pdfFilename,
  details,
  isManualOrder,
  customerName,
  authSessionToken,
  primaryButtonLabel = 'View Receipt',
  secondaryButtonLabel,
  backToHomeLabel = 'Back to Home',
  onPrimaryAction,
  onSecondaryAction,
  onBackToHome,
}: TransactionSuccessModalProps) {
  const [copiedRef, setCopiedRef] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  if (!isOpen) return null;

  const activeTheme = resolveThemeForService(serviceId, theme);
  const palette = THEME_PALETTES[activeTheme];
  const resolvedTitle =
    stripVerifyPlatformText(title) ||
    (isManualOrder ? 'Order Submitted Successfully!' : 'Transaction Successful!');
  const cleanMessage =
    stripVerifyPlatformText(message) || 'Your 3XHUB request was completed successfully.';
  const cleanServiceName = stripVerifyPlatformText(serviceName || '') || '3XHUB Service';
  const cleanRef = reference || `3XH-${Date.now()}`;
  const cleanPhotoSrc = normalizeVerifiedPhotoSrc(photoUrl);
  const hasDocumentPdf = Boolean(pdfBase64 || pdfUrl);
  const cleanDetails = (details || [])
    .map((item) => ({
      label: stripVerifyPlatformText(item.label),
      value: stripVerifyPlatformText(item.value),
    }))
    .filter((item) => item.label && item.value);

  const resolvedSecondaryLabel =
    secondaryButtonLabel || (isManualOrder ? 'New Request' : 'Buy Again');

  const resolvedPdfFilename = (() => {
    if (pdfFilename) return stripVerifyPlatformText(pdfFilename);
    const id = String(serviceId || '').toLowerCase();
    if (id.includes('nin')) return build3XHubFilename('nin', cleanRef);
    if (id.includes('bvn')) return build3XHubFilename('bvn', cleanRef);
    return build3XHubFilename('document', cleanRef);
  })();

  const handleCopyReference = async () => {
    try {
      await navigator.clipboard.writeText(cleanRef);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  const resolveDocumentBlob = async (): Promise<Blob | null> => {
    if (pdfBase64) {
      const rawBytes = base64ToPdfBytes(pdfBase64);
      if (rawBytes) {
        const { blob } = await stripVerifyPlatformFromPdfBytes(rawBytes);
        return blob;
      }
    }
    if (pdfUrl) {
      const remoteBlob = await fetchRemotePdfBlob(pdfUrl, authSessionToken);
      if (remoteBlob) {
        const bytes = new Uint8Array(await remoteBlob.arrayBuffer());
        const { blob } = await stripVerifyPlatformFromPdfBytes(bytes);
        return blob;
      }
    }
    const candidateId = String(recordId || reference || '').trim();
    if (candidateId && /^[a-zA-Z0-9_.\-]+$/.test(candidateId)) {
      try {
        const res = await apiFetch(
          `/api/identity/records/${encodeURIComponent(candidateId)}/pdf`,
          {
            method: 'GET',
            tokenOverride: authSessionToken ?? undefined,
          }
        );
        if (res.ok && (res.headers.get('content-type') || '').toLowerCase().includes('pdf')) {
          const buf = await res.arrayBuffer();
          if (buf.byteLength >= 100) {
            const { blob } = await stripVerifyPlatformFromPdfBytes(new Uint8Array(buf));
            return blob;
          }
        }
      } catch {
        // non-fatal fallback
      }
    }
    return null;
  };

  const handleOpenDocumentPdf = async () => {
    setBusyAction('open_pdf');
    setActionFeedback(null);
    try {
      const blob = await resolveDocumentBlob();
      if (blob) {
        openPdfUrlOrBlobInNewTab(blob);
      } else if (pdfUrl) {
        openPdfUrlOrBlobInNewTab(pdfUrl);
      } else {
        setActionFeedback('Document is still being prepared. Check History shortly.');
      }
    } catch {
      setActionFeedback('Could not open PDF right now. Try Download PDF.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadDocumentPdf = async () => {
    setBusyAction('download_pdf');
    setActionFeedback(null);
    try {
      const blob = await resolveDocumentBlob();
      if (blob) {
        triggerPdfBlobDownload(blob, resolvedPdfFilename);
        setActionFeedback(`Saved ${resolvedPdfFilename}`);
      } else {
        setActionFeedback('PDF is not ready yet. Check History or try again.');
      }
    } catch {
      setActionFeedback('Could not download PDF right now.');
    } finally {
      setBusyAction(null);
    }
  };

  const receiptParams = {
    reference: cleanRef,
    serviceName: cleanServiceName,
    statusLabel: statusLabel || (isManualOrder ? 'Submitted' : 'Successful'),
    amount,
    dateLabel: dateLabel || new Date().toLocaleString(),
    message: cleanMessage,
    customerName,
    accentHex: palette.accentHex,
    photoUrl: cleanPhotoSrc,
    details: cleanDetails,
  };

  const handleDownloadReceiptPdf = async () => {
    setBusyAction('download_receipt');
    setActionFeedback(null);
    try {
      const fileName = await download3XHubReceiptPdf(receiptParams);
      setActionFeedback(`Receipt saved (${fileName})`);
    } catch {
      setActionFeedback('Unable to generate 3XHUB receipt right now.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrimaryClick = async () => {
    if (onPrimaryAction) {
      onPrimaryAction();
      return;
    }
    setBusyAction('view_receipt');
    setActionFeedback(null);
    try {
      await open3XHubReceiptPdfInNewTab(receiptParams);
    } catch {
      try {
        const fileName = await download3XHubReceiptPdf(receiptParams);
        setActionFeedback(`Receipt saved (${fileName})`);
      } catch {
        setActionFeedback('Unable to open receipt right now.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleSecondaryClick = () => {
    if (onSecondaryAction) {
      onSecondaryAction();
    } else {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center sm:p-4 bg-black/45 backdrop-blur-sm animate-success-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-success-modal-title"
      onClick={onClose}
    >
      <div
        className={`relative w-full sm:max-w-[440px] max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#0B1224] border-t sm:border ${palette.borderClass} shadow-[0_-14px_46px_rgba(2,6,23,0.75)] sm:shadow-[0_28px_80px_rgba(2,6,23,0.88)] px-5 pt-3 pb-6 sm:px-7 sm:pt-7 sm:pb-7 animate-success-sheet`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Subtle Page-Matched Top Ambient Tint */}
        <div
          className={`pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b ${palette.topGlowClass} rounded-t-3xl`}
          aria-hidden="true"
        />

        {/* Mobile Bottom-Sheet Drag Handle Bar */}
        <div
          className="relative z-10 w-11 h-1.5 rounded-full bg-white/20 mx-auto mb-4 sm:hidden"
          aria-hidden="true"
        />

        {/* Subtle Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close success modal"
          className="absolute top-3.5 right-3.5 z-20 w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.14] text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Rich Animated Circular Green Checkmark Badge */}
        <div className="relative z-10 flex flex-col items-center text-center pt-1">
          <div className="relative w-24 h-24 flex items-center justify-center mb-4">
            {/* Continuous Concentric Ripple Pulses */}
            <span
              className="absolute inset-0 rounded-full border-2 border-emerald-400/45 bg-emerald-500/10 animate-success-ripple"
              aria-hidden="true"
            />
            <span
              className="absolute inset-0 rounded-full border-2 border-emerald-400/35 animate-success-ripple-delayed"
              aria-hidden="true"
            />

            {/* Soft Outer Concentric Halo */}
            <div className="relative w-[86px] h-[86px] rounded-full border-2 border-emerald-400/35 bg-emerald-500/12 flex items-center justify-center shadow-[0_0_28px_rgba(16,185,129,0.22)]">
              {/* Pop-In Vibrant Green Circle */}
              <div className="w-[68px] h-[68px] rounded-full bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-600 flex items-center justify-center shadow-[0_10px_24px_rgba(16,185,129,0.45)] animate-success-pop">
                {/* Self-Drawing Crisp White SVG Checkmark */}
                <svg
                  viewBox="0 0 32 32"
                  fill="none"
                  className="w-9 h-9 text-white"
                  aria-hidden="true"
                >
                  <path
                    d="M7.5 16.5L13.2 22.2L24.5 10.5"
                    stroke="currentColor"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="animate-success-check"
                  />
                </svg>
              </div>
            </div>
          </div>

          {/* Crisp Green Heading */}
          <h2
            id="tx-success-modal-title"
            className="text-[22px] sm:text-2xl font-extrabold text-emerald-400 tracking-tight leading-snug"
          >
            {resolvedTitle}
          </h2>

          {/* Concise Branded Summary Sentence */}
          <p className="mt-2 text-sm sm:text-[15px] text-slate-300 leading-relaxed max-w-[340px]">
            {cleanMessage}
          </p>

          {/* Clean Unboxed Metadata Line (Amount · Reference · Copy) */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-slate-400">
            {typeof amount === 'number' && amount > 0 && (
              <>
                <span className="font-bold text-slate-100 tabular-nums">
                  ₦{amount.toLocaleString()}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="font-mono text-slate-300">Ref: {cleanRef}</span>
            <button
              type="button"
              onClick={handleCopyReference}
              className="inline-flex items-center gap-1 text-sky-300 hover:text-sky-200 font-semibold transition cursor-pointer"
              title="Copy reference"
            >
              {copiedRef ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span className="text-emerald-400">Copied</span>
                </>
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          </div>

          {/* Optional Verified Photo + Compact Details (Meter Token, PINs, Serials, Customer) */}
          {(cleanPhotoSrc || cleanDetails.length > 0) && (
            <div className="mt-4 w-full rounded-2xl bg-white/[0.04] border border-white/[0.08] p-3 text-left space-y-2">
              {cleanPhotoSrc && (
                <div className="flex items-center gap-3 pb-2 border-b border-white/[0.07]">
                  <img
                    src={cleanPhotoSrc}
                    alt="Verified Portrait"
                    className="w-11 h-11 rounded-xl object-cover border border-white/15 shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-100 truncate">
                      {cleanServiceName}
                    </p>
                    <p className="text-[11px] text-emerald-300 font-medium">
                      Verified via 3XHUB
                    </p>
                  </div>
                </div>
              )}

              {cleanDetails.length > 0 && (
                <div className="space-y-1.5">
                  {cleanDetails.slice(0, 6).map((row, idx) => (
                    <div
                      key={`${row.label}-${idx}`}
                      className="flex items-start justify-between gap-3 text-xs"
                    >
                      <span className="text-slate-400 shrink-0">{row.label}</span>
                      <span className="text-slate-100 font-semibold text-right break-all">
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Slip / Verification Document PDF Actions (when returned by NIN/BVN/etc.) */}
          {hasDocumentPdf && (
            <div className="mt-3.5 w-full grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleOpenDocumentPdf}
                disabled={busyAction !== null}
                className={`py-2.5 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${palette.pdfBtnClass}`}
              >
                {busyAction === 'open_pdf' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
                <span>Open PDF</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadDocumentPdf}
                disabled={busyAction !== null}
                className={`py-2.5 px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60 ${palette.pdfBtnClass}`}
              >
                {busyAction === 'download_pdf' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Download PDF</span>
              </button>
            </div>
          )}

          {actionFeedback && (
            <p className="mt-2.5 text-xs text-emerald-300 font-medium">{actionFeedback}</p>
          )}

          {/* Reference Button Layout: Top 2 Side-by-Side + Bottom Full-Width */}
          <div className="mt-5 w-full space-y-2.5">
            <div className="grid grid-cols-2 gap-3">
              {/* Primary Action — Dynamic Active Website/Page Theme Color */}
              <button
                type="button"
                onClick={handlePrimaryClick}
                disabled={busyAction !== null}
                className={`w-full min-h-[46px] py-3 px-4 rounded-2xl font-bold text-sm inline-flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B1224] ${palette.primaryBtnClass} ${palette.focusRingClass}`}
              >
                {busyAction === 'view_receipt' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : hasDocumentPdf ? (
                  <FileText className="w-4 h-4" />
                ) : (
                  <Receipt className="w-4 h-4" />
                )}
                <span className="truncate">{primaryButtonLabel}</span>
              </button>

              {/* Secondary Action — Clean Subtle Surface */}
              <button
                type="button"
                onClick={handleSecondaryClick}
                className="w-full min-h-[46px] py-3 px-4 rounded-2xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-slate-100 font-bold text-sm inline-flex items-center justify-center gap-1.5 transition active:scale-[0.98] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                <RotateCcw className="w-4 h-4 text-slate-300" />
                <span className="truncate">{resolvedSecondaryLabel}</span>
              </button>
            </div>

            {/* Full-Width Bottom Button — Back to Home */}
            <button
              type="button"
              onClick={onBackToHome}
              className="w-full min-h-[46px] py-3 px-4 rounded-2xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/10 text-slate-200 font-bold text-sm inline-flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
            >
              <Home className="w-4 h-4 text-slate-400" />
              <span>{backToHomeLabel}</span>
            </button>

            {/* Quick 3XHUB Receipt PDF Link when primary action opens a custom view */}
            {onPrimaryAction && (
              <button
                type="button"
                onClick={handleDownloadReceiptPdf}
                disabled={busyAction !== null}
                className="w-full pt-1 text-xs font-semibold text-slate-400 hover:text-slate-200 inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
              >
                {busyAction === 'download_receipt' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Download 3XHUB Receipt PDF</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
