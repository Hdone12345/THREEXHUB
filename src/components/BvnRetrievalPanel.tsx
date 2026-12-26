import React, { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  History,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';
import {
  isValidBvnNumber,
  isValidNigerianPhone,
  normalizeNigerianPhone,
} from '../../lib/verifyplatformConfig';
import {
  listUserBvnRetrievals,
  saveBvnRetrievalRecord,
  subscribeToUserBvnRetrievals,
  updateBvnRetrievalRecord,
  type BvnRetrievalRecord,
} from '../services/bvnRetrievalStore';
import {
  addPendingTransaction,
  loadPendingTransactions,
  reconcilePendingTransactionsWithReferences,
  removePendingTransaction,
  type PendingTransactionEntry,
} from '../utils/pendingTransactionStore';
import { get3XHubErrorMessage, type HubErrorServiceType } from '../../lib/hubErrors';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';

interface BvnRetrievalPanelProps {
  cloudUserId: string;
  authSessionToken?: string | null;
  walletBalance: number;
  fee: number;
  onWalletUpdated: (
    newBalance: number,
    freshTx?: {
      id: string;
      reference: string;
      description: string;
      amount: number;
      status: 'COMPLETED' | 'REFUNDED' | 'FAILED';
      timestamp: string;
    } | null
  ) => void;
  onOpenFundWallet: () => void;
  onVerifyBvnSlip: (bvn: string) => void;
  onRequestPinAction: (
    title: string,
    targetSummary: string,
    actionFee: number,
    executor: (pin: string) => Promise<{ ok: boolean; error?: string }>
  ) => void;
  onTransactionSuccess?: (payload: TransactionSuccessPayload) => void;
  onTransactionError?: (
    rawError: unknown,
    serviceType: HubErrorServiceType,
    refundedAmount?: number,
    onRetry?: () => void,
    adminDebug?: AdminErrorDebugInfo | null
  ) => void;
}

interface SubmitFeedback {
  kind: 'completed' | 'pending' | 'error';
  message: string;
  reference?: string;
  retrievedBvn?: string | null;
  refunded?: boolean;
}

export default function BvnRetrievalPanel({
  cloudUserId,
  authSessionToken,
  walletBalance,
  fee,
  onWalletUpdated,
  onOpenFundWallet,
  onVerifyBvnSlip,
  onRequestPinAction,
  onTransactionSuccess,
  onTransactionError,
}: BvnRetrievalPanelProps) {
  const [phoneNumber, setPhoneNumber] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<SubmitFeedback | null>(null);

  const [history, setHistory] = useState<BvnRetrievalRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [hasLoadedHistory, setHasLoadedHistory] = useState(false);
  const [pendingSyncItems, setPendingSyncItems] = useState<PendingTransactionEntry[]>([]);
  const [syncingDocId, setSyncingDocId] = useState<string | null>(null);
  const [syncFeedbackByDoc, setSyncFeedbackByDoc] = useState<
    Record<string, { kind: 'info' | 'success' | 'error'; text: string }>
  >({});
  const [copiedBvnKey, setCopiedBvnKey] = useState<string | null>(null);

  const historySectionRef = useRef<HTMLDivElement | null>(null);

  const normalizedPhone = normalizeNigerianPhone(phoneNumber);
  const phoneValid = isValidNigerianPhone(normalizedPhone);

  const loadHistory = useCallback(async () => {
    if (!cloudUserId) return;
    setLoadingHistory(true);
    try {
      const items = await listUserBvnRetrievals(cloudUserId);
      setHistory(items);
      setHasLoadedHistory(true);
    } finally {
      setLoadingHistory(false);
    }
  }, [cloudUserId]);

  // Real-time Firestore listener (backed by IndexedDB offline cache) + pending transaction reconciliation
  useEffect(() => {
    if (!cloudUserId) return;
    setPendingSyncItems(
      loadPendingTransactions(cloudUserId).filter((p) => p.service === 'bvn_retrieval')
    );
    setLoadingHistory(true);
    const unsubscribe = subscribeToUserBvnRetrievals(
      cloudUserId,
      (items) => {
        setHistory(items);
        setHasLoadedHistory(true);
        setLoadingHistory(false);
        const remaining = reconcilePendingTransactionsWithReferences(
          cloudUserId,
          new Set(items.map((item) => item.reference))
        );
        setPendingSyncItems(remaining.filter((p) => p.service === 'bvn_retrieval'));
      },
      () => {
        setLoadingHistory(false);
        setHasLoadedHistory(true);
      }
    );
    return () => {
      unsubscribe();
    };
  }, [cloudUserId]);

  const handleCopyBvn = (bvn: string, key: string) => {
    if (!bvn) return;
    void copyTextToClipboard(bvn);
    setCopiedBvnKey(key);
    window.setTimeout(() => {
      setCopiedBvnKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  const scrollToHistory = () => {
    historySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const cleanedPhone = normalizeNigerianPhone(phoneNumber);
    const cleanedFirst = firstName.trim();
    const cleanedLast = lastName.trim();

    if (!isValidNigerianPhone(cleanedPhone)) {
      setFeedback({
        kind: 'error',
        message: 'Enter a valid 11-digit Nigerian phone number (e.g. 08012345678 or +2348012345678).',
      });
      return;
    }
    if (cleanedFirst.length < 2) {
      setFeedback({
        kind: 'error',
        message: 'Enter the registered first name (at least 2 characters).',
      });
      return;
    }
    if (cleanedLast.length < 2) {
      setFeedback({
        kind: 'error',
        message: 'Enter the registered last name (at least 2 characters).',
      });
      return;
    }
    if (!consentChecked) {
      setFeedback({
        kind: 'error',
        message: 'Please confirm data subject consent before submitting the BVN retrieval request.',
      });
      return;
    }
    if (walletBalance < fee) {
      setFeedback({
        kind: 'error',
        message: `Insufficient wallet balance. Required: ₦${fee.toLocaleString()}, Available: ₦${walletBalance.toLocaleString()}.`,
      });
      return;
    }

    onRequestPinAction(
      'BVN Retrieval',
      `${cleanedFirst} ${cleanedLast} · ${cleanedPhone}`,
      fee,
      async (pin: string) => {
        setSubmitting(true);
        let pendingLocalId = '';
        if (cloudUserId) {
          const addedPending = addPendingTransaction(cloudUserId, {
            service: 'bvn_retrieval',
            label: `BVN Retrieval (${cleanedFirst} ${cleanedLast})`,
            target: cleanedPhone,
            amount: fee,
          });
          pendingLocalId = addedPending.id;
          setPendingSyncItems(
            loadPendingTransactions(cloudUserId).filter((p) => p.service === 'bvn_retrieval')
          );
        }
        try {
          const res = await apiFetch('/api/bvn-retrieval/submit', {
            method: 'POST',
            tokenOverride: authSessionToken ?? undefined,
            body: JSON.stringify({
              phoneNumber: cleanedPhone,
              firstName: cleanedFirst,
              lastName: cleanedLast,
              transactionPin: pin,
            }),
          });

          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
            code?: string;
            refunded?: boolean;
            refundedAmount?: number;
            walletBalance?: number;
            reference?: string;
            providerTransactionId?: string;
            providerTicketId?: string;
            phoneNumber?: string;
            firstName?: string;
            lastName?: string;
            retrievedBvn?: string | null;
            status?: 'pending' | 'completed' | 'failed';
            amount?: number;
            statusMessage?: string;
            cloudSaved?: boolean;
            cloudDocId?: string | null;
            transaction?: {
              id: string;
              reference: string;
              description: string;
              amount: number;
              status: 'COMPLETED' | 'REFUNDED' | 'FAILED';
              timestamp: string;
            } | null;
            adminDebug?: AdminErrorDebugInfo | null;
          };

          if (typeof data.walletBalance === 'number') {
            onWalletUpdated(data.walletBalance, data.transaction || null);
          }

          // Keep PIN modal open on invalid PIN so user can retry immediately
          if (data.code === 'INVALID_PIN' || data.code === 'PIN_NOT_SET') {
            if (cloudUserId && pendingLocalId) {
              removePendingTransaction(cloudUserId, pendingLocalId);
              setPendingSyncItems(
                loadPendingTransactions(cloudUserId).filter((p) => p.service === 'bvn_retrieval')
              );
            }
            return { ok: false, error: data.error || 'Incorrect 4-digit Transaction PIN.' };
          }

          if (!res.ok || !data.ok) {
            if (cloudUserId && pendingLocalId) {
              removePendingTransaction(cloudUserId, pendingLocalId);
              setPendingSyncItems(
                loadPendingTransactions(cloudUserId).filter((p) => p.service === 'bvn_retrieval')
              );
            }
            const refundedAmt = data.refunded
              ? typeof data.refundedAmount === 'number'
                ? data.refundedAmount
                : fee
              : 0;
            const branded = get3XHubErrorMessage(
              data.error || `HTTP ${res.status}`,
              'bvn_retrieval',
              refundedAmt
            );
            setFeedback({
              kind: 'error',
              message: branded.message,
              refunded: refundedAmt > 0,
            });
            onTransactionError?.(
              data.error || `HTTP ${res.status}`,
              'bvn_retrieval',
              refundedAmt,
              undefined,
              data.adminDebug || null
            );
            return { ok: true };
          }

          const effectiveRef = data.reference || `BVNR-${Date.now()}`;
          const validBvn =
            typeof data.retrievedBvn === 'string' && isValidBvnNumber(data.retrievedBvn)
              ? data.retrievedBvn
              : null;
          const effectiveStatus = validBvn
            ? 'completed'
            : data.status === 'failed'
              ? 'failed'
              : 'pending';
          const effectiveMessage =
            data.statusMessage ||
            (validBvn
              ? 'BVN retrieved successfully.'
              : 'Request submitted successfully. Most requests are completed within 24 hours.');

          // Server already persists atomically to Firestore before responding; only save client-side as fallback if cloudSaved is false
          if (cloudUserId && !data.cloudSaved) {
            const saved = await saveBvnRetrievalRecord({
              userId: cloudUserId,
              phoneNumber: data.phoneNumber || cleanedPhone,
              firstName: data.firstName || cleanedFirst,
              lastName: data.lastName || cleanedLast,
              retrievedBvn: validBvn,
              status: effectiveStatus,
              amount: typeof data.amount === 'number' ? data.amount : fee,
              reference: effectiveRef,
              providerTransactionId: data.providerTransactionId || effectiveRef,
              providerTicketId: data.providerTicketId || '',
              statusMessage: effectiveMessage,
            });
            if (saved.record) {
              setHistory((prev) => [
                saved.record!,
                ...prev.filter((item) => item.docId !== saved.record!.docId),
              ]);
            } else {
              void loadHistory();
            }
          }
          if (cloudUserId && pendingLocalId) {
            removePendingTransaction(cloudUserId, pendingLocalId);
            setPendingSyncItems(
              loadPendingTransactions(cloudUserId).filter((p) => p.service === 'bvn_retrieval')
            );
          }

          setFeedback({
            kind: validBvn ? 'completed' : 'pending',
            message: effectiveMessage,
            reference: effectiveRef,
            retrievedBvn: validBvn,
          });
          setPhoneNumber('');
          setFirstName('');
          setLastName('');
          setConsentChecked(false);

          onTransactionSuccess?.({
            title: validBvn ? 'Transaction Successful!' : 'Order Submitted Successfully!',
            message: validBvn
              ? `Your BVN Retrieval request was completed successfully. BVN: ${validBvn}.`
              : `Your BVN Retrieval request for ${cleanedFirst} ${cleanedLast} was submitted successfully.`,
            reference: effectiveRef,
            amount: typeof data.amount === 'number' ? data.amount : fee,
            serviceId: 'bvn_retrieval',
            serviceName: 'BVN Retrieval',
            theme: 'indigo',
            statusLabel: validBvn ? 'Completed' : 'Processing',
            dateLabel: new Date().toLocaleString(),
            isManualOrder: !validBvn,
            details: [
              { label: 'Full Name', value: `${cleanedFirst} ${cleanedLast}` },
              ...(validBvn ? [{ label: 'Retrieved BVN', value: validBvn }] : []),
            ],
            primaryButtonLabel: 'View Receipt',
            secondaryButtonLabel: 'New Request',
            onPrimaryAction: () => {
              scrollToHistory();
            },
            onSecondaryAction: () => {
              setFeedback(null);
            },
          });

          return { ok: true };
        } catch (err) {
          const branded = get3XHubErrorMessage(err, 'bvn_retrieval');
          setFeedback({ kind: 'error', message: branded.message });
          onTransactionError?.(err, 'bvn_retrieval', 0);
          return { ok: true };
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  const handleCheckStatus = async (record: BvnRetrievalRecord) => {
    setSyncingDocId(record.docId);
    setSyncFeedbackByDoc((prev) => {
      const next = { ...prev };
      delete next[record.docId];
      return next;
    });

    try {
      const res = await apiFetch('/api/bvn-retrieval/status', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          reference: record.reference,
          providerTransactionId: record.providerTransactionId || record.reference,
          providerTicketId: record.providerTicketId || '',
          phoneNumber: record.phoneNumber,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        status?: 'pending' | 'completed' | 'failed';
        retrievedBvn?: string | null;
        statusMessage?: string;
        providerTransactionId?: string;
        providerTicketId?: string;
        adminDebug?: AdminErrorDebugInfo | null;
      };

      if (!res.ok || !data.ok) {
        const branded = get3XHubErrorMessage(
          data.error || `HTTP ${res.status}`,
          'bvn_retrieval'
        );
        setSyncFeedbackByDoc((prev) => ({
          ...prev,
          [record.docId]: {
            kind: 'error',
            text: branded.message,
          },
        }));
        onTransactionError?.(
          data.error || `HTTP ${res.status}`,
          'bvn_retrieval',
          0,
          () => {
            void handleCheckStatus(record);
          },
          data.adminDebug || null
        );
        return;
      }

      const nextBvn =
        typeof data.retrievedBvn === 'string' && isValidBvnNumber(data.retrievedBvn)
          ? data.retrievedBvn
          : null;
      const nextStatus = nextBvn
        ? 'completed'
        : data.status === 'failed'
          ? 'failed'
          : 'pending';
      const nextMessage =
        data.statusMessage ||
        (nextBvn
          ? 'BVN retrieved and saved to your history.'
          : nextStatus === 'failed'
            ? 'This retrieval request could not be completed.'
            : 'Still processing. Check again shortly.');

      if (nextStatus !== record.status || nextBvn !== record.retrievedBvn || nextMessage !== record.statusMessage) {
        await updateBvnRetrievalRecord(record.docId, {
          retrievedBvn: nextBvn,
          status: nextStatus,
          statusMessage: nextMessage,
          providerTransactionId: data.providerTransactionId || record.providerTransactionId,
          providerTicketId: data.providerTicketId || record.providerTicketId,
        });
        setHistory((prev) =>
          prev.map((item) =>
            item.docId === record.docId
              ? {
                  ...item,
                  retrievedBvn: nextBvn,
                  status: nextStatus,
                  statusMessage: nextMessage,
                  providerTransactionId: data.providerTransactionId || item.providerTransactionId,
                  providerTicketId: data.providerTicketId || item.providerTicketId,
                }
              : item
          )
        );
      }

      setSyncFeedbackByDoc((prev) => ({
        ...prev,
        [record.docId]: {
          kind: nextBvn ? 'success' : nextStatus === 'failed' ? 'error' : 'info',
          text: nextMessage,
        },
      }));
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'bvn_retrieval');
      setSyncFeedbackByDoc((prev) => ({
        ...prev,
        [record.docId]: {
          kind: 'error',
          text: branded.message,
        },
      }));
      onTransactionError?.(err, 'bvn_retrieval', 0, () => {
        void handleCheckStatus(record);
      });
    } finally {
      setSyncingDocId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* LEFT COLUMN: BVN Retrieval Request Form */}
      <div className="lg:col-span-5 space-y-4">
        {/* Clean Info Card */}
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-2">
          <div className="flex items-center gap-2 text-slate-100">
            <Search className="w-4 h-4 text-sky-400 shrink-0" />
            <h3 className="text-sm font-bold">BVN retrieval request</h3>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            Enter the phone number, first name, and last name of the person it is registered to.
            Requests are processed via 3X Hub (typically completed within 24 hours if
            manual, or instant when available). Your retrieved BVN will appear in your{' '}
            <button
              type="button"
              onClick={scrollToHistory}
              className="font-bold text-sky-400 hover:text-sky-300 underline underline-offset-2 cursor-pointer"
            >
              BVN Retrieval History
            </button>
            .
          </p>
        </div>

        {/* Request Form (strictly Phone Number, First Name, Last Name — NO slip selector) */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="bvn-retrieval-phone"
                className="text-xs font-semibold text-slate-200"
              >
                Phone Number <span className="text-rose-400">*</span>
              </label>
              {phoneNumber.trim().length > 0 && (
                <span
                  className={`text-[11px] font-semibold tabular-nums ${
                    phoneValid ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {phoneValid ? `Normalized: ${normalizedPhone}` : 'Must be 11 digits (e.g. 080...)'}
                </span>
              )}
            </div>
            <input
              id="bvn-retrieval-phone"
              type="tel"
              inputMode="tel"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              placeholder="08012345678 or +2348012345678"
              autoComplete="tel"
              className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="bvn-retrieval-first-name"
                className="block text-xs font-semibold text-slate-200 mb-1.5"
              >
                First Name <span className="text-rose-400">*</span>
              </label>
              <input
                id="bvn-retrieval-first-name"
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="e.g. Musa"
                autoComplete="given-name"
                className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
              />
            </div>

            <div>
              <label
                htmlFor="bvn-retrieval-last-name"
                className="block text-xs font-semibold text-slate-200 mb-1.5"
              >
                Last Name <span className="text-rose-400">*</span>
              </label>
              <input
                id="bvn-retrieval-last-name"
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="e.g. Ibrahim"
                autoComplete="family-name"
                className="w-full px-4 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
              />
            </div>
          </div>

          {/* Transparent Fee Row */}
          <div className="rounded-xl bg-[#070D1B] border border-white/10 px-4 py-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-300">Retrieval Fee</p>
              <p className="text-[11px] text-slate-400">
                11-digit BVN number only
              </p>
            </div>
            <span className="text-base font-black text-sky-300 tabular-nums">
              ₦{fee.toLocaleString()}
            </span>
          </div>

          {/* Data Subject Consent */}
          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#070D1B] border border-white/10 cursor-pointer hover:border-sky-400/30 transition">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded accent-sky-400 cursor-pointer shrink-0"
            />
            <span className="text-xs text-slate-300 leading-relaxed">
              I acknowledge that I have obtained consent from the data subject to retrieve their
              Bank Verification Number (BVN).
            </span>
          </label>

          {/* Inline Result / Error Banner */}
          {feedback && (
            <div
              className={`rounded-2xl p-4 border space-y-2.5 ${
                feedback.kind === 'completed'
                  ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-100'
                  : feedback.kind === 'pending'
                    ? 'bg-sky-500/10 border-sky-400/30 text-sky-100'
                    : 'bg-rose-500/10 border-rose-400/30 text-rose-100'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {feedback.kind === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : feedback.kind === 'pending' ? (
                  <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1 min-w-0">
                  <p className="text-xs font-semibold leading-relaxed">{feedback.message}</p>
                  {feedback.reference && (
                    <p className="text-[11px] font-mono text-slate-300">
                      Ref: {feedback.reference}
                    </p>
                  )}
                  {feedback.refunded && (
                    <p className="text-[11px] font-semibold text-emerald-300">
                      Your wallet debit was automatically refunded.
                    </p>
                  )}
                </div>
              </div>

              {feedback.kind === 'completed' && feedback.retrievedBvn && (
                <div className="pt-2 border-t border-emerald-400/20 space-y-2.5">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-bold text-emerald-300/80">
                      Retrieved BVN Number
                    </p>
                    <p className="text-xl font-black font-mono tracking-[0.14em] text-white tabular-nums mt-0.5">
                      {feedback.retrievedBvn}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyBvn(feedback.retrievedBvn!, 'banner')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs transition cursor-pointer"
                    >
                      {copiedBvnKey === 'banner' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedBvnKey === 'banner' ? 'Copied!' : 'Copy BVN'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onVerifyBvnSlip(feedback.retrievedBvn!)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#070D1B] hover:bg-white/10 border border-emerald-400/35 text-emerald-200 font-bold text-xs transition cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Verify / Print BVN Slip
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Submit & Fund Buttons */}
          <div className="space-y-2.5">
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3.5 px-5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-extrabold text-sm tracking-wide transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Submitting Request...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Retrieve BVN (₦{fee.toLocaleString()})</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenFundWallet}
              className="w-full py-2.5 px-4 rounded-xl bg-[#070D1B] hover:bg-white/[0.06] border border-white/10 text-sky-300 font-semibold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span className="tabular-nums">
                Top Up Wallet (Balance: ₦{walletBalance.toLocaleString()})
              </span>
            </button>
          </div>
        </form>
      </div>

      {/* RIGHT COLUMN: Dedicated BVN Retrieval History */}
      <div
        ref={historySectionRef}
        id="bvn-retrieval-history-section"
        className="lg:col-span-7 rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/12 border border-sky-400/20 text-sky-300 flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-50">
                BVN Retrieval History
              </h3>
              <p className="text-[11px] text-slate-400 tabular-nums">
                {history.length} saved {history.length === 1 ? 'record' : 'records'} · Permanent
                Firebase archive
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadHistory()}
            disabled={loadingHistory}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0D1629] hover:bg-white/[0.08] border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loadingHistory ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {pendingSyncItems.length > 0 && (
          <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-3.5 py-2.5 flex items-center gap-2 text-xs text-sky-200">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
            <span>
              Syncing {pendingSyncItems.length} in-progress BVN retrieval{' '}
              {pendingSyncItems.length === 1 ? 'request' : 'requests'} with Firebase…
            </span>
          </div>
        )}

        {(loadingHistory || !hasLoadedHistory) && history.length === 0 ? (
          <div className="space-y-3" aria-label="Loading BVN retrieval history">
            {[0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="rounded-xl bg-[#0D1629] border border-white/[0.08] p-4 space-y-2.5 animate-pulse"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-3.5 w-40 rounded bg-white/[0.08]" />
                  <div className="h-3 w-20 rounded bg-white/[0.06]" />
                </div>
                <div className="h-3 w-56 max-w-full rounded bg-white/[0.05]" />
              </div>
            ))}
          </div>
        ) : history.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <Search className="w-7 h-7 text-slate-600 mx-auto" />
            <p className="text-sm font-semibold text-slate-300">No BVN retrieval requests yet</p>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Submit a registered phone number, first name, and last name on the left. Retrieved
              11-digit BVN numbers are stored here permanently.
            </p>
          </div>
        ) : (
          <div className="space-y-3 max-h-[620px] overflow-y-auto pr-1">
            {history.map((rec) => {
              const isCompleted = rec.status === 'completed' && Boolean(rec.retrievedBvn);
              const isFailed = rec.status === 'failed';
              const isPending = !isCompleted && !isFailed;
              const isSyncing = syncingDocId === rec.docId;
              const syncMsg = syncFeedbackByDoc[rec.docId];

              return (
                <div
                  key={rec.docId}
                  className="rounded-xl bg-[#0D1629] border border-white/[0.08] p-4 space-y-3"
                >
                  {/* Header row: Subject name + Status */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-100 truncate">
                        {rec.firstName} {rec.lastName}
                      </p>
                      <p className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                        {rec.phoneNumber} · ₦{rec.amount.toLocaleString()} · {rec.createdAt}
                      </p>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 text-xs font-bold ${
                        isCompleted
                          ? 'text-emerald-400'
                          : isFailed
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : isFailed ? (
                        <AlertCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isCompleted ? 'Completed' : isFailed ? 'Failed' : 'Pending (24h)'}
                      </span>
                    </span>
                  </div>

                  {/* Completed BVN Number Display + One-Click Copy + Verify Slip Shortcut */}
                  {isCompleted && rec.retrievedBvn && (
                    <div className="rounded-xl bg-[#070D1B] border border-emerald-400/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider font-bold text-emerald-400/90">
                          Retrieved BVN Number
                        </p>
                        <p className="text-lg sm:text-xl font-black font-mono tracking-[0.14em] text-white tabular-nums mt-0.5">
                          {rec.retrievedBvn}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopyBvn(rec.retrievedBvn!, rec.docId)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs transition cursor-pointer"
                        >
                          {copiedBvnKey === rec.docId ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedBvnKey === rec.docId ? 'Copied' : 'Copy BVN'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onVerifyBvnSlip(rec.retrievedBvn!)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 font-bold text-xs transition cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Verify / Print BVN Slip</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Pending Row: Status note + Check Status / Sync */}
                  {isPending && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {rec.statusMessage ||
                          'Processing your request. Most requests complete within 24 hours.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleCheckStatus(rec)}
                        disabled={isSyncing}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-bold text-xs transition cursor-pointer shrink-0 disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                        <span>{isSyncing ? 'Checking...' : 'Check Status / Sync'}</span>
                      </button>
                    </div>
                  )}

                  {/* Failed Note */}
                  {isFailed && rec.statusMessage && (
                    <p className="text-xs text-rose-300 leading-relaxed">{rec.statusMessage}</p>
                  )}

                  {/* Inline sync feedback if user clicked Check Status / Sync */}
                  {syncMsg && (
                    <p
                      className={`text-[11px] font-medium ${
                        syncMsg.kind === 'success'
                          ? 'text-emerald-400'
                          : syncMsg.kind === 'error'
                            ? 'text-rose-400'
                            : 'text-sky-300'
                      }`}
                    >
                      {syncMsg.text}
                    </p>
                  )}

                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 pt-1 border-t border-white/[0.05]">
                    <span className="truncate">Ref: {rec.reference}</span>
                    {rec.providerTicketId && (
                      <span className="shrink-0">Ticket: {rec.providerTicketId}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
