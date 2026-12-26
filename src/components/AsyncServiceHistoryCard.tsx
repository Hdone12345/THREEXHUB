import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Download,
  Fingerprint,
  Info,
  Printer,
  RefreshCw,
  UserCog,
} from 'lucide-react';

export interface AsyncServiceJobRecord {
  id: string;
  reference: string;
  jobType: string;
  serviceLabel: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  targetSummary: string;
  rawTarget?: string;
  requestType?: string;
  fee?: number;
  balanceBefore?: number;
  balanceAfter?: number;
  providerTransactionId?: string | null;
  providerTicketId?: string | null;
  message?: string;
  statusMessage?: string;
  submittedAt: string;
  submittedAtIso?: string;
  updatedAt?: string;
  completedAtIso?: string | null;
  officialPdfBase64?: string | null;
  resultData?: Record<string, unknown> | null;
}

export interface AsyncExtraField {
  label: string;
  value: string;
  mono?: boolean;
  copyable?: boolean;
  highlight?: boolean;
}

interface AsyncServiceHistoryCardProps {
  job: AsyncServiceJobRecord;
  serviceKind: 'validation' | 'personalization' | 'ipe';
  defaultFee: number;
  defaultExpanded?: boolean;
  checking?: boolean;
  onCheckStatus: (job: AsyncServiceJobRecord) => void;
  onDownloadPdf?: (job: AsyncServiceJobRecord) => void;
  onPrintPdf?: (job: AsyncServiceJobRecord) => void;
  extraFields?: AsyncExtraField[];
  portraitSrc?: string | null;
  portraitAlt?: string;
  failedRefundLabel?: string | null;
}

function parseDateCandidate(raw?: string | null): Date | null {
  if (!raw || !raw.trim()) return null;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed;
  return null;
}

function formatShortHeaderDate(iso?: string, fallback?: string): string {
  const d = parseDateCandidate(iso) || parseDateCandidate(fallback);
  if (!d) return fallback || 'Recent';
  const dayMonth = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${dayMonth} · ${time}`;
}

function formatFullDateTime(iso?: string, fallback?: string): string {
  const d = parseDateCandidate(iso) || parseDateCandidate(fallback);
  if (!d) return fallback || '—';
  const fullDate = d.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const time = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return `${fullDate} · ${time}`;
}

function formatCompactDateTime(iso?: string | null, fallback?: string): string {
  const d = parseDateCandidate(iso) || parseDateCandidate(fallback);
  if (!d) return fallback || '—';
  const datePart = d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${datePart}, ${timePart}`;
}

function formatNaira(amount: number, withDecimals = true): string {
  return `₦${amount.toLocaleString('en-NG', {
    minimumFractionDigits: withDecimals ? 2 : 0,
    maximumFractionDigits: withDecimals ? 2 : 0,
  })}`;
}

function deriveTargetAndType(
  job: AsyncServiceJobRecord,
  serviceKind: 'validation' | 'personalization' | 'ipe'
): { primaryRef: string; subType: string; fullServiceTitle: string } {
  let primaryRef = (job.rawTarget || '').trim();
  let subType = (job.requestType || '').trim();

  if (serviceKind === 'validation') {
    const match = job.targetSummary.match(/^([^(]+?)\s*\(([^)]+)\)\s*$/);
    if (!primaryRef) {
      primaryRef = match ? match[1].trim() : job.targetSummary.trim();
    }
    if (!subType) {
      subType = match ? match[2].trim() : 'NIN Validation';
    }
    const baseTitle = job.serviceLabel || 'NIN Validation';
    const fullServiceTitle =
      subType && !baseTitle.toLowerCase().includes(subType.toLowerCase())
        ? `${baseTitle} – ${subType}`
        : baseTitle;
    return { primaryRef: primaryRef || job.reference, subType, fullServiceTitle };
  }

  if (serviceKind === 'personalization') {
    if (!primaryRef) primaryRef = job.targetSummary.trim();
    if (!subType) subType = 'NIN Personalisation';
    const baseTitle = job.serviceLabel || 'NIN Personalisation';
    return {
      primaryRef: primaryRef || job.reference,
      subType,
      fullServiceTitle: `${baseTitle} – Tracking ID`,
    };
  }

  // IPE Clearance / IPE Modification
  if (!primaryRef) primaryRef = job.targetSummary.trim();
  const isMod =
    job.jobType === 'ipe_modification' ||
    (job.serviceLabel || '').toLowerCase().includes('mod');
  if (!subType) subType = isMod ? 'Modification Tracking ID' : 'Tracking ID';
  const baseTitle = job.serviceLabel || (isMod ? 'IPE Modification Clearance' : 'IPE Clearance');
  return {
    primaryRef: primaryRef || job.reference,
    subType,
    fullServiceTitle: `${baseTitle} – ${subType}`,
  };
}

