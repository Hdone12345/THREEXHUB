import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  History,
  Loader2,
  Printer,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { get3XHubErrorMessage, type HubErrorServiceType } from '../../lib/hubErrors';
import { apiFetch } from '../services/apiClient';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';
import {
  buildBrandedPdfFilename,
  downloadOfficialPdfBlob,
  printOfficialPdfBlob,
} from './VerifiedSlipModal';

import AsyncServiceHistoryCard, {
  type AsyncExtraField,
  type AsyncServiceJobRecord,
} from './AsyncServiceHistoryCard';

type IpeJobItem = AsyncServiceJobRecord;

export interface IpeClearancePageProps {
  variant?: 'ipe' | 'ipe_modification';
  authSessionToken?: string | null;
  walletBalance: number;
  defaultFee?: number;
  onWalletUpdated: (
    newBalance: number,
    transactions?: Array<{
      id: string;
      reference: string;
      type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
      description: string;
      amount: number;
      status: 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
      timestamp: string;
    }>
  ) => void;
  onOpenFundWallet: () => void;
  onRequestPinAction: (
    title: string,
    targetSummary: string,
    actionFee: number,
    executor: (pin: string) => Promise<{ ok: boolean; error?: string }>
  ) => void;
  onServiceResult?: (result: {
    serviceLabel: string;
    status: 'success' | 'pending' | 'error';
    reference?: string;
    message: string;
    verifiedAt?: string;
    entries?: Array<{ key: string; value: string }>;
    officialPdfBase64?: string | null;
    pdfFilename?: string;
  }) => void;
  onTransactionSuccess?: (payload: TransactionSuccessPayload) => void;
  onTransactionError?: (
    rawError: unknown,
    serviceType: HubErrorServiceType,
    refundedAmount?: number,
    onRetry?: () => void,
    adminDebug?: AdminErrorDebugInfo | null
  ) => void;
  onRecordHistory?: (entry: {
    reference: string;
    serviceId: string;
    serviceLabel: string;
    inputSummary: string;
    description: string;
    fee: number;
    newBalance?: number;
  }) => void;
}

function parseBulkTrackingIds(raw: string): {
  valid: string[];
  invalid: string[];
  truncated: boolean;
} {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);

  const valid: string[] = [];
  const seen = new Set<string>();
  const invalid: string[] = [];

  for (const token of tokens) {
    if (/^[A-Z0-9-]{6,40}$/.test(token)) {
      if (!seen.has(token)) {
        seen.add(token);
        valid.push(token);
      }
    } else {
      invalid.push(token);
    }
  }

  return {
    valid: valid.slice(0, 50),
    invalid,
    truncated: valid.length > 50,
  };
}

function extractResultEntries(data: unknown): Array<{ key: string; value: string }> {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const entries: Array<{ key: string; value: string }> = [];
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (
      k === 'pdf_base64' ||
      k === 'slip_pdf' ||
      k === 'api_key' ||
      v === null ||
      v === undefined ||
      v === '' ||
      typeof v === 'object'
    ) {
      continue;
    }
    entries.push({ key: k.replace(/_/g, ' '), value: String(v) });
  }
  return entries.slice(0, 20);
}

