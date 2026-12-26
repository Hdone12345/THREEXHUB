import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  History,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  UserCog,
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

type PersonalisationJobItem = AsyncServiceJobRecord;

interface ParsedPersonalisationDetails {
  nin: string | null;
  fullName: string | null;
  birthdate: string | null;
  gender: string | null;
  phone: string | null;
  residence: string | null;
  photoSrc: string | null;
  completedAt: string | null;
  errorDetail: string | null;
  refunded: boolean;
  amountRefunded: string | null;
}

export interface NinPersonalisationPageProps {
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

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function readCleanStr(obj: Record<string, unknown> | null, ...keys: string[]): string | null {
  if (!obj) return null;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return null;
}

function parsePersonalisationDetails(rawResult: unknown): ParsedPersonalisationDetails {
  const root = asRecord(rawResult);
  const data = asRecord(root?.data) || root;
  const userData = asRecord(data?.user_data) || asRecord(root?.user_data) || data;

  const first = readCleanStr(userData, 'firstname', 'first_name', 'firstName');
  const middle = readCleanStr(userData, 'middlename', 'middle_name', 'middleName');
  const surname = readCleanStr(userData, 'surname', 'lastname', 'last_name', 'lastName');
  const combinedName = [first, middle, surname].filter(Boolean).join(' ').trim();
  const fullName =
    combinedName ||
    readCleanStr(userData, 'fullName', 'full_name', 'fullname', 'name') ||
    readCleanStr(data, 'fullName', 'full_name', 'fullname', 'name');

  const nin =
    readCleanStr(data, 'nin', 'nin_number') || readCleanStr(userData, 'nin', 'nin_number');
  const birthdate = readCleanStr(userData, 'birthdate', 'date_of_birth', 'dob');
  const rawGender = readCleanStr(userData, 'gender', 'sex');
  const gender = rawGender
    ? rawGender.toLowerCase() === 'f'
      ? 'Female'
      : rawGender.toLowerCase() === 'm'
        ? 'Male'
        : rawGender
    : null;
  const phone = readCleanStr(userData, 'telephoneno', 'phone', 'phone_number', 'phoneNumber');
  const state = readCleanStr(userData, 'residence_state', 'state', 'residenceState');
  const lga = readCleanStr(userData, 'residence_lga', 'lga', 'residenceLga');
  const residence = [lga, state].filter(Boolean).join(', ') || null;

  const rawPhoto = readCleanStr(userData, 'photo', 'image', 'portrait');
  let photoSrc: string | null = null;
  if (rawPhoto) {
    if (/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(rawPhoto)) {
      photoSrc = rawPhoto;
    } else if (/^[A-Za-z0-9+/=\s]{64,}$/.test(rawPhoto)) {
      photoSrc = `data:image/jpeg;base64,${rawPhoto.replace(/\s+/g, '')}`;
    }
  }

  return {
    nin,
    fullName,
    birthdate,
    gender,
    phone,
    residence,
    photoSrc,
    completedAt: readCleanStr(data, 'completed_at', 'completedAt'),
    errorDetail: readCleanStr(data, 'error_detail', 'reason'),
    refunded: Boolean(data?.refunded),
    amountRefunded: readCleanStr(data, 'amount_refunded'),
  };
}

function extractSubjectName(data: unknown, fallback: string): string {
  const parsed = parsePersonalisationDetails(data);
  return parsed.fullName || fallback;
}

export default function NinPersonalisationPage({
  authSessionToken,
  walletBalance,
  defaultFee = 300,
  onWalletUpdated,
  onOpenFundWallet,
  onRequestPinAction,
  onServiceResult,
  onTransactionSuccess,
  onTransactionError,
  onRecordHistory,
}: NinPersonalisationPageProps) {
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

  const [jobs, setJobs] = useState<PersonalisationJobItem[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [checkingJobId, setCheckingJobId] = useState<string | null>(null);
  const [manualLookupInput, setManualLookupInput] = useState('');
  const [checkingManualLookup, setCheckingManualLookup] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);

  const handleCopyText = async (val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedValue(val);
      window.setTimeout(() => setCopiedValue(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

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
        const found = (data.asyncServices || []).find((s) => s.code === 'personalization');
        if (found && typeof found.fee === 'number' && found.fee > 0) {
          setUnitFee(found.fee);
        }
      }

      if (jobsRes && jobsRes.ok) {
        const data = (await jobsRes.json().catch(() => ({}))) as {
          jobs?: PersonalisationJobItem[];
        };
        if (Array.isArray(data.jobs)) {
          setJobs(data.jobs.filter((j) => j.jobType === 'personalization'));
        }
      }
    } finally {
      setLoadingJobs(false);
    }
  }, [authSessionToken]);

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

