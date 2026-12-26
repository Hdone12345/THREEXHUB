import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  GraduationCap,
  History,
  Loader2,
  Printer,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { get3XHubErrorMessage, type HubErrorServiceType } from '../../lib/hubErrors';
import { apiFetch } from '../services/apiClient';
import { uploadPaymentReceiptToFirebaseStorage } from '../services/cloudStorage';
import {
  buildVtuReceiptPdfBlob,
  downloadVtuReceiptPdf,
  printVtuReceipt,
  vtuOrderToBrandedReceipt,
  type VtuOrderReceiptModel,
} from '../utils/vtuReceipts';
import { BrandedReceiptModal } from './BrandedReceiptCard';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';

export type ExamBodyCode = 'WAEC' | 'NECO' | 'NABTEB' | 'NBAIS';

export interface ExamPinCatalogItem {
  id: string;
  exam: ExamBodyCode;
  name: string;
  providerCost?: number;
  sellingPrice: number;
}

export const ALLOWED_BIGISUB_EXAMS = new Set<ExamBodyCode>(['WAEC', 'NECO', 'NABTEB', 'NBAIS']);

export const FALLBACK_EXAM_ITEMS: ExamPinCatalogItem[] = [
  { id: 'waec-result', exam: 'WAEC', name: 'WAEC Result Checker', sellingPrice: 5250 },
  { id: 'neco-result', exam: 'NECO', name: 'NECO Result Checker', sellingPrice: 2500 },
  { id: 'nabteb-result', exam: 'NABTEB', name: 'NABTEB Result Checker', sellingPrice: 1000 },
  { id: 'nbais-result', exam: 'NBAIS', name: 'NBAIS Result Checker', sellingPrice: 1250 },
];