export default function IpeClearancePage({
  variant = 'ipe',
  authSessionToken,
  walletBalance,
  defaultFee = 800,
  onWalletUpdated,
  onOpenFundWallet,
  onRequestPinAction,
  onServiceResult,
  onTransactionSuccess,
  onTransactionError,
  onRecordHistory,
}: IpeClearancePageProps) {
  const isModVariant = variant === 'ipe_modification';
  const serviceTitle = isModVariant ? 'IPE Modification Clearance' : 'IPE Clearance';
  const methodLabel = isModVariant ? 'Modification Tracking ID' : 'Tracking ID';

  const [viewMode, setViewMode] = useState<'form' | 'history'>('form');
  const [submissionMode, setSubmissionMode] = useState<'one' | 'bulk'>('one');
  const [singleTrackingId, setSingleTrackingId] = useState('');
  const [bulkTrackingInput, setBulkTrackingInput] = useState('');

  const [unitFee, setUnitFee] = useState<number>(defaultFee);
  const [submitting, setSubmitting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ current: number; total: number } | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'pending' | 'error';
    text: string;
  } | null>(null);

  const [jobs, setJobs] = useState<IpeJobItem[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [checkingJobId, setCheckingJobId] = useState<string | null>(null);

  useEffect(() => {
    setUnitFee(defaultFee);
    setViewMode('form');
    setFeedback(null);
  }, [variant, defaultFee]);

  const loadPriceAndJobs = useCallback(async () => {
    setLoadingJobs(true);
    try {
      const [svcRes, jobsRes] = await Promise.all([
        apiFetch('/api/verifyplatform/services', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }).catch(() => null),
        apiFetch('/api/verifyplatform/async-jobs', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }).catch(() => null),
      ]);

      if (svcRes && svcRes.ok) {
        const data = (await svcRes.json().catch(() => ({}))) as {
          asyncServices?: Array<{ code: string; fee: number }>;
        };
        const found = (data.asyncServices || []).find((s) => s.code === variant);
        if (found && typeof found.fee === 'number' && found.fee > 0) {
          setUnitFee(found.fee);
        }
      }

      if (jobsRes && jobsRes.ok) {
        const data = (await jobsRes.json().catch(() => ({}))) as {
          jobs?: IpeJobItem[];
        };
        if (Array.isArray(data.jobs)) {
          setJobs(data.jobs.filter((j) => j.jobType === variant));
        }
      }
    } finally {
      setLoadingJobs(false);
    }
  }, [authSessionToken, variant]);

  useEffect(() => {
    void loadPriceAndJobs();
  }, [loadPriceAndJobs]);

  const cleanSingleTrackingId = useMemo(
    () => singleTrackingId.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40),
    [singleTrackingId]
  );
  const isSingleValid = /^[A-Z0-9-]{6,40}$/.test(cleanSingleTrackingId);
  const bulkParsed = useMemo(() => parseBulkTrackingIds(bulkTrackingInput), [bulkTrackingInput]);

  const trackingTargets = useMemo(
    () =>
      submissionMode === 'one'
        ? isSingleValid
          ? [cleanSingleTrackingId]
          : []
        : bulkParsed.valid,
    [submissionMode, isSingleValid, cleanSingleTrackingId, bulkParsed.valid]
  );

  const totalCost = useMemo(
    () => unitFee * Math.max(1, trackingTargets.length),
    [unitFee, trackingTargets.length]
  );

  const canSubmit = trackingTargets.length > 0 && !submitting;

  const handleSubmitIpe = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (submissionMode === 'one' && !isSingleValid) {
      setFeedback({
        tone: 'error',
        text: 'Please enter a valid NIMC Tracking ID (6–40 letters or digits).',
      });
      return;
    }

    if (submissionMode === 'bulk' && bulkParsed.valid.length === 0) {
      setFeedback({
        tone: 'error',
        text: 'Please enter at least one valid NIMC Tracking ID (up to 50).',
      });
      return;
    }

    if (walletBalance < totalCost) {
      setFeedback({
        tone: 'error',
        text: `Insufficient wallet balance. Required: ₦${totalCost.toLocaleString()} · Available: ₦${walletBalance.toLocaleString()}.`,
      });
      return;
    }

    const targets = [...trackingTargets];
    const targetSummary =
      targets.length === 1
        ? `${methodLabel} ${targets[0]}`
        : `${targets.length} Tracking IDs · ${serviceTitle}`;

    // Uses the exact same universal 4-digit Transaction PIN popup modal as NIN Verification
    onRequestPinAction(
      targets.length === 1 ? serviceTitle : `Bulk ${serviceTitle} (${targets.length})`,
      targetSummary,
      totalCost,
      async (enteredPin: string) => {
        setSubmitting(true);
        setFeedback(null);

        const submittedJobs: IpeJobItem[] = [];
        let firstError = '';
        let firstAdminDebug: AdminErrorDebugInfo | null = null;
        let totalRefunded = 0;

        try {
          for (let i = 0; i < targets.length; i += 1) {
            const trackingId = targets[i];
            if (targets.length > 1) {
              setBulkProgress({ current: i + 1, total: targets.length });
            }

            const res = await apiFetch('/api/verifyplatform/async-submit', {
              method: 'POST',
              tokenOverride: authSessionToken ?? undefined,
              body: JSON.stringify({
                jobType: variant,
                trackingId,
                transactionPin: enteredPin,
              }),
            });

            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              code?: string;
              error?: string;
              message?: string;
              reference?: string;
              refunded?: boolean;
              refundedAmount?: number;
              walletBalance?: number;
              adminDebug?: AdminErrorDebugInfo | null;
              transaction?: {
                id: string;
                reference: string;
                type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
                description: string;
                amount: number;
                status: 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
                timestamp: string;
              };
              transactions?: Array<{
                id: string;
                reference: string;
                type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
                description: string;
                amount: number;
                status: 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
                timestamp: string;
              }>;
              job?: IpeJobItem;
            };

            if (typeof data.walletBalance === 'number') {
              const txs = Array.isArray(data.transactions)
                ? data.transactions
                : data.transaction
                  ? [data.transaction]
                  : undefined;
              onWalletUpdated(data.walletBalance, txs);
            }

            if (
              data.code === 'INVALID_PIN' ||
              data.code === 'PIN_NOT_SET' ||
              data.code === 'PIN_INVALID' ||
              data.code === 'PIN_REQUIRED' ||
              (res.status === 403 && /pin/i.test(String(data.error || '')))
            ) {
              return {
                ok: false,
                error: String(data.error || 'Incorrect 4-digit Transaction PIN.'),
              };
            }

            if (!res.ok) {
              const refundedAmt = data.refunded
                ? typeof data.refundedAmount === 'number'
                  ? data.refundedAmount
                  : unitFee
                : 0;
              totalRefunded += refundedAmt;
              if (!firstError) {
                firstError = data.error || `HTTP ${res.status}`;
                firstAdminDebug = data.adminDebug || null;
              }
              continue;
            }

            const nowIso = new Date().toISOString();
            const createdJob: IpeJobItem = data.job || {
              id: data.reference || `IPE-${Date.now()}-${i}`,
              reference: data.reference || `IPE-${Date.now()}-${i}`,
              jobType: variant,
              serviceLabel: serviceTitle,
              status: 'pending',
              targetSummary: trackingId,
              rawTarget: trackingId,
              requestType: methodLabel,
              fee: unitFee,
              balanceBefore:
                typeof data.walletBalance === 'number'
                  ? Math.round((data.walletBalance + unitFee) * 100) / 100
                  : undefined,
              balanceAfter: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
              statusMessage: data.message || `${serviceTitle} submitted successfully.`,
              message: data.message || `${serviceTitle} submitted successfully.`,
              submittedAt: new Date().toLocaleString(),
              submittedAtIso: nowIso,
            };

            submittedJobs.push(createdJob);
            setJobs((prev) => [
              createdJob,
              ...prev.filter((item) => item.reference !== createdJob.reference),
            ]);

            onRecordHistory?.({
              reference: createdJob.reference,
              serviceId: variant,
              serviceLabel: serviceTitle,
              inputSummary: trackingId,
              description: `${serviceTitle} (${trackingId})`,
              fee: unitFee,
              newBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
            });
          }

          if (submittedJobs.length === 0) {
            const branded = get3XHubErrorMessage(
              firstError || `${serviceTitle} request failed`,
              'ipe',
              totalRefunded
            );
            setFeedback({ tone: 'error', text: branded.message });
            onServiceResult?.({
              serviceLabel: serviceTitle,
              status: 'error',
              message: branded.message,
            });
            onTransactionError?.(
              firstError || `${serviceTitle} request failed`,
              'ipe',
              totalRefunded,
              undefined,
              firstAdminDebug
            );
            return { ok: true };
          }

          const latestJob = submittedJobs[submittedJobs.length - 1];
          const successMsg =
            submittedJobs.length === 1
              ? `${serviceTitle} submitted for Tracking ID ${targets[0]}. Check clearance status free in IPE History.`
              : `Submitted ${submittedJobs.length} of ${targets.length} ${serviceTitle} requests successfully.`;

          setSingleTrackingId('');
          setBulkTrackingInput('');
          setFeedback({ tone: 'success', text: successMsg });

          onServiceResult?.({
            serviceLabel: serviceTitle,
            status: latestJob.status === 'completed' ? 'success' : 'pending',
            reference: latestJob.reference,
            message: successMsg,
            verifiedAt: latestJob.submittedAt,
            entries: [
              { key: methodLabel, value: latestJob.targetSummary },
              { key: 'Submitted Count', value: String(submittedJobs.length) },
              ...(latestJob.providerTransactionId
                ? [{ key: 'Transaction ID', value: latestJob.providerTransactionId }]
                : []),
              ...extractResultEntries(latestJob.resultData),
            ],
            officialPdfBase64: latestJob.officialPdfBase64 || null,
            pdfFilename: latestJob.officialPdfBase64
              ? buildBrandedPdfFilename(latestJob.targetSummary, 'IPE CLEARANCE')
              : undefined,
          });

          onTransactionSuccess?.({
            title: 'Order Submitted Successfully!',
            message: successMsg,
            reference: latestJob.reference,
            amount: unitFee * submittedJobs.length,
            serviceId: 'ipe_clearance',
            serviceName: 'IPE Clearance',
            theme: 'teal',
            statusLabel: latestJob.status === 'completed' ? 'Completed' : 'Submitted',
            dateLabel: latestJob.submittedAt,
            isManualOrder: true,
            pdfBase64: latestJob.officialPdfBase64 || null,
            pdfFilename: latestJob.officialPdfBase64
              ? buildBrandedPdfFilename(latestJob.targetSummary, 'IPE CLEARANCE')
              : undefined,
            details: [
              { label: 'Tracking ID', value: latestJob.targetSummary },
              { label: 'Submitted Count', value: String(submittedJobs.length) },
            ],
            primaryButtonLabel: 'View Receipt',
            secondaryButtonLabel: 'New Request',
            onPrimaryAction: () => {
              setViewMode('history');
              void loadPriceAndJobs();
            },
            onSecondaryAction: () => {
              setFeedback(null);
            },
          });

          return { ok: true };
        } catch (err) {
          const branded = get3XHubErrorMessage(err, 'ipe');
          setFeedback({ tone: 'error', text: branded.message });
          onTransactionError?.(err, 'ipe', 0);
          return { ok: true };
        } finally {
          setSubmitting(false);
          setBulkProgress(null);
        }
      }
    );
  };

  const handleCheckJobStatus = async (job: IpeJobItem) => {
    setCheckingJobId(job.id);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/verifyplatform/async-status', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          jobId: job.id,
          jobType: variant,
          transactionId: job.providerTransactionId || job.reference,
          ticketId: job.providerTicketId || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        error?: string;
        officialPdfBase64?: string | null;
        pdf_base64?: string | null;
        job?: IpeJobItem;
      };
      if (!res.ok) {
        const branded = get3XHubErrorMessage(data.error || `HTTP ${res.status}`, 'ipe');
        setFeedback({ tone: 'error', text: branded.message });
        return;
      }
      const updated = data.job
        ? {
            ...data.job,
            officialPdfBase64:
              data.job.officialPdfBase64 || data.officialPdfBase64 || data.pdf_base64 || null,
          }
        : null;
      if (updated) {
        setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      }
      setFeedback({
        tone: 'success',
        text: `Status: ${String(data.status || 'checked').toUpperCase()} — ${data.message || 'Updated successfully.'}`,
      });
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'ipe');
      setFeedback({ tone: 'error', text: branded.message });
    } finally {
      setCheckingJobId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Top Utility Strip (IPE Clearance-Only Controls) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 text-slate-200 font-semibold tabular-nums">
            <Wallet className="w-3.5 h-3.5 text-orange-400" />
            <span className="text-slate-400">Wallet:</span>
            <span className="font-extrabold text-white">₦{walletBalance.toLocaleString()}</span>
          </div>
          <button
            type="button"
            onClick={onOpenFundWallet}
            className="px-3 py-1.5 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-400/35 text-orange-300 font-bold text-xs transition cursor-pointer"
          >
            Fund Wallet
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            if (viewMode === 'form') {
              setViewMode('history');
              void loadPriceAndJobs();
            } else {
              setViewMode('form');
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#070D1B] hover:bg-white/[0.08] border border-white/15 text-xs font-bold text-slate-200 transition cursor-pointer"
        >
          {viewMode === 'form' ? (
            <>
              <History className="w-3.5 h-3.5 text-orange-400" />
              <span>IPE History ({jobs.length})</span>
            </>
          ) : (
            <>
              <ArrowLeft className="w-3.5 h-3.5 text-orange-400" />
              <span>Back to {serviceTitle}</span>
            </>
          )}
        </button>
      </div>

      {viewMode === 'history' ? (
        /* IPE Clearance-Only History & Free Status Tracker */
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">{serviceTitle} History</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Poll clearance status free anytime to get your new NIN and updated tracking ID.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadPriceAndJobs()}
              disabled={loadingJobs}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingJobs ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {feedback && (
            <div
              className={`rounded-xl px-4 py-3 border text-xs font-semibold flex items-center gap-2 ${
                feedback.tone === 'error'
                  ? 'bg-rose-500/10 border-rose-400/35 text-rose-200'
                  : 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
              }`}
            >
              {feedback.tone === 'error' ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {loadingJobs && jobs.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-orange-400" />
              <span>Loading IPE clearance history...</span>
            </div>
          ) : jobs.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <ClipboardCheck className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">No IPE clearance requests yet</p>
              <p className="text-xs text-slate-500">
                Submit a tracking ID to start an IPE clearance and track its status here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job, idx) => {
                const slipFileName = buildBrandedPdfFilename(
                  job.targetSummary || job.reference,
                  'IPE CLEARANCE'
                );
                const resultEntries: AsyncExtraField[] = extractResultEntries(job.resultData)
                  .filter(
                    (e) =>
                      !['status', 'message', 'success', 'ticket id', 'transaction id'].includes(
                        e.key.toLowerCase()
                      )
                  )
                  .slice(0, 6)
                  .map((e) => ({
                    label: e.key,
                    value: e.value,
                    mono: /nin|tracking|id|ref/i.test(e.key),
                    copyable: /nin|tracking/i.test(e.key),
                    highlight: /nin|new.*tracking/i.test(e.key),
                  }));
                return (
                  <AsyncServiceHistoryCard
                    key={job.id}
                    job={job}
                    serviceKind="ipe"
                    defaultFee={unitFee}
                    defaultExpanded={idx === 0}
                    checking={checkingJobId === job.id}
                    extraFields={resultEntries}
                    onCheckStatus={(item) => void handleCheckJobStatus(item)}
                    onDownloadPdf={(item) => {
                      if (item.officialPdfBase64) {
                        downloadOfficialPdfBlob(item.officialPdfBase64, slipFileName);
                      }
                    }}
                    onPrintPdf={(item) => {
                      if (item.officialPdfBase64) {
                        printOfficialPdfBlob(item.officialPdfBase64);
                      }
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Dedicated Submit IPE Clearance Card Matching Reference Screenshot */
        <form onSubmit={handleSubmitIpe} className="space-y-4">
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-6 space-y-4">
            {/* Title & Subtitle */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-5 h-5 text-orange-400 shrink-0" />
                <h3 className="text-base font-extrabold text-white">
                  {isModVariant ? 'Submit IPE modification clearance' : 'Submit IPE clearance'}
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Submit {serviceTitle.toLowerCase()} using the tracking ID method. Enter the
                required details below to continue.
              </p>
            </div>

            {/* Method Selector Card (Tracking ID + Price) */}
            <div className="flex items-center justify-between gap-3 px-4 py-3.5 rounded-2xl border-2 border-orange-400 bg-orange-500/10 shadow-[0_0_20px_rgba(249,115,22,0.12)]">
              <div className="space-y-0.5">
                <p className="text-sm font-extrabold text-white">{methodLabel}</p>
                <p className="text-xs font-extrabold text-orange-400 tabular-nums">
                  ₦{unitFee.toLocaleString()}
                </p>
              </div>
              <span
                className="w-5 h-5 rounded-full border-2 border-orange-400 flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />
              </span>
            </div>

            {/* One vs Bulk Radio Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  setSubmissionMode('one');
                  setFeedback(null);
                }}
                className={`flex items-center justify-between gap-3 text-left px-4 py-3.5 rounded-2xl border-2 transition cursor-pointer ${
                  submissionMode === 'one'
                    ? 'border-orange-400 bg-orange-500/10'
                    : 'border-white/10 bg-[#0D1629] hover:border-white/25 hover:bg-[#111D35]'
                }`}
              >
                <div className="space-y-0.5">
                  <p className="text-sm font-extrabold text-white">One</p>
                  <p className="text-xs font-semibold text-orange-400">
                    Submit a single tracking ID
                  </p>
                </div>
                <span
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    submissionMode === 'one' ? 'border-orange-400' : 'border-slate-600'
                  }`}
                  aria-hidden="true"
                >
                  {submissionMode === 'one' && (
                    <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />
                  )}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSubmissionMode('bulk');
                  setFeedback(null);
                }}
                className={`flex items-center justify-between gap-3 text-left px-4 py-3.5 rounded-2xl border-2 transition cursor-pointer ${
                  submissionMode === 'bulk'
                    ? 'border-orange-400 bg-orange-500/10'
                    : 'border-white/10 bg-[#0D1629] hover:border-white/25 hover:bg-[#111D35]'
                }`}
              >
                <div className="space-y-0.5">
                  <p className="text-sm font-extrabold text-white">Bulk</p>
                  <p className="text-xs font-semibold text-orange-400">Many at once, up to 50</p>
                </div>
                <span
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                    submissionMode === 'bulk' ? 'border-orange-400' : 'border-slate-600'
                  }`}
                  aria-hidden="true"
                >
                  {submissionMode === 'bulk' && (
                    <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />
                  )}
                </span>
              </button>
            </div>

            {/* Tracking ID Input Only (Universal Transaction PIN Modal opens on Submit) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="ipe-clearance-tracking"
                  className="text-xs font-bold text-slate-300"
                >
                  {submissionMode === 'one'
                    ? methodLabel
                    : `${methodLabel}s (Up to 50, separated by line or comma)`}
                </label>
                {submissionMode === 'one' && cleanSingleTrackingId.length > 0 && (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      isSingleValid ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {cleanSingleTrackingId.length} chars
                  </span>
                )}
                {submissionMode === 'bulk' && bulkTrackingInput.trim().length > 0 && (
                  <span className="text-[11px] font-semibold text-emerald-400 tabular-nums">
                    {bulkParsed.valid.length} valid
                    {bulkParsed.invalid.length > 0 ? ` · ${bulkParsed.invalid.length} invalid` : ''}
                    {bulkParsed.truncated ? ' (capped at 50)' : ''}
                  </span>
                )}
              </div>

              {submissionMode === 'one' ? (
                <input
                  id="ipe-clearance-tracking"
                  type="text"
                  maxLength={40}
                  value={cleanSingleTrackingId}
                  onChange={(e) => {
                    setSingleTrackingId(e.target.value.toUpperCase());
                    setFeedback(null);
                  }}
                  placeholder="Enter tracking ID"
                  className="w-full px-4 py-3.5 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono uppercase tracking-wider text-white placeholder-slate-500 focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-400/20"
                />
              ) : (
                <textarea
                  id="ipe-clearance-tracking"
                  rows={4}
                  value={bulkTrackingInput}
                  onChange={(e) => {
                    setBulkTrackingInput(e.target.value.toUpperCase());
                    setFeedback(null);
                  }}
                  placeholder={'0A1B2C3D4E5F6G7\n9H8I7J6K5L4M3N2'}
                  className="w-full px-4 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono uppercase text-white placeholder-slate-500 focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-400/20 resize-y"
                />
              )}
            </div>

            {/* You Pay Summary Bar */}
            <div className="rounded-2xl bg-[#0D1629] border border-white/10 px-4 py-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-400">You pay</p>
                <p className="text-xl sm:text-2xl font-black text-white tabular-nums mt-0.5">
                  ₦{totalCost.toLocaleString()}
                </p>
                {submissionMode === 'bulk' && trackingTargets.length > 1 && (
                  <p className="text-[11px] text-orange-300 font-semibold tabular-nums">
                    {trackingTargets.length} Tracking IDs × ₦{unitFee.toLocaleString()}
                  </p>
                )}
              </div>
              <span className="text-xs font-semibold text-slate-400 text-right">
                Charged from your wallet
              </span>
            </div>

            {/* Inline Status Feedback */}
            {feedback && (
              <div
                className={`rounded-xl px-4 py-3 border text-xs font-semibold flex items-start gap-2.5 ${
                  feedback.tone === 'error'
                    ? 'bg-rose-500/10 border-rose-400/35 text-rose-200'
                    : feedback.tone === 'pending'
                      ? 'bg-sky-500/10 border-sky-400/35 text-sky-200'
                      : 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
                }`}
              >
                {feedback.tone === 'error' ? (
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                ) : feedback.tone === 'pending' ? (
                  <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                )}
                <span className="leading-relaxed">{feedback.text}</span>
              </div>
            )}

            {/* Full-Width "Submit IPE clearance" CTA */}
            <button
              type="submit"
              disabled={!canSubmit}
              className={`w-full py-4 px-6 rounded-2xl font-extrabold text-sm sm:text-base transition flex items-center justify-center gap-2 ${
                canSubmit
                  ? 'bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 text-white shadow-[0_10px_28px_rgba(249,115,22,0.3)] active:scale-[0.99] cursor-pointer'
                  : 'bg-orange-500/35 text-orange-100/70 cursor-not-allowed'
              }`}
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    {bulkProgress
                      ? `Submitting (${bulkProgress.current} of ${bulkProgress.total})...`
                      : 'Submitting IPE clearance...'}
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4.5 h-4.5" />
                  <span>
                    {isModVariant ? 'Submit IPE modification clearance' : 'Submit IPE clearance'}
                  </span>
                </>
              )}
            </button>
          </div>

          {jobs.length > 0 && (
            <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">Recent {serviceTitle} Requests</h3>
                  <p className="text-xs text-slate-400">
                    Tap any request to expand full transaction &amp; clearance response details.
                  </p>
                </div>
                {jobs.length > 3 && (
                  <button
                    type="button"
                    onClick={() => setViewMode('history')}
                    className="text-xs font-bold text-orange-400 hover:text-orange-300 cursor-pointer"
                  >
                    View all ({jobs.length})
                  </button>
                )}
              </div>
              <div className="space-y-3">
                {jobs.slice(0, 3).map((job, idx) => {
                  const slipFileName = buildBrandedPdfFilename(
                    job.targetSummary || job.reference,
                    'IPE CLEARANCE'
                  );
                  const resultEntries: AsyncExtraField[] = extractResultEntries(job.resultData)
                    .filter(
                      (e) =>
                        !['status', 'message', 'success', 'ticket id', 'transaction id'].includes(
                          e.key.toLowerCase()
                        )
                    )
                    .slice(0, 6)
                    .map((e) => ({
                      label: e.key,
                      value: e.value,
                      mono: /nin|tracking|id|ref/i.test(e.key),
                      copyable: /nin|tracking/i.test(e.key),
                      highlight: /nin|new.*tracking/i.test(e.key),
                    }));
                  return (
                    <AsyncServiceHistoryCard
                      key={job.id}
                      job={job}
                      serviceKind="ipe"
                      defaultFee={unitFee}
                      defaultExpanded={idx === 0}
                      checking={checkingJobId === job.id}
                      extraFields={resultEntries}
                      onCheckStatus={(item) => void handleCheckJobStatus(item)}
                      onDownloadPdf={(item) => {
                        if (item.officialPdfBase64) {
                          downloadOfficialPdfBlob(item.officialPdfBase64, slipFileName);
                        }
                      }}
                      onPrintPdf={(item) => {
                        if (item.officialPdfBase64) {
                          printOfficialPdfBlob(item.officialPdfBase64);
                        }
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
