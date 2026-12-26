import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  PencilLine,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { get3XHubErrorMessage, type HubErrorServiceType } from '../../lib/hubErrors';
import { apiFetch } from '../services/apiClient';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';

import AsyncServiceHistoryCard, {
  type AsyncServiceJobRecord,
} from './AsyncServiceHistoryCard';

const VALIDATION_TYPES = [
  'No Record Found',
  'SIM Validation',
  'Bank Validation',
  'Modification Validation',
  'Photographic Error',
] as const;

type ValidationProblemType = (typeof VALIDATION_TYPES)[number];

type ValidationJobItem = AsyncServiceJobRecord;

export interface NinValidationPageProps {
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

function parseBulkNins(raw: string): { valid: string[]; invalid: string[]; truncated: boolean } {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const valid: string[] = [];
  const seen = new Set<string>();
  const invalid: string[] = [];

  for (const token of tokens) {
    const digits = token.replace(/\D/g, '');
    if (/^\d{11}$/.test(digits)) {
      if (!seen.has(digits)) {
        seen.add(digits);
        valid.push(digits);
      }
    } else {
      invalid.push(token);
    }
  }

  const truncated = valid.length > 50;
  return {
    valid: valid.slice(0, 50),
    invalid,
    truncated,
  };
}

export default function NinValidationPage({
  authSessionToken,
  walletBalance,
  defaultFee = 1000,
  onWalletUpdated,
  onOpenFundWallet,
  onRequestPinAction,
  onServiceResult,
  onTransactionSuccess,
  onTransactionError,
  onRecordHistory,
}: NinValidationPageProps) {
  const [viewMode, setViewMode] = useState<'form' | 'history'>('form');
  const [validationType, setValidationType] = useState<ValidationProblemType>('No Record Found');
  const [submissionMode, setSubmissionMode] = useState<'one' | 'bulk'>('one');
  const [singleNin, setSingleNin] = useState('');
  const [bulkNinsInput, setBulkNinsInput] = useState('');

  const [unitFee, setUnitFee] = useState<number>(defaultFee);
  const [submitting, setSubmitting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ current: number; total: number } | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'pending' | 'error';
    text: string;
  } | null>(null);

  const [jobs, setJobs] = useState<ValidationJobItem[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [checkingJobId, setCheckingJobId] = useState<string | null>(null);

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
        const found = (data.asyncServices || []).find((s) => s.code === 'validation');
        if (found && typeof found.fee === 'number' && found.fee > 0) {
          setUnitFee(found.fee);
        }
      }

