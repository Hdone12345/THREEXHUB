import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';
import type { HubErrorKind } from '../../lib/hubErrors';

export interface AdminErrorDebugInfo {
  httpStatus?: number;
  endpoint?: string;
  rawMessage?: string;
  rawBody?: string;
}

export interface TransactionErrorModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  message: string;
  kind?: HubErrorKind;
  refundedAmount?: number;
  onRetry?: () => void;
  isAdmin?: boolean;
  adminDebug?: AdminErrorDebugInfo | null;
}

/**
 * Reusable 3X Hub "No Network / Error" modal/bottom-sheet matching TransactionSuccessModal.
 * Displays clean branded 3X Hub messages, optional auto-refund green confirmation pill,
 * Try Again / Close actions, and an Admin-only collapsible debug block.
 */
export default function TransactionErrorModal({
  isOpen,
  onClose,
  title,
  message,
  kind = 'network',
  refundedAmount,
  onRetry,
  isAdmin = false,
  adminDebug,
}: TransactionErrorModalProps) {
  const [debugExpanded, setDebugExpanded] = useState(false);

  useEffect(() => {
    if (!isOpen) setDebugExpanded(false);
  }, [isOpen]);

  if (!isOpen) return null;

  const isNotFoundOrValidation = kind === 'not_found' || kind === 'validation';
  const showRefundPill = typeof refundedAmount === 'number' && refundedAmount > 0;
  const hasAdminDebug =
    Boolean(isAdmin) &&
    Boolean(
      adminDebug &&
        (adminDebug.httpStatus !== undefined ||
          adminDebug.endpoint ||
          adminDebug.rawMessage ||
          adminDebug.rawBody)
    );

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-slate-950/75 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-error-modal-title"
    >
      {/* Backdrop click closes */}
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />

      {/* Bottom-Sheet on Mobile · Centered Clean Fintech Card on Desktop */}
      <div className="relative z-10 w-full sm:max-w-[440px] max-h-[92vh] overflow-y-auto rounded-t-[2rem] sm:rounded-[2rem] bg-[#F5F2EE] text-slate-900 px-6 pt-3 pb-7 sm:p-8 shadow-2xl border border-white/60">
        {/* Soft warm amber/red ambient glow */}
        <div
          className={`pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-72 rounded-full blur-3xl ${
            isNotFoundOrValidation ? 'bg-amber-400/20' : 'bg-rose-400/18'
          }`}
          aria-hidden="true"
        />

        {/* Mobile drag handle */}
        <div className="w-11 h-1.5 rounded-full bg-slate-300/90 mx-auto mb-5 sm:hidden" />

        {/* Subtle top-right close button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close error modal"
          className="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-200/70 hover:bg-slate-200 text-slate-500 hover:text-slate-800 inline-flex items-center justify-center transition cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Glowing Amber/Red Icon Circle */}
        <div className="relative flex flex-col items-center text-center pt-2">
          <div className="relative flex items-center justify-center">
            <span
              className={`absolute w-32 h-32 rounded-full blur-xl ${
                isNotFoundOrValidation ? 'bg-amber-400/25' : 'bg-rose-500/20'
              }`}
              aria-hidden="true"
            />
            <div
              className={`relative w-24 h-24 rounded-full flex items-center justify-center shadow-lg ${
                isNotFoundOrValidation
                  ? 'bg-gradient-to-br from-[#F59E0B] via-[#EA580C] to-[#DC2626] ring-[10px] ring-amber-500/15 shadow-amber-600/25'
                  : 'bg-gradient-to-br from-[#FB923C] via-[#F43F5E] to-[#E11D48] ring-[10px] ring-rose-500/15 shadow-rose-600/25'
              }`}
            >
              {isNotFoundOrValidation ? (
                <AlertTriangle className="w-11 h-11 text-white stroke-[2.5]" />
              ) : (
                <WifiOff className="w-11 h-11 text-white stroke-[2.5]" />
              )}
            </div>
          </div>

          {/* Bold Title */}
          <h3
            id="tx-error-modal-title"
            className={`mt-6 text-2xl sm:text-[25px] font-extrabold tracking-tight ${
              isNotFoundOrValidation ? 'text-[#C2410C]' : 'text-[#DC2626]'
            }`}
          >
            {title}
          </h3>

          {/* Clear Branded 3X Hub Message */}
          <p className="mt-2.5 text-sm sm:text-[15px] text-slate-600 font-medium leading-relaxed max-w-sm">
            {message}
          </p>

          {/* Auto-Refund Green Confirmation Pill */}
          {showRefundPill && (
            <div className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-emerald-100/90 border border-emerald-300/80 text-emerald-800 text-xs font-bold shadow-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                ₦{refundedAmount.toLocaleString()} automatically refunded to your 3X Hub wallet
              </span>
            </div>
          )}

          {/* Action Buttons: Try Again (Primary) & Close (Secondary) */}
          <div className="mt-7 w-full grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onRetry?.();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-3.5 rounded-2xl bg-[#F97316] hover:bg-[#EA580C] active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-orange-500/25 transition cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>Try Again</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-3.5 rounded-2xl bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-800 border border-slate-200/90 font-bold text-sm shadow-xs transition cursor-pointer"
            >
              <span>Close</span>
            </button>
          </div>

          {/* Admin-only collapsible upstream debug toggle */}
          {hasAdminDebug && adminDebug && (
            <div className="mt-4 w-full text-left border-t border-slate-200/90 pt-3">
              <button
                type="button"
                onClick={() => setDebugExpanded((prev) => !prev)}
                className="w-full inline-flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-200/70 hover:bg-slate-200 text-slate-700 text-xs font-bold transition cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>Admin Debug Info</span>
                </span>
                {debugExpanded ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>

              {debugExpanded && (
                <div className="mt-2 p-3 rounded-xl bg-slate-900 text-slate-100 text-[11px] font-mono space-y-1.5 overflow-x-auto">
                  {adminDebug.httpStatus !== undefined && (
                    <div>
                      <span className="text-slate-400">HTTP Status: </span>
                      <span className="text-amber-300 font-bold">{adminDebug.httpStatus}</span>
                    </div>
                  )}
                  {adminDebug.endpoint && (
                    <div className="break-all">
                      <span className="text-slate-400">Endpoint: </span>
                      <span className="text-sky-300">{adminDebug.endpoint}</span>
                    </div>
                  )}
                  {adminDebug.rawMessage && (
                    <div className="break-words">
                      <span className="text-slate-400">Upstream Reason: </span>
                      <span className="text-rose-300">{adminDebug.rawMessage}</span>
                    </div>
                  )}
                  {adminDebug.rawBody && (
                    <div className="pt-1 border-t border-white/10">
                      <div className="text-slate-400 mb-1">Raw Response:</div>
                      <pre className="whitespace-pre-wrap break-all text-[10px] text-slate-200 max-h-36 overflow-y-auto">
                        {adminDebug.rawBody}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
