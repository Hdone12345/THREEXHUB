import { Check, Clock, Download, Printer, ShieldCheck, X, XCircle } from 'lucide-react';
import { BRAND_LOGO_URL } from './PageLoader';

export interface BrandedReceiptRow {
  label: string;
  value: string;
  mono?: boolean;
  highlight?: boolean;
}

export interface BrandedReceiptData {
  status: 'success' | 'pending' | 'failed';
  amount: number;
  rows: BrandedReceiptRow[];
  providerLabel: string;
  providerBadgeText?: string;
  providerTheme?: 'mtn' | 'airtel' | 'glo' | '9mobile' | 'verify' | 'default';
  responseTitle?: string;
  responseText: string;
  extraToken?: {
    label: string;
    value: string;
    subtext?: string;
  };
  supportEmail?: string;
  brandName?: string;
}

export function formatReceiptNaira(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `₦${safe.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function inferProviderTheme(
  provider: string,
  isVerification = false
): 'mtn' | 'airtel' | 'glo' | '9mobile' | 'verify' | 'default' {
  if (isVerification) return 'verify';
  const upper = provider.toUpperCase();
  if (upper.includes('MTN')) return 'mtn';
  if (upper.includes('AIRTEL')) return 'airtel';
  if (upper.includes('GLO')) return 'glo';
  if (upper.includes('9MOBILE') || upper.includes('ETISALAT')) return '9mobile';
  return 'default';
}

function ProviderBadgeIcon({
  theme,
  providerLabel,
}: {
  theme: 'mtn' | 'airtel' | 'glo' | '9mobile' | 'verify' | 'default';
  providerLabel: string;
}) {
  if (theme === 'airtel') {
    return (
      <span className="w-7 h-7 rounded-md bg-[#E11D48] text-white inline-flex items-center justify-center font-black text-[11px] shrink-0 shadow-xs">
        a
      </span>
    );
  }
  if (theme === 'mtn') {
    return (
      <span className="w-7 h-7 rounded-md bg-[#FACC15] text-[#1E1B4B] inline-flex items-center justify-center font-black text-[9px] tracking-tighter shrink-0 shadow-xs">
        MTN
      </span>
    );
  }
  if (theme === 'glo') {
    return (
      <span className="w-7 h-7 rounded-md bg-[#16A34A] text-white inline-flex items-center justify-center font-black text-[9px] shrink-0 shadow-xs">
        glo
      </span>
    );
  }
  if (theme === '9mobile') {
    return (
      <span className="w-7 h-7 rounded-md bg-[#047857] text-[#D1FAE5] inline-flex items-center justify-center font-black text-[10px] shrink-0 shadow-xs">
        9m
      </span>
    );
  }
  if (theme === 'verify') {
    return (
      <span className="w-7 h-7 rounded-md bg-[#0F172A] text-sky-400 inline-flex items-center justify-center shrink-0 shadow-xs">
        <ShieldCheck className="w-4 h-4" />
      </span>
    );
  }
  const initials = providerLabel.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '3X';
  return (
    <span className="w-7 h-7 rounded-md bg-[#1E293B] text-white inline-flex items-center justify-center font-black text-[10px] shrink-0 shadow-xs">
      {initials}
    </span>
  );
}

export default function BrandedReceiptCard({
  receipt,
  compact = false,
  nonEditable = false,
  id,
}: {
  receipt: BrandedReceiptData;
  compact?: boolean;
  nonEditable?: boolean;
  id?: string;
}) {
  const brandName = receipt.brandName || '3XHUB · RC9322100';
  const supportEmail = receipt.supportEmail || 'abba3timescyberguru@gmail.com';
  const theme = receipt.providerTheme || 'default';

  const statusMeta =
    receipt.status === 'success'
      ? {
          label: 'Successful',
          circleBg: 'bg-[#E6F4EA]',
          iconColor: 'text-[#2E7D32]',
          textColor: 'text-[#2E7D32]',
          Icon: Check,
        }
      : receipt.status === 'failed'
        ? {
            label: 'Failed',
            circleBg: 'bg-[#FEE2E2]',
            iconColor: 'text-[#DC2626]',
            textColor: 'text-[#DC2626]',
            Icon: XCircle,
          }
        : {
            label: 'Pending',
            circleBg: 'bg-[#FEF3C7]',
            iconColor: 'text-[#D97706]',
            textColor: 'text-[#D97706]',
            Icon: Clock,
          };

  const StatusIcon = statusMeta.Icon;

  return (
    <div
      id={id}
      contentEditable={nonEditable ? false : undefined}
      draggable={nonEditable ? false : undefined}
      onContextMenu={nonEditable ? (e) => e.preventDefault() : undefined}
      className={`w-full bg-white text-[#1E1E3F] rounded-[22px] border border-slate-200/90 shadow-xl ${
        compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'
      } ${nonEditable ? 'select-none' : ''}`}
    >
      {/* Top Brand Logo + Name */}
      <div className="flex items-center justify-center gap-2.5 pt-1">
        <img
          src={BRAND_LOGO_URL}
          alt={brandName}
          className="w-9 h-9 rounded-xl object-cover shadow-sm border border-slate-200/80"
        />
        <span className="text-[22px] font-black tracking-tight text-[#232145]">
          {brandName}
        </span>
      </div>

      {/* Centered Status Checkmark + Status Text + Hero Amount */}
      <div className="flex flex-col items-center text-center mt-5">
        <div
          className={`w-14 h-14 rounded-full ${statusMeta.circleBg} flex items-center justify-center`}
        >
          <StatusIcon className={`w-7 h-7 ${statusMeta.iconColor} stroke-[2.8]`} />
        </div>

        <p className={`mt-3 text-[19px] font-extrabold tracking-tight ${statusMeta.textColor}`}>
          {statusMeta.label}
        </p>

        {receipt.amount > 0 && (
          <p className="mt-1.5 text-[28px] sm:text-[31px] font-black tracking-tight text-[#232145] tabular-nums leading-none">
            {formatReceiptNaira(receipt.amount)}
          </p>
        )}
      </div>

      {/* Optional Highlighted Electricity Meter Token */}
      {receipt.extraToken && (
        <div className="mt-4 p-3.5 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] text-center space-y-1">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#047857]">
            {receipt.extraToken.label}
          </p>
          <p className="font-mono text-lg font-black text-[#0F172A] tracking-wider break-all">
            {receipt.extraToken.value}
          </p>
          {receipt.extraToken.subtext && (
            <p className="text-[11px] font-semibold text-[#065F46]">{receipt.extraToken.subtext}</p>
          )}
        </div>
      )}

      {/* Clean Rounded Light-Gray Details Card */}
      <div className="mt-5 rounded-2xl bg-[#F8F9FB] border border-[#EDF0F5] px-4 py-1 divide-y divide-[#E9EDF3]">
        {receipt.rows.map((row) => (
          <div
            key={`${row.label}-${row.value}`}
            className="py-3 flex items-start justify-between gap-4 text-[13px] leading-snug"
          >
            <span className="text-[#8B92A5] font-medium shrink-0">{row.label}</span>
            <span
              className={`text-right break-all sm:break-words ${
                row.mono ? 'font-mono font-bold text-[12px]' : 'font-bold'
              } ${row.highlight ? 'text-[#0F172A] uppercase' : 'text-[#232145]'}`}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>

      {/* Provider / Network Pill Card */}
      <div className="mt-3.5 rounded-xl bg-[#F8F9FB] border border-[#E5E9F0] px-4 py-3 flex items-center gap-3">
        <ProviderBadgeIcon theme={theme} providerLabel={receipt.providerLabel} />
        <span className="text-[14px] font-extrabold tracking-wide text-[#232145] uppercase">
          {receipt.providerLabel}
        </span>
      </div>

      {/* Network / Verification Response Box */}
      <div className="mt-3 rounded-xl bg-[#F8F9FB] border border-[#E5E9F0] px-4 py-3.5 space-y-1.5">
        <p className="text-[12px] font-medium text-[#8B92A5]">
          {receipt.responseTitle || 'Network Response'}
        </p>
        <p className="font-mono text-[12px] font-extrabold tracking-wide text-[#232145] uppercase break-words leading-relaxed">
          {receipt.responseText}
        </p>
      </div>

      {/* Subtle Footer */}
      <div className="mt-5 pt-4 border-t border-[#EDF0F5] text-center space-y-1">
        <p className="text-[12px] font-medium text-[#8B92A5]">
          Thank you for using {brandName}
        </p>
        <p className="text-[11.5px] text-[#98A0B3]">
          For support, contact {supportEmail}
        </p>
      </div>
    </div>
  );
}

export function BrandedReceiptModal({
  isOpen,
  onClose,
  receipt,
  onDownloadPdf,
  onPrint,
}: {
  isOpen: boolean;
  onClose: () => void;
  receipt: BrandedReceiptData | null;
  onDownloadPdf?: () => void;
  onPrint?: () => void;
}) {
  if (!isOpen || !receipt) return null;

  return (
    <div
      className="fixed inset-0 z-[72] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="3X Hub Official Receipt"
    >
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-[430px] my-auto space-y-3">
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt preview"
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <BrandedReceiptCard receipt={receipt} />

        {(onDownloadPdf || onPrint) && (
          <div className="grid grid-cols-2 gap-2.5">
            {onDownloadPdf && (
              <button
                type="button"
                onClick={onDownloadPdf}
                className="inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs shadow-md transition cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download PDF</span>
              </button>
            )}
            {onPrint && (
              <button
                type="button"
                onClick={onPrint}
                className="inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-white font-bold text-xs transition cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>Print Receipt</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