export function ExamBodyLogo({ exam }: { exam: ExamBodyCode | string }) {
  const upper = String(exam || '').toUpperCase();

  if (upper === 'WAEC') {
    return (
      <svg viewBox="0 0 48 48" className="w-10 h-10 shrink-0" aria-hidden="true">
        <circle cx="24" cy="24" r="21" fill="#FACC15" stroke="#1E1B4B" strokeWidth="2.4" />
        <circle cx="24" cy="24" r="14.5" fill="#1E1B4B" />
        <polygon
          points="24,12 27.5,20 36,20.5 29.5,26 31.5,34 24,29.5 16.5,34 18.5,26 12,20.5 20.5,20"
          fill="#FACC15"
        />
        <text
          x="24"
          y="26"
          textAnchor="middle"
          fill="#1E1B4B"
          fontFamily="system-ui, sans-serif"
          fontWeight="900"
          fontSize="7"
        >
          WAEC
        </text>
      </svg>
    );
  }

  if (upper === 'NECO') {
    return (
      <svg viewBox="0 0 48 48" className="w-10 h-10 shrink-0" aria-hidden="true">
        <path
          d="M24 5 L41 18 L36 39 L12 39 L7 18 Z"
          fill="#16A34A"
          stroke="#DCFCE7"
          strokeWidth="2"
        />
        <circle cx="24" cy="24" r="10.5" fill="#FFFFFF" />
        <text
          x="24"
          y="26.8"
          textAnchor="middle"
          fill="#14532D"
          fontFamily="system-ui, sans-serif"
          fontWeight="900"
          fontSize="7.5"
        >
          NECO
        </text>
      </svg>
    );
  }

  if (upper === 'NABTEB') {
    return (
      <svg viewBox="0 0 48 48" className="w-10 h-10 shrink-0" aria-hidden="true">
        <circle cx="24" cy="24" r="22" fill="#0F766E" />
        <circle cx="24" cy="24" r="19" fill="none" stroke="#99F6E4" strokeWidth="1.5" strokeOpacity="0.6" />
        <text
          x="24"
          y="27"
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="system-ui, sans-serif"
          fontWeight="900"
          fontSize="9.5"
          letterSpacing="0.3"
        >
          NABTEB
        </text>
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 48 48" className="w-10 h-10 shrink-0" aria-hidden="true">
      <circle cx="24" cy="24" r="21" fill="#F8FAFC" stroke="#1E3A8A" strokeWidth="2.5" />
      <circle cx="24" cy="24" r="15" fill="none" stroke="#EAB308" strokeWidth="2" />
      <path d="M16 20 h16 v10 c-4 3 -12 3 -16 0 z" fill="#15803D" />
      <text
        x="24"
        y="27"
        textAnchor="middle"
        fill="#FFFFFF"
        fontFamily="system-ui, sans-serif"
        fontWeight="900"
        fontSize="6.8"
      >
        NBAIS
      </text>
    </svg>
  );
}

export interface ExamPinsPageProps {
  cloudUserId: string;
  authSessionToken?: string | null;
  walletBalance: number;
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
  onTransactionSuccess?: (payload: TransactionSuccessPayload) => void;
  onTransactionError?: (
    rawError: unknown,
    serviceType: HubErrorServiceType,
    refundedAmount?: number,
    onRetry?: () => void,
    adminDebug?: AdminErrorDebugInfo | null
  ) => void;
}

export default function ExamPinsPage({
  cloudUserId,
  authSessionToken,
  walletBalance,
  onWalletUpdated,
  onOpenFundWallet,
  onRequestPinAction,
  onTransactionSuccess,
  onTransactionError,
}: ExamPinsPageProps) {
  const [viewMode, setViewMode] = useState<'buy' | 'orders'>('buy');
  const [examItems, setExamItems] = useState<ExamPinCatalogItem[]>(FALLBACK_EXAM_ITEMS);
  const [selectedExamId, setSelectedExamId] = useState<string>(FALLBACK_EXAM_ITEMS[0].id);
  const [quantity, setQuantity] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);

  const [orderFeedback, setOrderFeedback] = useState<{
    kind: 'success' | 'pending' | 'error';
    message: string;
    refunded?: boolean;
    receipt?: VtuOrderReceiptModel;
  } | null>(null);

  const [examOrders, setExamOrders] = useState<VtuOrderReceiptModel[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [previewReceiptOrder, setPreviewReceiptOrder] = useState<VtuOrderReceiptModel | null>(null);
  const [copiedPin, setCopiedPin] = useState<string | null>(null);

  const loadCatalogAndOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const [catalogRes, ordersRes] = await Promise.all([
        apiFetch('/api/vtu/catalog', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }).catch(() => null),
        apiFetch('/api/vtu/orders', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }).catch(() => null),
      ]);

      if (catalogRes && catalogRes.ok) {
        const data = (await catalogRes.json().catch(() => ({}))) as {
          educationItems?: ExamPinCatalogItem[];
        };
        if (Array.isArray(data.educationItems) && data.educationItems.length > 0) {
          const filtered = data.educationItems.filter((item) =>
            ALLOWED_BIGISUB_EXAMS.has(String(item.exam || '').toUpperCase() as ExamBodyCode) &&
            ['waec-result', 'neco-result', 'nabteb-result', 'nbais-result'].includes(item.id)
          );
          if (filtered.length > 0) {
            setExamItems(filtered);
          }
        }
      }

      if (ordersRes && ordersRes.ok) {
        const data = (await ordersRes.json().catch(() => ({}))) as {
          orders?: VtuOrderReceiptModel[];
        };
        if (Array.isArray(data.orders)) {
          setExamOrders(data.orders.filter((item) => item.serviceType === 'education'));
        }
      }
    } finally {
      setLoadingOrders(false);
    }
  }, [authSessionToken]);

  useEffect(() => {
    void loadCatalogAndOrders();
  }, [loadCatalogAndOrders]);

  const selectedExam = useMemo(
    () => examItems.find((item) => item.id === selectedExamId) || examItems[0] || null,
    [examItems, selectedExamId]
  );

  const totalCost = useMemo(
    () => (selectedExam ? selectedExam.sellingPrice * quantity : 0),
    [selectedExam, quantity]
  );

  const canSubmit = Boolean(selectedExam) && quantity >= 1 && quantity <= 20 && !submitting;

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPin(text);
      window.setTimeout(() => setCopiedPin(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleBuyExamPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExam || !canSubmit) return;

    if (walletBalance < totalCost) {
      setOrderFeedback({
        kind: 'error',
        message: `Insufficient wallet balance. Required: ₦${totalCost.toLocaleString()} · Available: ₦${walletBalance.toLocaleString()}.`,
      });
      return;
    }

    const chosenItem = selectedExam;
    const chosenQty = quantity;
    const orderTotal = totalCost;
    setOrderFeedback(null);

    onRequestPinAction(
      `${chosenItem.name}${chosenQty > 1 ? ` × ${chosenQty}` : ''}`,
      `${chosenItem.exam} · ${chosenQty} card${chosenQty > 1 ? 's' : ''}`,
      orderTotal,
      async (enteredPin) => {
        setSubmitting(true);
        setOrderFeedback(null);

        try {
          const res = await apiFetch('/api/vtu/order', {
            method: 'POST',
            tokenOverride: authSessionToken ?? undefined,
            body: JSON.stringify({
              serviceType: 'education',
              planId: chosenItem.id,
              exam: chosenItem.exam,
              quantity: chosenQty,
              pin: enteredPin,
              transactionPin: enteredPin,
            }),
          });

          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            code?: string;
            error?: string;
            message?: string;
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
            order?: VtuOrderReceiptModel;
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

          if (!res.ok || !data.ok) {
            const refundedAmt = data.refunded
              ? typeof data.refundedAmount === 'number'
                ? data.refundedAmount
                : orderTotal
              : 0;
            const branded = get3XHubErrorMessage(data.error || `HTTP ${res.status}`, 'vtu', refundedAmt);
            setOrderFeedback({
              kind: 'error',
              message: branded.message,
              refunded: refundedAmt > 0,
            });
            onTransactionError?.(
              data.error || `HTTP ${res.status}`,
              'vtu',
              refundedAmt,
              undefined,
              data.adminDebug || null
            );
            return { ok: true };
          }

          const order: VtuOrderReceiptModel = data.order || {
            id: `3X-EDU-${Date.now()}`,
            reference: `3X-EDU-${Date.now()}`,
            serviceType: 'education',
            serviceLabel: 'Exam PINs',
            providerName: chosenItem.exam,
            target: `${chosenItem.exam} × ${chosenQty}`,
            planLabel: `${chosenItem.name} × ${chosenQty}`,
            quantity: chosenQty,
            amountCharged: orderTotal,
            status: 'success',
            message: data.message || 'TRANSACTION SUCCESSFUL',
            createdAt: new Date().toLocaleString(),
            updatedAt: new Date().toLocaleString(),
          };

          setExamOrders((prev) => [order, ...prev.filter((o) => o.reference !== order.reference)]);

          if (cloudUserId) {
            try {
              const { blob, fileName } = buildVtuReceiptPdfBlob(order);
              void uploadPaymentReceiptToFirebaseStorage({
                userId: cloudUserId,
                txId: order.reference,
                blob,
                fileName,
                label: `Exam PIN Receipt · ${chosenItem.name} × ${chosenQty}`,
              });
            } catch {
              // Non-blocking archival
            }
          }

          const successMsg = `Successfully purchased ${chosenQty} × ${chosenItem.name}.`;
          setOrderFeedback({
            kind: order.status === 'pending' ? 'pending' : 'success',
            message: successMsg,
            receipt: order,
          });

          const pinDetails: Array<{ label: string; value: string }> = [
            { label: 'Exam Body', value: chosenItem.name },
            { label: 'Quantity', value: `${chosenQty}` },
          ];
          if (Array.isArray(order.meta?.educationPins) && order.meta.educationPins.length > 0) {
            order.meta.educationPins.slice(0, 6).forEach((item, idx) => {
              pinDetails.push({
                label: `PIN #${idx + 1}`,
                value: `${item.pin}${item.serial ? ` · S/N: ${item.serial}` : ''}`,
              });
            });
          }

          onTransactionSuccess?.({
            title: 'Exam PIN Purchased!',
            message: successMsg,
            reference: order.reference,
            amount: order.amountCharged,
            serviceId: 'exam_pins',
            serviceName: chosenItem.name,
            theme: 'orange',
            statusLabel: order.status === 'pending' ? 'Processing' : 'Completed',
            dateLabel: order.createdAt,
            details: pinDetails,
            primaryButtonLabel: 'View Receipt',
            secondaryButtonLabel: 'Buy Again',
            onPrimaryAction: () => {
              setPreviewReceiptOrder(order);
            },
            onSecondaryAction: () => {
              setQuantity(1);
              setOrderFeedback(null);
            },
          });

          return { ok: true };
        } catch (err) {
          const branded = get3XHubErrorMessage(err, 'vtu');
          setOrderFeedback({
            kind: 'error',
            message: branded.message,
          });
          onTransactionError?.(err, 'vtu', 0);
          return { ok: true };
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  return (
    <div className="space-y-5">
      {/* Compact Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 text-slate-200 font-semibold tabular-nums">
            <Wallet className="w-3.5 h-3.5 text-orange-400" />
            <span className="text-slate-400">Wallet:</span>
            <span className="font-extrabold text-white">
              ₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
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
            if (viewMode === 'buy') {
              setViewMode('orders');
              void loadCatalogAndOrders();
            } else {
              setViewMode('buy');
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#070D1B] hover:bg-white/[0.08] border border-white/15 text-xs font-bold text-slate-200 transition cursor-pointer"
        >
          {viewMode === 'buy' ? (
            <>
              <History className="w-3.5 h-3.5 text-orange-400" />
              <span>Exam PIN History ({examOrders.length})</span>
            </>
          ) : (
            <>
              <ArrowLeft className="w-3.5 h-3.5 text-orange-400" />
              <span>Back to Exam PINs</span>
            </>
          )}
        </button>
      </div>

      {viewMode === 'orders' ? (
        /* Exam PIN Orders & Issued PINs History */
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">Exam PIN History</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Copy issued WAEC, NECO, NABTEB &amp; NBAIS Result Checker PINs or download 3X Hub PDF receipts.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadCatalogAndOrders()}
              disabled={loadingOrders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {loadingOrders && examOrders.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-orange-400" />
              <span>Loading exam PIN history...</span>
            </div>
          ) : examOrders.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <GraduationCap className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">No exam PIN purchases yet</p>
              <p className="text-xs text-slate-500">
                Purchased scratch cards and tokens will appear here permanently.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {examOrders.map((order) => (
                <div
                  key={order.reference}
                  className="rounded-xl bg-[#0D1629] border border-white/10 p-3.5 sm:p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-extrabold text-white">{order.planLabel}</span>
                        <span className="text-slate-500">·</span>
                        <span
                          className={`font-bold uppercase text-[11px] ${
                            order.status === 'success'
                              ? 'text-emerald-400'
                              : order.status === 'failed'
                                ? 'text-rose-400'
                                : 'text-amber-300'
                          }`}
                        >
                          {order.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 font-mono truncate">
                        Ref: {order.reference} · {order.createdAt}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="text-sm font-extrabold text-orange-300 tabular-nums mr-1">
                        ₦{order.amountCharged.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPreviewReceiptOrder(order)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-xs font-bold cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        <span>View Receipt</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadVtuReceiptPdf(order)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 text-xs font-bold cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>PDF</span>
                      </button>
                    </div>
                  </div>

                  {order.meta?.educationPins && order.meta.educationPins.length > 0 && (
                    <div className="grid sm:grid-cols-2 gap-2 pt-2 border-t border-white/10">
                      {order.meta.educationPins.map((ep, idx) => (
                        <div
                          key={idx}
                          className="px-3 py-2 rounded-lg bg-[#070D1B] border border-orange-400/25 flex items-center justify-between gap-2 font-mono text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate">PIN: {ep.pin}</p>
                            <p className="text-[10px] text-slate-400 truncate">S/N: {ep.serial}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyText(ep.pin)}
                            className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-orange-300 shrink-0 cursor-pointer"
                            aria-label="Copy exam PIN"
                          >
                            {copiedPin === ep.pin ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Main Exam PINs Card Matching Reference Screenshot + Original 3X Hub Dark Theme */
        <form onSubmit={handleBuyExamPin} className="space-y-4">
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-6 space-y-5">
            {/* Header + Wallet Balance Subtitle */}
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-orange-400 shrink-0" />
                <h3 className="text-base font-extrabold text-white">Exam PINs</h3>
              </div>
              <p className="text-xs sm:text-sm text-slate-400 tabular-nums">
                Wallet balance:{' '}
                <span className="font-bold text-slate-200">
                  ₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </p>
            </div>

            {/* 2-Column Exam PIN Product Radio Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {examItems.map((item) => {
                const isSelected = selectedExamId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedExamId(item.id);
                      setOrderFeedback(null);
                    }}
                    className={`relative flex flex-col items-start justify-between gap-2.5 text-left p-4 rounded-2xl border-2 transition cursor-pointer ${
                      isSelected
                        ? 'border-orange-400 bg-orange-500/10 shadow-[0_0_22px_rgba(249,115,22,0.14)]'
                        : 'border-white/10 bg-[#0D1629] hover:border-white/25 hover:bg-[#111D35]'
                    }`}
                  >
                    <div className="w-full flex items-start justify-between gap-2">
                      <ExamBodyLogo exam={item.exam} />
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 transition ${
                          isSelected ? 'border-orange-400' : 'border-slate-600'
                        }`}
                        aria-hidden="true"
                      >
                        {isSelected && <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />}
                      </span>
                    </div>

                    <div className="space-y-1 w-full">
                      <p className="text-sm font-extrabold text-white leading-snug">{item.name}</p>
                      <p className="text-sm font-extrabold text-orange-400 tabular-nums">
                        ₦{item.sellingPrice.toLocaleString()}{' '}
                        <span className="text-[11px] font-semibold text-slate-400">per pin</span>
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Number of Cards Selector */}
            <div className="max-w-xs space-y-1.5">
              <label htmlFor="exam-pin-quantity" className="block text-xs font-bold text-slate-300">
                Number of cards
              </label>
              <select
                id="exam-pin-quantity"
                value={quantity}
                onChange={(e) => setQuantity(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
                className="w-full px-4 py-3.5 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-400/20 cursor-pointer"
              >
                {Array.from({ length: 20 }, (_, i) => i + 1).map((num) => (
                  <option key={num} value={num}>
                    {num}
                  </option>
                ))}
              </select>
            </div>

            {/* You Pay Summary Bar */}
            {selectedExam && (
              <div className="rounded-2xl bg-[#0D1629] border border-white/10 px-4 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-slate-400">You pay</p>
                  <p className="text-xl sm:text-2xl font-black text-white tabular-nums mt-0.5">
                    ₦{totalCost.toLocaleString()}
                  </p>
                  {quantity > 1 && (
                    <p className="text-[11px] text-orange-300 font-semibold tabular-nums">
                      {quantity} cards × ₦{selectedExam.sellingPrice.toLocaleString()}
                    </p>
                  )}
                </div>
                <span className="text-xs font-semibold text-slate-400 text-right">
                  Charged from your wallet
                </span>
              </div>
            )}

            {/* Inline Feedback + Quick Issued PINs & Receipt Actions */}
            {orderFeedback && (
              <div
                className={`rounded-2xl p-4 border space-y-3 ${
                  orderFeedback.kind === 'success'
                    ? 'bg-emerald-500/10 border-emerald-400/35 text-emerald-100'
                    : orderFeedback.kind === 'pending'
                      ? 'bg-sky-500/10 border-sky-400/35 text-sky-100'
                      : 'bg-rose-500/10 border-rose-400/35 text-rose-100'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {orderFeedback.kind === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : orderFeedback.kind === 'pending' ? (
                    <Clock className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs sm:text-sm font-semibold leading-relaxed">
                      {orderFeedback.message}
                    </p>
                    {orderFeedback.refunded && (
                      <p className="text-xs font-semibold text-emerald-300">
                        Your wallet balance has been automatically refunded.
                      </p>
                    )}
                  </div>
                </div>

                {orderFeedback.receipt?.meta?.educationPins &&
                  orderFeedback.receipt.meta.educationPins.length > 0 && (
                    <div className="grid sm:grid-cols-2 gap-2 pt-1">
                      {orderFeedback.receipt.meta.educationPins.map((ep, idx) => (
                        <div
                          key={idx}
                          className="px-3 py-2 rounded-lg bg-[#070D1B] border border-emerald-400/30 flex items-center justify-between gap-2 font-mono text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate">PIN: {ep.pin}</p>
                            <p className="text-[10px] text-slate-400 truncate">S/N: {ep.serial}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCopyText(ep.pin)}
                            className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-emerald-300 shrink-0 cursor-pointer"
                          >
                            {copiedPin === ep.pin ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                {orderFeedback.receipt && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => setPreviewReceiptOrder(orderFeedback.receipt!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View Receipt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadVtuReceiptPdf(orderFeedback.receipt!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => printVtuReceipt(orderFeedback.receipt!)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold text-xs cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Full-Width CTA Button */}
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
                  <span>Processing Exam PIN...</span>
                </>
              ) : selectedExam ? (
                <>
                  <CheckCircle2 className="w-4.5 h-4.5" />
                  <span>
                    Buy {selectedExam.exam} PIN · ₦{totalCost.toLocaleString()}
                  </span>
                </>
              ) : (
                <span>Buy Exam PIN</span>
              )}
            </button>
          </div>
        </form>
      )}

      <BrandedReceiptModal
        isOpen={Boolean(previewReceiptOrder)}
        onClose={() => setPreviewReceiptOrder(null)}
        receipt={previewReceiptOrder ? vtuOrderToBrandedReceipt(previewReceiptOrder) : null}
        onDownloadPdf={
          previewReceiptOrder ? () => downloadVtuReceiptPdf(previewReceiptOrder) : undefined
        }
        onPrint={previewReceiptOrder ? () => printVtuReceipt(previewReceiptOrder) : undefined}
      />
    </div>
  );
}