  const handleSubmitPersonalisation = (e: React.FormEvent) => {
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
        ? `Tracking ID ${targets[0]}`
        : `${targets.length} Tracking IDs · NIN Personalisation`;

    // Uses the exact same universal 4-digit Transaction PIN popup modal as NIN Verification
    onRequestPinAction(
      targets.length === 1
        ? 'NIN Personalisation'
        : `Bulk NIN Personalisation (${targets.length})`,
      targetSummary,
      totalCost,
      async (enteredPin: string) => {
        setSubmitting(true);
        setFeedback(null);

        const submittedJobs: PersonalisationJobItem[] = [];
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
                jobType: 'personalization',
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
              job?: PersonalisationJobItem;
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
            const createdJob: PersonalisationJobItem = data.job || {
              id: data.reference || `PERS-${Date.now()}-${i}`,
              reference: data.reference || `PERS-${Date.now()}-${i}`,
              jobType: 'personalization',
              serviceLabel: 'NIN Personalisation',
              status: 'pending',
              targetSummary: trackingId,
              rawTarget: trackingId,
              requestType: 'NIN Personalisation',
              fee: unitFee,
              balanceBefore:
                typeof data.walletBalance === 'number'
                  ? Math.round((data.walletBalance + unitFee) * 100) / 100
                  : undefined,
              balanceAfter: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
              statusMessage: data.message || 'Personalisation request submitted.',
              message: data.message || 'Personalisation request submitted.',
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
              serviceId: 'personalization',
              serviceLabel: 'NIN Personalisation',
              inputSummary: trackingId,
              description: `NIN Personalisation (${trackingId})`,
              fee: unitFee,
              newBalance: typeof data.walletBalance === 'number' ? data.walletBalance : undefined,
            });
          }

          if (submittedJobs.length === 0) {
            const branded = get3XHubErrorMessage(
              firstError || 'NIN personalisation request failed',
              'personalisation',
              totalRefunded
            );
            setFeedback({ tone: 'error', text: branded.message });
            onServiceResult?.({
              serviceLabel: 'NIN Personalisation',
              status: 'error',
              message: branded.message,
            });
            onTransactionError?.(
              firstError || 'NIN personalisation request failed',
              'personalisation',
              totalRefunded,
              undefined,
              firstAdminDebug
            );
            return { ok: true };
          }

          const latestJob = submittedJobs[submittedJobs.length - 1];
          const successMsg =
            submittedJobs.length === 1
              ? `NIN Personalisation submitted for Tracking ID ${targets[0]}. Follow progress in Personalisation history.`
              : `Submitted ${submittedJobs.length} of ${targets.length} NIN Personalisation requests successfully.`;

          setSingleTrackingId('');
          setBulkTrackingInput('');
          setFeedback({ tone: 'success', text: successMsg });

          const pdfName = latestJob.officialPdfBase64
            ? buildBrandedPdfFilename(
                extractSubjectName(latestJob.resultData, latestJob.targetSummary || latestJob.reference),
                'NIN PERSONALISATION'
              )
            : undefined;

          onServiceResult?.({
            serviceLabel: 'NIN Personalisation',
            status: latestJob.status === 'completed' ? 'success' : 'pending',
            reference: latestJob.reference,
            message: successMsg,
            verifiedAt: latestJob.submittedAt,
            entries: [
              { key: 'Tracking ID', value: latestJob.targetSummary },
              { key: 'Submitted Count', value: String(submittedJobs.length) },
              ...(latestJob.providerTransactionId
                ? [{ key: 'Transaction ID', value: latestJob.providerTransactionId }]
                : []),
            ],
            officialPdfBase64: latestJob.officialPdfBase64 || null,
            pdfFilename: pdfName,
          });

          onTransactionSuccess?.({
            title: 'Order Submitted Successfully!',
            message: successMsg,
            reference: latestJob.reference,
            amount: unitFee * submittedJobs.length,
            serviceId: 'nin_personalisation',
            serviceName: 'NIN Personalisation',
            theme: 'purple',
            statusLabel: latestJob.status === 'completed' ? 'Completed' : 'Submitted',
            dateLabel: latestJob.submittedAt,
            isManualOrder: true,
            pdfBase64: latestJob.officialPdfBase64 || null,
            pdfFilename: pdfName,
            details: [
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
          const branded = get3XHubErrorMessage(err, 'personalisation');
          setFeedback({ tone: 'error', text: branded.message });
          onTransactionError?.(err, 'personalisation', 0);
          return { ok: true };
        } finally {
          setSubmitting(false);
          setBulkProgress(null);
        }
      }
    );
  };