function statusDisplay(status: AsyncServiceJobRecord['status']): {
  label: string;
  badgeClass: string;
  bannerClass: string;
  textClass: string;
} {
  if (status === 'completed') {
    return {
      label: 'Completed',
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30',
      bannerClass: 'bg-emerald-500/12 border-emerald-400/25 text-emerald-100',
      textClass: 'text-emerald-300',
    };
  }
  if (status === 'failed') {
    return {
      label: 'Failed',
      badgeClass: 'bg-rose-500/15 text-rose-300 border border-rose-400/30',
      bannerClass: 'bg-rose-500/12 border-rose-400/25 text-rose-100',
      textClass: 'text-rose-300',
    };
  }
  if (status === 'processing') {
    return {
      label: 'Processing',
      badgeClass: 'bg-sky-500/15 text-sky-300 border border-sky-400/30',
      bannerClass: 'bg-sky-500/12 border-sky-400/25 text-sky-100',
      textClass: 'text-sky-300',
    };
  }
  return {
    label: 'Pending',
    badgeClass: 'bg-amber-500/15 text-amber-300 border border-amber-400/30',
    bannerClass: 'bg-amber-500/12 border-amber-400/25 text-amber-100',
    textClass: 'text-amber-300',
  };
}

export default function AsyncServiceHistoryCard({
  job,
  serviceKind,
  defaultFee,
  defaultExpanded = false,
  checking = false,
  onCheckStatus,
  onDownloadPdf,
  onPrintPdf,
  extraFields = [],
  portraitSrc,
  portraitAlt,
  failedRefundLabel,
}: AsyncServiceHistoryCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, val: string) => {
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const { primaryRef, subType, fullServiceTitle } = deriveTargetAndType(job, serviceKind);
  const st = statusDisplay(job.status);
  const feeAmount = typeof job.fee === 'number' && job.fee > 0 ? job.fee : defaultFee;
  const transactionId = (job.providerTransactionId || job.reference || job.id).trim();
  const ticketId = (job.providerTicketId || job.reference || '—').trim();
  const responseText =
    (job.statusMessage || job.message || '').trim() ||
    (job.status === 'completed'
      ? 'Completed successfully.'
      : job.status === 'failed'
        ? 'Request could not be completed.'
        : 'Submitted and awaiting live NIMC update.');

  const primaryFieldLabel = serviceKind === 'validation' ? 'NIN' : 'TRACKING ID';
  const ServiceIcon =
    serviceKind === 'validation'
      ? Fingerprint
      : serviceKind === 'personalization'
        ? UserCog
        : ClipboardCheck;

  const shortHeaderMeta = `${formatShortHeaderDate(job.submittedAtIso, job.submittedAt)} · ${primaryRef}`;
  const fullDateTimeText = formatFullDateTime(job.submittedAtIso, job.submittedAt);
  const submittedCompact = formatCompactDateTime(job.submittedAtIso, job.submittedAt);
  const completedCompact =
    job.status === 'completed'
      ? formatCompactDateTime(job.completedAtIso || job.updatedAt, job.updatedAt || job.submittedAt)
      : job.status === 'failed'
        ? formatCompactDateTime(job.updatedAt, job.submittedAt)
        : 'In progress';

  return (
    <div className="rounded-2xl bg-[#0D1629] border border-white/10 overflow-hidden transition-colors hover:border-white/20">
      {/* Top Accordion Summary Header (Exact Layout of Reference Screenshot) */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-white/[0.02] transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/12 border border-emerald-400/25 text-emerald-400 flex items-center justify-center shrink-0">
            <ServiceIcon className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm sm:text-[15px] font-extrabold text-white truncate">
              {fullServiceTitle}
            </p>
            <p className="text-xs text-slate-400 tabular-nums truncate mt-0.5">{shortHeaderMeta}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right space-y-1">
            <p className="text-sm sm:text-[15px] font-extrabold text-white tabular-nums leading-none">
              −{formatNaira(feeAmount, false)}
            </p>
            <span
              className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-bold leading-tight ${st.badgeClass}`}
            >
              {st.label}
            </span>
          </div>
          <span className="w-7 h-7 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-slate-400">
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </div>
      </button>

      {/* Expanded Transaction & Request Details Body */}
      {expanded && (
        <div className="px-4 pb-4 pt-3 sm:px-5 sm:pb-5 sm:pt-4 border-t border-white/[0.08] space-y-4">
          {/* Transaction Summary Tiles */}
          <div className="space-y-2.5">
            {/* Full-Width TRANSACTION ID Tile with Copy Button */}
            <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Transaction ID
                </p>
                <p className="text-xs sm:text-sm font-mono font-bold text-white break-all mt-0.5">
                  {transactionId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopy('txId', transactionId)}
                aria-label="Copy Transaction ID"
                className="w-8 h-8 rounded-lg bg-orange-500/12 hover:bg-orange-500/20 border border-orange-400/25 text-orange-400 flex items-center justify-center shrink-0 transition cursor-pointer"
              >
                {copiedKey === 'txId' ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>

            {/* 2-Column Transaction Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Service
                </p>
                <p className="text-xs sm:text-sm font-extrabold text-white mt-0.5 break-words">
                  {fullServiceTitle}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Reference
                </p>
                <p className="text-xs sm:text-sm font-mono font-extrabold text-white mt-0.5 break-all">
                  {primaryRef}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Amount
                </p>
                <p className="text-xs sm:text-sm font-extrabold text-white tabular-nums mt-0.5">
                  −{formatNaira(feeAmount, true)}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Status
                </p>
                <p className={`text-xs sm:text-sm font-extrabold mt-0.5 ${st.textClass}`}>
                  {st.label}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Balance Before
                </p>
                <p className="text-xs sm:text-sm font-extrabold text-white tabular-nums mt-0.5">
                  {typeof job.balanceBefore === 'number' ? formatNaira(job.balanceBefore, true) : '—'}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Balance After
                </p>
                <p className="text-xs sm:text-sm font-extrabold text-white tabular-nums mt-0.5">
                  {typeof job.balanceAfter === 'number' ? formatNaira(job.balanceAfter, true) : '—'}
                </p>
              </div>
            </div>

            {/* Full-Width DATE & TIME Tile */}
            <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Date &amp; Time
              </p>
              <p className="text-xs sm:text-sm font-extrabold text-white tabular-nums mt-0.5">
                {fullDateTimeText}
              </p>
            </div>
          </div>

          {/* Hairline Divider */}
          <div className="border-t border-dashed border-white/10" />

          {/* Request Details Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-white">Request details</h4>
              <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold ${st.badgeClass}`}>
                {st.label}
              </span>
            </div>

            {/* Response Callout Banner */}
            <div className={`rounded-xl border px-3.5 py-2.5 flex items-start gap-2.5 text-xs ${st.bannerClass}`}>
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <p className="leading-relaxed break-words">
                <strong className="font-extrabold">Response:</strong> {responseText}
              </p>
            </div>

            {/* Optional Verified Portrait Photo (Personalisation Completed) */}
            {portraitSrc && (
              <div className="flex items-center gap-3 p-3 rounded-xl bg-[#070D1B] border border-emerald-400/25">
                <img
                  src={portraitSrc}
                  alt={portraitAlt || 'Verified portrait'}
                  referrerPolicy="no-referrer"
                  className="w-14 h-16 rounded-lg object-cover border border-white/15 shrink-0 bg-slate-900"
                />
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                    Verified NIMC Portrait
                  </p>
                  <p className="text-xs font-extrabold text-white truncate mt-0.5">
                    {portraitAlt || primaryRef}
                  </p>
                </div>
              </div>
            )}

            {/* 2-Column Request Details Tile Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {primaryFieldLabel}
                </p>
                <p className="text-xs sm:text-sm font-mono font-extrabold text-white mt-0.5 break-all">
                  {primaryRef}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Ticket ID
                </p>
                <p className="text-xs sm:text-sm font-mono font-extrabold text-white mt-0.5 break-all">
                  {ticketId}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Type
                </p>
                <p className="text-xs sm:text-sm font-extrabold text-white mt-0.5 break-words">
                  {subType}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Submitted
                </p>
                <p className="text-xs sm:text-sm font-extrabold text-white tabular-nums mt-0.5">
                  {submittedCompact}
                </p>
              </div>

              <div className="rounded-xl bg-[#070D1B] border border-white/[0.08] px-3.5 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {job.status === 'failed' ? 'Updated' : 'Completed'}
                </p>
                <p className="text-xs sm:text-sm font-extrabold text-white tabular-nums mt-0.5">
                  {completedCompact}
                </p>
              </div>

              {/* Extra Result Fields (Personalisation Biodata / IPE New Tracking ID & NIN) */}
              {extraFields.map((field) => (
                <div
                  key={`${field.label}_${field.value}`}
                  className={`rounded-xl bg-[#070D1B] border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                    field.highlight ? 'border-emerald-400/30' : 'border-white/[0.08]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {field.label}
                    </p>
                    <p
                      className={`text-xs sm:text-sm font-extrabold mt-0.5 break-all ${
                        field.mono ? 'font-mono' : ''
                      } ${field.highlight ? 'text-emerald-300' : 'text-white'}`}
                    >
                      {field.value}
                    </p>
                  </div>
                  {field.copyable && (
                    <button
                      type="button"
                      onClick={() => void handleCopy(field.label, field.value)}
                      aria-label={`Copy ${field.label}`}
                      className="w-7 h-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-emerald-300 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {copiedKey === field.label ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              ))}
            </div>

            {failedRefundLabel && (
              <p className="text-[11px] font-semibold text-slate-400">{failedRefundLabel}</p>
            )}

            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {job.officialPdfBase64 && onDownloadPdf && (
                <button
                  type="button"
                  onClick={() => onDownloadPdf(job)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 text-xs font-bold transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF Slip</span>
                </button>
              )}
              {job.officialPdfBase64 && onPrintPdf && (
                <button
                  type="button"
                  onClick={() => onPrintPdf(job)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 text-xs font-bold transition cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onCheckStatus(job)}
                disabled={checking}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-400/35 text-orange-200 text-xs font-bold transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>Check Status (Free)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