      if (jobsRes && jobsRes.ok) {
        const data = (await jobsRes.json().catch(() => ({}))) as {
          jobs?: ValidationJobItem[];
        };
        if (Array.isArray(data.jobs)) {
          setJobs(data.jobs.filter((j) => j.jobType === 'validation'));
        }
      }
    } finally {
      setLoadingJobs(false);
    }
  }, [authSessionToken]);

  useEffect(() => {
    void loadPriceAndJobs();
  }, [loadPriceAndJobs]);

  const cleanSingleNin = useMemo(() => singleNin.replace(/\D/g, '').slice(0, 11), [singleNin]);
  const isSingleValid = /^\d{11}$/.test(cleanSingleNin);
  const bulkParsed = useMemo(() => parseBulkNins(bulkNinsInput), [bulkNinsInput]);

  const ninTargets = useMemo(
    () => (submissionMode === 'one' ? (isSingleValid ? [cleanSingleNin] : []) : bulkParsed.valid),
    [submissionMode, isSingleValid, cleanSingleNin, bulkParsed.valid]
  );

  const totalCost = useMemo(
    () => unitFee * Math.max(1, ninTargets.length),
    [unitFee, ninTargets.length]
  );

  const canSubmit = ninTargets.length > 0 && !submitting;

  const handleSubmitRequest = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (submissionMode === 'one' && !isSingleValid) {
      setFeedback({ tone: 'error', text: 'Please enter a valid 11-digit NIN number.' });
      return;
    }

    if (submissionMode === 'bulk' && bulkParsed.valid.length === 0) {
      setFeedback({
        tone: 'error',
        text: 'Please enter at least one valid 11-digit NIN (up to 50 NINs).',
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

    const targets = [...ninTargets];
    const selectedProblem = validationType;
    const targetSummary =
      targets.length === 1
        ? `NIN ${targets[0].slice(0, 3)}*****${targets[0].slice(-3)} · ${selectedProblem}`
        : `${targets.length} NINs · ${selectedProblem}`;

    // Use the exact same universal 4-digit Transaction PIN popup modal as NIN Verification
    onRequestPinAction(
      targets.length === 1
        ? `NIN Validation (${selectedProblem})`
        : `Bulk NIN Validation (${targets.length} NINs)`,
      targetSummary,
      totalCost,
      async (enteredPin: string) => {
        setSubmitting(true);
        setFeedback(null);

        const submittedJobs: ValidationJobItem[] = [];
        let firstError = '';
        let firstAdminDebug: AdminErrorDebugInfo | null = null;
        let totalRefunded = 0;

        try {
          for (let i = 0; i < targets.length; i += 1) {
            const nin = targets[i];
            if (targets.length > 1) {
              setBulkProgress({ current: i + 1, total: targets.length });
            }

            const res = await apiFetch('/api/verifyplatform/async-submit', {
              method: 'POST',
              tokenOverride: authSessionToken ?? undefined,
              body: JSON.stringify({
                jobType: 'validation',
                nin,
                errorType: selectedProblem,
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
              job?: ValidationJobItem;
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
            const createdJob: ValidationJobItem = data.job || {
              id: data.reference || `VAL-${Date.now()}-${i}`,
              reference: data.reference || `VAL-${Date.now()}-${i}`,
              jobType: 'validation',
              serviceLabel: 'NIN Validation',
              status: 'pending',
              targetSummary: `${nin.slice(0, 3)}*****${nin.slice(-3)} (${selectedProblem})`,
              rawTarget: nin,
              requestType: selectedProblem,
              fee: unitFee,
              balanceBefore:
                typeof data.walletBalance === 'number'
                  ? Math.round((data.walletBalance + unitFee) * 100) / 100
                  : undefined,
              balanceAfter: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
              statusMessage: data.message || 'Validation request submitted.',
              message: data.message || 'Validation request submitted.',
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
              serviceId: 'validation',
              serviceLabel: 'NIN Validation',
              inputSummary: createdJob.targetSummary,
              description: `NIN Validation · ${selectedProblem} (${nin.slice(0, 3)}*****${nin.slice(-3)})`,
              fee: unitFee,
              newBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
            });
          }

          if (submittedJobs.length === 0) {
            const branded = get3XHubErrorMessage(
              firstError || 'NIN validation request failed',
              'validation',
              totalRefunded
            );
            setFeedback({ tone: 'error', text: branded.message });
            onServiceResult?.({
              serviceLabel: 'NIN Validation',
              status: 'error',
              message: branded.message,
            });
            onTransactionError?.(
              firstError || 'NIN validation request failed',
              'validation',
              totalRefunded,
              undefined,
              firstAdminDebug
            );
            return { ok: true };
          }

          const latestJob = submittedJobs[submittedJobs.length - 1];
          const successMsg =
            submittedJobs.length === 1
              ? `NIN Validation (${selectedProblem}) submitted successfully. Ref: ${latestJob.reference}`
              : `Submitted ${submittedJobs.length} of ${targets.length} NIN Validation (${selectedProblem}) requests successfully.`;

          setSingleNin('');
          setBulkNinsInput('');
          setFeedback({ tone: 'success', text: successMsg });

          onServiceResult?.({
            serviceLabel: `NIN Validation (${selectedProblem})`,
            status: latestJob.status === 'completed' ? 'success' : 'pending',
            reference: latestJob.reference,
            message: successMsg,
            verifiedAt: latestJob.submittedAt,
            entries: [
              { key: 'Validation Type', value: selectedProblem },
              { key: 'Submitted Count', value: String(submittedJobs.length) },
              { key: 'Target', value: latestJob.targetSummary },
              ...(latestJob.providerTransactionId
                ? [{ key: 'Transaction ID', value: latestJob.providerTransactionId }]
                : []),
            ],
          });

          onTransactionSuccess?.({
            title: 'Order Submitted Successfully!',
            message: successMsg,
            reference: latestJob.reference,
            amount: unitFee * submittedJobs.length,
            serviceId: 'nin_validation',
            serviceName: `NIN Validation (${selectedProblem})`,
            theme: 'teal',
            statusLabel: latestJob.status === 'completed' ? 'Completed' : 'Submitted',
            dateLabel: latestJob.submittedAt,
            isManualOrder: true,
            details: [
              { label: 'Validation Type', value: selectedProblem },
              { label: 'Target', value: latestJob.targetSummary },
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
          const branded = get3XHubErrorMessage(err, 'validation');
          setFeedback({ tone: 'error', text: branded.message });
          onTransactionError?.(err, 'validation', 0);
          return { ok: true };
        } finally {
          setSubmitting(false);
          setBulkProgress(null);
        }
      }
    );
  };

  const handleCheckJobStatus = async (job: ValidationJobItem) => {
    setCheckingJobId(job.id);
    setFeedback(null);
    try {
      const res = await apiFetch('/api/verifyplatform/async-status', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          jobId: job.id,
          jobType: 'validation',
          transactionId: job.providerTransactionId || job.reference,
          ticketId: job.providerTicketId || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        error?: string;
        job?: ValidationJobItem;
      };
      if (!res.ok) {
        const branded = get3XHubErrorMessage(data.error || `HTTP ${res.status}`, 'validation');
        setFeedback({ tone: 'error', text: branded.message });
        return;
      }
      if (data.job) {
        setJobs((prev) => prev.map((item) => (item.id === data.job!.id ? data.job! : item)));
      }
      setFeedback({
        tone: 'success',
        text: `Status: ${String(data.status || 'checked').toUpperCase()} — ${data.message || 'Updated successfully.'}`,
      });
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'validation');
      setFeedback({ tone: 'error', text: branded.message });
    } finally {
      setCheckingJobId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Top Utility Strip */}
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
              <span>Validation History ({jobs.length})</span>
            </>
          ) : (
            <>
              <ArrowLeft className="w-3.5 h-3.5 text-orange-400" />
              <span>Back to NIN Validation</span>
            </>
          )}
        </button>
      </div>

      {viewMode === 'history' ? (
        /* Submitted NIN Validation Requests & Free Status Check */
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">NIN Validation Requests</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Track submitted validation requests and check live NIMC validation status for free.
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
              <span>Loading validation history...</span>
            </div>
          ) : jobs.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <ShieldCheck className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">No NIN validation requests yet</p>
              <p className="text-xs text-slate-500">
                Submit a validation request to track its live status here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job, idx) => (
                <AsyncServiceHistoryCard
                  key={job.id}
                  job={job}
                  serviceKind="validation"
                  defaultFee={unitFee}
                  defaultExpanded={idx === 0}
                  checking={checkingJobId === job.id}
                  onCheckStatus={(item) => void handleCheckJobStatus(item)}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Main NIN Validation Page Matching Reference Layout + Universal PIN Modal */
        <form onSubmit={handleSubmitRequest} className="space-y-4">
          {/* CARD 1: VALIDATION TYPE */}
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-orange-400 shrink-0" />
                <h3 className="text-base font-extrabold text-white">Validation type</h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-400">
                Choose the problem you want validated. Every type costs the same.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {VALIDATION_TYPES.map((problem) => {
                const isSelected = validationType === problem;
                return (
                  <button
                    key={problem}
                    type="button"
                    onClick={() => {
                      setValidationType(problem);
                      setFeedback(null);
                    }}
                    className={`flex items-center justify-between gap-3 text-left px-4 py-3.5 rounded-2xl border-2 transition cursor-pointer ${
                      isSelected
                        ? 'border-orange-400 bg-orange-500/10 shadow-[0_0_20px_rgba(249,115,22,0.14)]'
                        : 'border-white/10 bg-[#0D1629] hover:border-white/25 hover:bg-[#111D35]'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-sm font-extrabold text-white truncate">{problem}</p>
                      <p className="text-xs font-extrabold text-orange-400 tabular-nums">
                        ₦{unitFee.toLocaleString()}
                      </p>
                    </div>
                    <span
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition ${
                        isSelected ? 'border-orange-400' : 'border-slate-600'
                      }`}
                      aria-hidden="true"
                    >
                      {isSelected && <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* CARD 2: DETAILS (One / Bulk + NIN Input + Pay Summary + Submit Request) */}
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <PencilLine className="w-5 h-5 text-orange-400 shrink-0" />
              <h3 className="text-base font-extrabold text-white">Details</h3>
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
                  <p className="text-xs font-semibold text-orange-400">Submit a single NIN</p>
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

            {/* NIN Field Only (Transaction PIN opens in the universal NIN Verification modal on Submit) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="nin-validation-input"
                  className="text-xs font-bold text-slate-300"
                >
                  {submissionMode === 'one' ? 'NIN' : 'NINs (Up to 50, separated by line or comma)'}
                </label>
                {submissionMode === 'one' ? (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      isSingleValid ? 'text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    {cleanSingleNin.length}/11 digits
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-emerald-400 tabular-nums">
                    {bulkParsed.valid.length} valid
                    {bulkParsed.invalid.length > 0 ? ` · ${bulkParsed.invalid.length} invalid` : ''}
                    {bulkParsed.truncated ? ' (capped at 50)' : ''}
                  </span>
                )}
              </div>

              {submissionMode === 'one' ? (
                <input
                  id="nin-validation-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={11}
                  value={cleanSingleNin}
                  onChange={(e) => {
                    setSingleNin(e.target.value.replace(/\D/g, '').slice(0, 11));
                    setFeedback(null);
                  }}
                  placeholder="Enter NIN"
                  className="w-full px-4 py-3.5 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono tracking-wider text-white placeholder-slate-500 focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-400/20"
                />
              ) : (
                <textarea
                  id="nin-validation-input"
                  rows={4}
                  value={bulkNinsInput}
                  onChange={(e) => {
                    setBulkNinsInput(e.target.value);
                    setFeedback(null);
                  }}
                  placeholder={'12345678901\n98765432109, 45612378901'}
                  className="w-full px-4 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-400/20 resize-y"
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
                {submissionMode === 'bulk' && ninTargets.length > 1 && (
                  <p className="text-[11px] text-orange-300 font-semibold tabular-nums">
                    {ninTargets.length} NINs × ₦{unitFee.toLocaleString()}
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

            {/* Full-Width "Submit request" CTA */}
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
                      : 'Submitting request...'}
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4.5 h-4.5" />
                  <span>Submit request</span>
                </>
              )}
            </button>
          </div>

          {jobs.length > 0 && (
            <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">Recent Validation Requests</h3>
                  <p className="text-xs text-slate-400">
                    Tap any request to expand full transaction &amp; NIMC response details.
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
                {jobs.slice(0, 3).map((job, idx) => (
                  <AsyncServiceHistoryCard
                    key={job.id}
                    job={job}
                    serviceKind="validation"
                    defaultFee={unitFee}
                    defaultExpanded={idx === 0}
                    checking={checkingJobId === job.id}
                    onCheckStatus={(item) => void handleCheckJobStatus(item)}
                  />
                ))}
              </div>
            </div>
          )}
        </form>
      )}
    </div>
  );
}