  const applyStatusResponseToUi = (
    data: {
      status?: string;
      message?: string;
      errorDetail?: string | null;
      officialPdfBase64?: string | null;
      pdf_base64?: string | null;
      data?: Record<string, unknown> | null;
      job?: PersonalisationJobItem | null;
    },
    fallbackTracking?: string
  ) => {
    const resolvedPdf =
      data.job?.officialPdfBase64 || data.officialPdfBase64 || data.pdf_base64 || null;
    const updated = data.job
      ? {
          ...data.job,
          officialPdfBase64: resolvedPdf,
        }
      : null;

    if (updated) {
      setJobs((prev) => {
        const exists = prev.some((item) => item.id === updated.id);
        return exists
          ? prev.map((item) => (item.id === updated.id ? updated : item))
          : [updated, ...prev];
      });
    }

    const details = parsePersonalisationDetails(updated?.resultData || data.data || null);
    const statusLower = String(data.status || updated?.status || 'pending').toLowerCase();

    if (statusLower === 'completed' || resolvedPdf) {
      const pdfName = resolvedPdf
        ? buildBrandedPdfFilename(
            details.fullName || updated?.targetSummary || fallbackTracking || 'NIN_SLIP',
            'NIN PERSONALISATION'
          )
        : undefined;
      onServiceResult?.({
        serviceLabel: 'NIN Personalisation',
        status: 'success',
        reference: updated?.providerTransactionId || updated?.reference,
        message: data.message || 'Personalisation completed.',
        verifiedAt: details.completedAt || updated?.updatedAt,
        entries: [
          ...(details.nin ? [{ key: 'NIN', value: details.nin }] : []),
          ...(details.fullName ? [{ key: 'Full Name', value: details.fullName }] : []),
          ...(updated?.targetSummary ? [{ key: 'Tracking ID', value: updated.targetSummary }] : []),
          ...(details.birthdate ? [{ key: 'Date of Birth', value: details.birthdate }] : []),
          ...(details.gender ? [{ key: 'Gender', value: details.gender }] : []),
          ...(details.phone ? [{ key: 'Phone Number', value: details.phone }] : []),
          ...(details.residence ? [{ key: 'Residence', value: details.residence }] : []),
        ],
        officialPdfBase64: resolvedPdf,
        pdfFilename: pdfName,
      });
    }

    setFeedback({
      tone:
        statusLower === 'completed'
          ? 'success'
          : statusLower === 'failed'
            ? 'error'
            : 'pending',
      text:
        statusLower === 'completed' && details.nin
          ? `Completed — NIN: ${details.nin}${details.fullName ? ` (${details.fullName})` : ''}. Your NIN slip PDF is ready to download.`
          : statusLower === 'failed'
            ? `Failed — ${data.errorDetail || details.errorDetail || data.message || 'Personalisation could not be completed.'}`
            : `Pending — ${data.message || 'Still processing. Check again in a few minutes.'}`,
    });
  };

  const handleCheckJobStatus = async (job: PersonalisationJobItem) => {
    setCheckingJobId(job.id);
    setFeedback(null);
    try {
      const hasRealProviderTx = Boolean(
        job.providerTransactionId && !job.providerTransactionId.startsWith('A3-VP-')
      );
      const res = await apiFetch('/api/verifyplatform/async-status', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          jobId: job.id,
          jobType: 'personalization',
          ...(hasRealProviderTx ? { transactionId: job.providerTransactionId } : {}),
          trackingId: job.targetSummary,
          ticketId: job.providerTicketId || null,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        error?: string;
        errorDetail?: string | null;
        officialPdfBase64?: string | null;
        pdf_base64?: string | null;
        data?: Record<string, unknown> | null;
        job?: PersonalisationJobItem | null;
      };
      if (!res.ok) {
        setFeedback({
          tone: 'error',
          text: data.error || get3XHubErrorMessage(`HTTP ${res.status}`, 'personalisation').message,
        });
        return;
      }
      applyStatusResponseToUi(data, job.targetSummary);
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'personalisation');
      setFeedback({ tone: 'error', text: branded.message });
    } finally {
      setCheckingJobId(null);
    }
  };

  const handleManualStatusLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualLookupInput.trim();
    if (raw.length < 6) {
      setFeedback({
        tone: 'error',
        text: 'Enter a valid Transaction ID (e.g. pznapi...) or NIMC Tracking ID to check status.',
      });
      return;
    }

    setCheckingManualLookup(true);
    setFeedback(null);
    try {
      const looksLikeTransactionId = /^pzn/i.test(raw) || /^[a-z0-9_]{18,}$/.test(raw);
      const res = await apiFetch('/api/verifyplatform/async-status', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          jobType: 'personalization',
          ...(looksLikeTransactionId ? { transactionId: raw } : { trackingId: raw.toUpperCase() }),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        error?: string;
        errorDetail?: string | null;
        officialPdfBase64?: string | null;
        pdf_base64?: string | null;
        data?: Record<string, unknown> | null;
        job?: PersonalisationJobItem | null;
      };
      if (!res.ok) {
        setFeedback({
          tone: 'error',
          text: data.error || get3XHubErrorMessage(`HTTP ${res.status}`, 'personalisation').message,
        });
        return;
      }
      applyStatusResponseToUi(data, raw.toUpperCase());
      setManualLookupInput('');
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'personalisation');
      setFeedback({ tone: 'error', text: branded.message });
    } finally {
      setCheckingManualLookup(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Top Utility Strip (Personalisation-Only Controls) */}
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
              <span>Personalisation history ({jobs.length})</span>
            </>
          ) : (
            <>
              <ArrowLeft className="w-3.5 h-3.5 text-orange-400" />
              <span>Back to NIN Personalisation</span>
            </>
          )}
        </button>
      </div>

      {viewMode === 'history' ? (
        /* Personalisation-Only History & Free Status Tracker */
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">Personalisation history</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Check live NIMC personalisation progress for free and download completed PDF slips.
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

          {/* Direct Free Status Lookup by Transaction ID or Tracking ID */}
          <form
            onSubmit={handleManualStatusLookup}
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-3 rounded-xl bg-[#0D1629] border border-white/10"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={manualLookupInput}
                onChange={(e) => setManualLookupInput(e.target.value)}
                placeholder="Check status by Transaction ID (pznapi...) or Tracking ID"
                className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#070D1B] border border-white/10 text-xs font-mono text-white placeholder:text-slate-500 outline-none focus:border-orange-400"
              />
            </div>
            <button
              type="submit"
              disabled={checkingManualLookup || manualLookupInput.trim().length < 6}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer shrink-0"
            >
              {checkingManualLookup ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Check Status (Free)</span>
            </button>
          </form>

          {feedback && (
            <div
              className={`rounded-xl px-4 py-3 border text-xs font-semibold flex items-center gap-2 ${
                feedback.tone === 'error'
                  ? 'bg-rose-500/10 border-rose-400/35 text-rose-200'
                  : feedback.tone === 'pending'
                    ? 'bg-amber-500/10 border-amber-400/35 text-amber-100'
                    : 'bg-emerald-500/10 border-emerald-400/35 text-emerald-200'
              }`}
            >
              {feedback.tone === 'error' ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : feedback.tone === 'pending' ? (
                <Clock className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {loadingJobs && jobs.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-orange-400" />
              <span>Loading personalisation history...</span>
            </div>
          ) : jobs.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <UserCog className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">No personalisation requests yet</p>
              <p className="text-xs text-slate-500">
                Submit a tracking ID to personalise a NIN or check an existing Transaction/Tracking ID above.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job, idx) => {
                const details = parsePersonalisationDetails(job.resultData);
                const slipFileName = buildBrandedPdfFilename(
                  details.fullName || job.targetSummary || job.reference,
                  'NIN PERSONALISATION'
                );
                const extraFields: AsyncExtraField[] = [];
                if (details.nin) {
                  extraFields.push({
                    label: 'NIN',
                    value: details.nin,
                    mono: true,
                    copyable: true,
                    highlight: true,
                  });
                }
                if (details.fullName) {
                  extraFields.push({ label: 'Full Name', value: details.fullName });
                }
                if (details.birthdate) {
                  extraFields.push({ label: 'Date of Birth', value: details.birthdate });
                }
                if (details.gender) {
                  extraFields.push({ label: 'Gender', value: details.gender });
                }
                if (details.phone) {
                  extraFields.push({ label: 'Phone', value: details.phone, mono: true });
                }
                if (details.residence) {
                  extraFields.push({ label: 'Residence', value: details.residence });
                }
                const failedRefundLabel =
                  job.status === 'failed'
                    ? details.refunded
                      ? `Refund status: Refunded${details.amountRefunded ? ` (₦${details.amountRefunded})` : ''}`
                      : 'Refund status: Not refunded'
                    : null;
                return (
                  <AsyncServiceHistoryCard
                    key={job.id}
                    job={{
                      ...job,
                      completedAtIso: job.completedAtIso || details.completedAt || null,
                      statusMessage:
                        job.status === 'failed' && details.errorDetail
                          ? details.errorDetail
                          : job.statusMessage || job.message,
                    }}
                    serviceKind="personalization"
                    defaultFee={unitFee}
                    defaultExpanded={idx === 0}
                    checking={checkingJobId === job.id}
                    extraFields={extraFields}
                    portraitSrc={job.status === 'completed' ? details.photoSrc : null}
                    portraitAlt={details.fullName || job.targetSummary}
                    failedRefundLabel={failedRefundLabel}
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
        /* Dedicated Personalisation Request Card Matching Reference Screenshot */
        <form onSubmit={handleSubmitPersonalisation} className="space-y-4">
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-6 space-y-5">
            {/* Card Title & Subtitle */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <UserCog className="w-5 h-5 text-orange-400 shrink-0" />
                <h3 className="text-base font-extrabold text-white">Personalisation request</h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Submit the NIN tracking ID for personalisation. The request is processed in the
                background — once submitted, follow its outcome on your{' '}
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('history');
                    void loadPriceAndJobs();
                  }}
                  className="font-bold text-orange-400 hover:text-orange-300 underline-offset-2 hover:underline cursor-pointer"
                >
                  Personalisation history
                </button>{' '}
                page.
              </p>
            </div>

            {/* No-Refund Notice Callout */}
            <div className="rounded-2xl bg-amber-500/12 border border-amber-400/30 px-4 py-3.5 flex items-start gap-3">
              <AlertTriangle className="w-4.5 h-4.5 text-amber-400 shrink-0 mt-0.5" />
              <p className="text-xs sm:text-[13px] text-amber-100/95 leading-relaxed">
                <strong className="font-extrabold text-amber-300">
                  No refund for failed personalisation.
                </strong>{' '}
                Once your request is submitted, the{' '}
                <span className="font-bold tabular-nums">₦{unitFee.toLocaleString()}</span> service
                fee is charged and is <strong className="font-extrabold text-amber-200">not refunded</strong> if
                the personalisation fails. Please check that your tracking ID is correct before you
                submit.
              </p>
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
                  htmlFor="nin-personalisation-tracking"
                  className="text-xs font-bold text-slate-300"
                >
                  {submissionMode === 'one'
                    ? 'Tracking ID'
                    : 'Tracking IDs (Up to 50, separated by line or comma)'}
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
                  id="nin-personalisation-tracking"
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
                  id="nin-personalisation-tracking"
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

            {/* Full-Width "Personalise NIN" CTA */}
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
                  <span>Personalise NIN</span>
                </>
              )}
            </button>
          </div>

          {jobs.length > 0 && (
            <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">Recent Personalisation Requests</h3>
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
                {jobs.slice(0, 3).map((job, idx) => {
                  const details = parsePersonalisationDetails(job.resultData);
                  const slipFileName = buildBrandedPdfFilename(
                    details.fullName || job.targetSummary || job.reference,
                    'NIN PERSONALISATION'
                  );
                  const extraFields: AsyncExtraField[] = [];
                  if (details.nin) {
                    extraFields.push({
                      label: 'NIN',
                      value: details.nin,
                      mono: true,
                      copyable: true,
                      highlight: true,
                    });
                  }
                  if (details.fullName) {
                    extraFields.push({ label: 'Full Name', value: details.fullName });
                  }
                  if (details.birthdate) {
                    extraFields.push({ label: 'Date of Birth', value: details.birthdate });
                  }
                  if (details.gender) {
                    extraFields.push({ label: 'Gender', value: details.gender });
                  }
                  if (details.phone) {
                    extraFields.push({ label: 'Phone', value: details.phone, mono: true });
                  }
                  if (details.residence) {
                    extraFields.push({ label: 'Residence', value: details.residence });
                  }
                  return (
                    <AsyncServiceHistoryCard
                      key={job.id}
                      job={{
                        ...job,
                        completedAtIso: job.completedAtIso || details.completedAt || null,
                        statusMessage:
                          job.status === 'failed' && details.errorDetail
                            ? details.errorDetail
                            : job.statusMessage || job.message,
                      }}
                      serviceKind="personalization"
                      defaultFee={unitFee}
                      defaultExpanded={idx === 0}
                      checking={checkingJobId === job.id}
                      extraFields={extraFields}
                      portraitSrc={job.status === 'completed' ? details.photoSrc : null}
                      portraitAlt={details.fullName || job.targetSummary}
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
