import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  History,
  Loader2,
  Printer,
  RefreshCw,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { DATA_NETWORKS, type DataNetworkId } from '../../lib/dataPlansCatalog';
import { isValidNigerianPhone, normalizeNigerianPhone } from '../../lib/verifyplatformConfig';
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
import { NETWORK_THEME, NetworkProviderLogo } from './BuyDataPage';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';

interface BuyAirtimePageProps {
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

interface AirtimePricingRule {
  mode: 'percent_markup' | 'percent_discount' | 'flat_markup';
  value: number;
}

const QUICK_AMOUNTS = [100, 200, 500, 1000, 2000, 5000];

function parseBulkPhoneNumbers(raw: string): { valid: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const valid: string[] = [];
  const seen = new Set<string>();
  const invalid: string[] = [];

  for (const token of tokens) {
    const normalized = normalizeNigerianPhone(token);
    if (isValidNigerianPhone(normalized)) {
      if (!seen.has(normalized)) {
        seen.add(normalized);
        valid.push(normalized);
      }
    } else {
      invalid.push(token);
    }
  }

  return { valid, invalid };
}

export default function BuyAirtimePage({
  cloudUserId,
  authSessionToken,
  walletBalance,
  onWalletUpdated,
  onOpenFundWallet,
  onRequestPinAction,
  onTransactionSuccess,
  onTransactionError,
}: BuyAirtimePageProps) {
  const [viewMode, setViewMode] = useState<'buy' | 'orders'>('buy');
  const [selectedNetwork, setSelectedNetwork] = useState<DataNetworkId | null>(null);
  const [purchaseType, setPurchaseType] = useState<'single' | 'bulk'>('single');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [bulkNumbersInput, setBulkNumbersInput] = useState('');
  const [amountInput, setAmountInput] = useState('');

  const [pricingRule, setPricingRule] = useState<AirtimePricingRule | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ current: number; total: number } | null>(null);

  const [orderFeedback, setOrderFeedback] = useState<{
    kind: 'success' | 'pending' | 'error';
    message: string;
    refunded?: boolean;
    receipt?: VtuOrderReceiptModel;
  } | null>(null);

  const [airtimeOrders, setAirtimeOrders] = useState<VtuOrderReceiptModel[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [reconcilingRef, setReconcilingRef] = useState<string | null>(null);
  const [previewReceiptOrder, setPreviewReceiptOrder] = useState<VtuOrderReceiptModel | null>(null);

  const loadAirtimePricingAndOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const [catalogRes, ordersRes] = await Promise.all([
        apiFetch('/api/vtu/catalog', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }),
        apiFetch('/api/vtu/orders', {
          method: 'GET',
          tokenOverride: authSessionToken ?? undefined,
        }),
      ]);

      const catalogData = (await catalogRes.json().catch(() => ({}))) as {
        pricing?: { airtime?: AirtimePricingRule };
      };
      if (catalogData?.pricing?.airtime) {
        setPricingRule(catalogData.pricing.airtime);
      }

      const ordersData = (await ordersRes.json().catch(() => ({}))) as {
        ok?: boolean;
        orders?: VtuOrderReceiptModel[];
      };
      if (ordersRes.ok && Array.isArray(ordersData.orders)) {
        setAirtimeOrders(ordersData.orders.filter((item) => item.serviceType === 'airtime'));
      }
    } catch {
      // Silent fallback to standard 1:1 pricing
    } finally {
      setLoadingOrders(false);
    }
  }, [authSessionToken]);

  useEffect(() => {
    void loadAirtimePricingAndOrders();
  }, [loadAirtimePricingAndOrders]);

  const normalizedSinglePhone = useMemo(() => normalizeNigerianPhone(phoneNumber), [phoneNumber]);
  const isSinglePhoneValid = useMemo(
    () => isValidNigerianPhone(normalizedSinglePhone),
    [normalizedSinglePhone]
  );

  const bulkParsed = useMemo(() => parseBulkPhoneNumbers(bulkNumbersInput), [bulkNumbersInput]);

  const numericAmount = useMemo(() => {
    const parsed = Math.round(Number(amountInput));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [amountInput]);

  const isAmountValid = numericAmount >= 50 && numericAmount <= 50000;

  const computePayablePerUnit = useCallback(
    (faceAmount: number): number => {
      if (faceAmount <= 0) return 0;
      if (!pricingRule) return faceAmount;
      if (pricingRule.mode === 'percent_discount') {
        return Math.max(1, Math.round(faceAmount * (1 - pricingRule.value / 100)));
      }
      if (pricingRule.mode === 'percent_markup') {
        return Math.max(1, Math.round(faceAmount * (1 + pricingRule.value / 100)));
      }
      return Math.max(1, Math.round(faceAmount + pricingRule.value));
    },
    [pricingRule]
  );

  const recipientList = useMemo(
    () => (purchaseType === 'single' ? (isSinglePhoneValid ? [normalizedSinglePhone] : []) : bulkParsed.valid),
    [purchaseType, isSinglePhoneValid, normalizedSinglePhone, bulkParsed.valid]
  );

  const unitPayable = useMemo(
    () => computePayablePerUnit(numericAmount),
    [computePayablePerUnit, numericAmount]
  );
  const totalPayable = useMemo(
    () => unitPayable * Math.max(1, recipientList.length),
    [unitPayable, recipientList.length]
  );

  const missingChecklist = useMemo(() => {
    const missing: string[] = [];
    if (!selectedNetwork) missing.push('Select a network provider');
    if (purchaseType === 'single') {
      if (!isSinglePhoneValid) missing.push('Enter phone number');
    } else if (bulkParsed.valid.length === 0) {
      missing.push('Enter at least one valid 11-digit phone number');
    }
    if (!isAmountValid) missing.push('Enter airtime amount (₦50 – ₦50,000)');
    return missing;
  }, [selectedNetwork, purchaseType, isSinglePhoneValid, bulkParsed.valid.length, isAmountValid]);

  const canSubmit = missingChecklist.length === 0 && !submitting;

  const archiveReceiptToCloud = useCallback(
    (order: VtuOrderReceiptModel) => {
      if (!cloudUserId) return;
      try {
        const { blob, fileName } = buildVtuReceiptPdfBlob(order);
        void uploadPaymentReceiptToFirebaseStorage({
          userId: cloudUserId,
          txId: order.reference,
          blob,
          fileName,
          label: `Airtime Receipt · ${order.providerName} ₦${order.amountCharged.toLocaleString()} (${order.target})`,
        });
      } catch {
        // Non-blocking archival
      }
    },
    [cloudUserId]
  );

  const handleBuyAirtime = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !selectedNetwork) return;

    if (walletBalance < totalPayable) {
      setOrderFeedback({
        kind: 'error',
        message: `Insufficient wallet balance. Required: ₦${totalPayable.toLocaleString()} · Available: ₦${walletBalance.toLocaleString()}.`,
      });
      return;
    }

    const activeNetwork = selectedNetwork;
    const targets = [...recipientList];
    const amountPerNumber = numericAmount;
    const targetSummary =
      targets.length === 1
        ? `${activeNetwork} Airtime · ${targets[0]} (₦${amountPerNumber.toLocaleString()})`
        : `${activeNetwork} Bulk Airtime · ${targets.length} numbers × ₦${amountPerNumber.toLocaleString()}`;

    setOrderFeedback(null);

    onRequestPinAction(
      targets.length === 1 ? `${activeNetwork} Airtime` : `${activeNetwork} Bulk Airtime (${targets.length})`,
      targetSummary,
      totalPayable,
      async (enteredPin) => {
        setSubmitting(true);
        setOrderFeedback(null);

        const completedOrders: VtuOrderReceiptModel[] = [];
        let firstErrorMessage = '';
        let firstAdminDebug: AdminErrorDebugInfo | null = null;
        let totalRefunded = 0;

        try {
          for (let i = 0; i < targets.length; i += 1) {
            const targetPhone = targets[i];
            if (targets.length > 1) {
              setBulkProgress({ current: i + 1, total: targets.length });
            }

            const res = await apiFetch('/api/vtu/order', {
              method: 'POST',
              tokenOverride: authSessionToken ?? undefined,
              body: JSON.stringify({
                serviceType: 'airtime',
                network: activeNetwork,
                phoneNumber: targetPhone,
                amount: amountPerNumber,
                pin: enteredPin,
                transactionPin: enteredPin,
              }),
            });

            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              error?: string;
              code?: string;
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
                  : unitPayable
                : 0;
              totalRefunded += refundedAmt;
              if (!firstErrorMessage) {
                firstErrorMessage = data.error || `HTTP ${res.status}`;
                firstAdminDebug = data.adminDebug || null;
              }
              if (data.order) {
                setAirtimeOrders((prev) => [
                  data.order!,
                  ...prev.filter((o) => o.reference !== data.order!.reference),
                ]);
              }
              continue;
            }

            const order: VtuOrderReceiptModel = data.order || {
              id: `3X-AIR-${Date.now()}-${i}`,
              reference: `3X-AIR-${Date.now()}-${i}`,
              serviceType: 'airtime',
              serviceLabel: 'Airtime Top-Up',
              providerName: activeNetwork,
              target: targetPhone,
              planLabel: `${activeNetwork} Airtime ₦${amountPerNumber.toLocaleString()}`,
              quantity: 1,
              amountCharged: unitPayable,
              status: 'success',
              message: 'TRANSACTION SUCCESSFUL',
              createdAt: new Date().toLocaleString(),
              updatedAt: new Date().toLocaleString(),
            };

            completedOrders.push(order);
            setAirtimeOrders((prev) => [
              order,
              ...prev.filter((o) => o.reference !== order.reference),
            ]);
            archiveReceiptToCloud(order);
          }

          if (completedOrders.length === 0) {
            const branded = get3XHubErrorMessage(firstErrorMessage || 'Airtime purchase failed', 'vtu', totalRefunded);
            setOrderFeedback({
              kind: 'error',
              message: branded.message,
              refunded: totalRefunded > 0,
            });
            onTransactionError?.(
              firstErrorMessage || 'Airtime purchase failed',
              'vtu',
              totalRefunded,
              undefined,
              firstAdminDebug
            );
            return { ok: true };
          }

          const latestReceipt = completedOrders[completedOrders.length - 1];
          const successMsg =
            completedOrders.length === 1
              ? `You have recharged ₦${amountPerNumber.toLocaleString()} ${activeNetwork} Airtime to ${targets[0]}.`
              : `Completed ${completedOrders.length} of ${targets.length} ${activeNetwork} Airtime recharges (₦${amountPerNumber.toLocaleString()} each).`;

          setOrderFeedback({
            kind: latestReceipt.status === 'pending' ? 'pending' : 'success',
            message: successMsg,
            receipt: latestReceipt,
          });

          onTransactionSuccess?.({
            title: 'Transaction Successful!',
            message: successMsg,
            reference: latestReceipt.reference,
            amount: completedOrders.reduce((sum, item) => sum + item.amountCharged, 0),
            serviceId: 'buy_airtime',
            serviceName: `${activeNetwork} Airtime Top-Up`,
            theme: 'emerald',
            statusLabel: latestReceipt.status === 'pending' ? 'Processing' : 'Completed',
            dateLabel: latestReceipt.createdAt,
            details: [
              { label: 'Network', value: activeNetwork },
              {
                label: completedOrders.length === 1 ? 'Recipient Phone' : 'Recipients',
                value:
                  completedOrders.length === 1
                    ? targets[0]
                    : `${completedOrders.length} numbers (${targets.slice(0, 2).join(', ')}${targets.length > 2 ? '…' : ''})`,
              },
              { label: 'Amount per Line', value: `₦${amountPerNumber.toLocaleString()}` },
            ],
            primaryButtonLabel: 'View Receipt',
            secondaryButtonLabel: 'Buy Again',
            onPrimaryAction: () => {
              setPreviewReceiptOrder(latestReceipt);
            },
            onSecondaryAction: () => {
              setPhoneNumber('');
              setBulkNumbersInput('');
              setAmountInput('');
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
          setBulkProgress(null);
        }
      }
    );
  };

  const handleReconcileOrder = async (reference: string) => {
    setReconcilingRef(reference);
    try {
      const res = await apiFetch(`/api/vtu/orders/${encodeURIComponent(reference)}/reconcile`, {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        walletBalance?: number;
        order?: VtuOrderReceiptModel;
      };
      if (typeof data.walletBalance === 'number') {
        onWalletUpdated(data.walletBalance);
      }
      if (data.order) {
        setAirtimeOrders((prev) =>
          prev.map((item) => (item.reference === reference ? data.order! : item))
        );
      }
    } catch {
      // Ignore network hiccup during manual check
    } finally {
      setReconcilingRef(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Top Utility Strip (Airtime-Only Controls) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 text-slate-200 font-semibold tabular-nums">
            <Wallet className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-slate-400">Wallet:</span>
            <span className="font-extrabold text-white">₦{walletBalance.toLocaleString()}</span>
          </div>
          <button
            type="button"
            onClick={onOpenFundWallet}
            className="px-3 py-1.5 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/35 text-amber-300 font-bold text-xs transition cursor-pointer"
          >
            Fund Wallet
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            if (viewMode === 'buy') {
              setViewMode('orders');
              void loadAirtimePricingAndOrders();
            } else {
              setViewMode('buy');
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#070D1B] hover:bg-white/[0.08] border border-white/15 text-xs font-bold text-slate-200 transition cursor-pointer"
        >
          {viewMode === 'buy' ? (
            <>
              <History className="w-3.5 h-3.5 text-amber-400" />
              <span>Airtime Orders ({airtimeOrders.length})</span>
            </>
          ) : (
            <>
              <ArrowLeft className="w-3.5 h-3.5 text-amber-400" />
              <span>Back to Buy Airtime</span>
            </>
          )}
        </button>
      </div>

      {viewMode === 'orders' ? (
        /* Airtime-Only Order History View */
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">Recent Airtime Orders</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                View your official 3X Hub Airtime receipts or download PDF copies anytime.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAirtimePricingAndOrders()}
              disabled={loadingOrders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {loadingOrders && airtimeOrders.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>Loading airtime history...</span>
            </div>
          ) : airtimeOrders.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Smartphone className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">No airtime orders yet</p>
              <p className="text-xs text-slate-500">
                Completed MTN, Glo, Airtel, and 9mobile airtime top-ups will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {airtimeOrders.map((order) => (
                <div
                  key={order.reference}
                  className="rounded-xl bg-[#0D1629] border border-white/10 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-extrabold text-white">
                        {order.providerName} Airtime
                      </span>
                      <span className="text-slate-500">·</span>
                      <span className="font-mono text-sky-300 font-semibold">{order.target}</span>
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
                        {order.refunded ? ' (Refunded)' : ''}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 font-mono truncate">
                      Ref: {order.reference} · {order.createdAt}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span className="text-sm font-extrabold text-amber-300 tabular-nums mr-1">
                      ₦{order.amountCharged.toLocaleString()}
                    </span>
                    {order.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => void handleReconcileOrder(order.reference)}
                        disabled={reconcilingRef === order.reference}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${reconcilingRef === order.reference ? 'animate-spin' : ''}`}
                        />
                        <span>Check</span>
                      </button>
                    )}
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
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Dedicated Airtime-Only Stacked Workflow (Matches Reference Layout + Original Dark Background) */
        <form onSubmit={handleBuyAirtime} className="space-y-4">
          {/* SECTION 1: SELECT NETWORK PROVIDER */}
          <div className="rounded-2xl bg-[#070D1B] border border-amber-500/20 p-4 sm:p-5 space-y-3">
            <p className="text-xs font-bold tracking-wider uppercase text-slate-400">
              SELECT NETWORK PROVIDER
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {DATA_NETWORKS.map((net) => {
                const isSelected = selectedNetwork === net;
                const theme = NETWORK_THEME[net];
                return (
                  <button
                    key={net}
                    type="button"
                    onClick={() => {
                      setSelectedNetwork(net);
                      setOrderFeedback(null);
                    }}
                    className={`relative flex flex-col items-center justify-center gap-2.5 py-4 px-3 rounded-2xl border-2 transition cursor-pointer ${
                      isSelected
                        ? `${theme.activeBorder} ${theme.activeBg} shadow-[0_0_24px_rgba(251,191,36,0.14)]`
                        : 'border-white/10 bg-[#0D1629] hover:border-white/25 hover:bg-[#111D35]'
                    }`}
                  >
                    {isSelected && (
                      <span
                        className={`absolute top-2.5 right-2.5 w-5 h-5 rounded-full flex items-center justify-center shadow-sm ${theme.checkBg}`}
                        aria-hidden="true"
                      >
                        <Check className="w-3 h-3 stroke-[3]" />
                      </span>
                    )}
                    <NetworkProviderLogo network={net} />
                    <span
                      className={`text-xs sm:text-sm font-extrabold tracking-wide ${
                        isSelected ? theme.activeText : 'text-slate-200'
                      }`}
                    >
                      {theme.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* SECTION 2: PURCHASE TYPE (Single | Bulk) */}
          <div className="rounded-2xl bg-[#070D1B] border border-amber-500/20 p-4 sm:p-5 space-y-3">
            <p className="text-xs font-bold tracking-wider uppercase text-slate-400">
              PURCHASE TYPE
            </p>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0D1629] border border-white/10">
              <button
                type="button"
                onClick={() => {
                  setPurchaseType('single');
                  setOrderFeedback(null);
                }}
                className={`py-2.5 px-4 rounded-lg text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                  purchaseType === 'single'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-md shadow-orange-500/25'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Single
              </button>
              <button
                type="button"
                onClick={() => {
                  setPurchaseType('bulk');
                  setOrderFeedback(null);
                }}
                className={`py-2.5 px-4 rounded-lg text-xs sm:text-sm font-extrabold transition cursor-pointer ${
                  purchaseType === 'bulk'
                    ? 'bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-md shadow-orange-500/25'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Bulk
              </button>
            </div>
          </div>

          {/* SECTION 3: PHONE NUMBER (Single or Bulk) */}
          <div className="rounded-2xl bg-[#070D1B] border border-amber-500/20 p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="buy-airtime-phone"
                className="text-xs font-bold tracking-wider uppercase text-slate-400"
              >
                {purchaseType === 'single' ? 'PHONE NUMBER' : 'PHONE NUMBERS (COMMA OR NEW LINE)'}
              </label>
              {purchaseType === 'single' && phoneNumber.trim().length > 0 && (
                <span
                  className={`text-[11px] font-semibold tabular-nums ${
                    isSinglePhoneValid ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {isSinglePhoneValid ? normalizedSinglePhone : '11 digits required'}
                </span>
              )}
              {purchaseType === 'bulk' && bulkNumbersInput.trim().length > 0 && (
                <span className="text-[11px] font-semibold text-emerald-400 tabular-nums">
                  {bulkParsed.valid.length} valid
                  {bulkParsed.invalid.length > 0 ? ` · ${bulkParsed.invalid.length} invalid` : ''}
                </span>
              )}
            </div>

            {purchaseType === 'single' ? (
              <input
                id="buy-airtime-phone"
                type="tel"
                inputMode="tel"
                maxLength={15}
                value={phoneNumber}
                onChange={(e) => {
                  setPhoneNumber(e.target.value);
                  setOrderFeedback(null);
                }}
                placeholder="e.g. 08012345678"
                autoComplete="tel"
                className="w-full px-4 py-3.5 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
              />
            ) : (
              <textarea
                id="buy-airtime-phone"
                rows={3}
                value={bulkNumbersInput}
                onChange={(e) => {
                  setBulkNumbersInput(e.target.value);
                  setOrderFeedback(null);
                }}
                placeholder={'08012345678\n08098765432, 07031234567'}
                className="w-full px-4 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 resize-y"
              />
            )}
          </div>

          {/* SECTION 4: AMOUNT */}
          <div className="rounded-2xl bg-[#070D1B] border border-amber-500/20 p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="buy-airtime-amount"
                className="text-xs font-bold tracking-wider uppercase text-slate-400"
              >
                AMOUNT
              </label>
              {isAmountValid && (
                <span className="text-[11px] font-bold text-emerald-400 tabular-nums">
                  Payable: ₦{totalPayable.toLocaleString()}
                  {purchaseType === 'bulk' && recipientList.length > 1
                    ? ` (${recipientList.length} × ₦${unitPayable.toLocaleString()})`
                    : unitPayable < numericAmount
                      ? ` (Save ₦${(numericAmount - unitPayable).toLocaleString()})`
                      : ''}
                </span>
              )}
            </div>

            <input
              id="buy-airtime-amount"
              type="number"
              min={50}
              max={50000}
              inputMode="numeric"
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setOrderFeedback(null);
              }}
              placeholder="Enter amount e.g. 500"
              className="w-full px-4 py-3.5 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold tabular-nums text-white placeholder-slate-500 focus:outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
            />

            <div className="flex flex-wrap gap-2">
              {QUICK_AMOUNTS.map((amt) => {
                const active = numericAmount === amt;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => {
                      setAmountInput(String(amt));
                      setOrderFeedback(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold tabular-nums border transition cursor-pointer ${
                      active
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-[#0D1629] text-slate-300 border-white/10 hover:border-amber-400/40 hover:text-white'
                    }`}
                  >
                    ₦{amt.toLocaleString()}
                  </button>
                );
              })}
            </div>
          </div>

          {/* SECTION 5: AMBER VALIDATION CHECKLIST BOX */}
          {missingChecklist.length > 0 && (
            <div className="rounded-2xl bg-amber-500/12 border border-amber-400/35 px-4 py-3.5 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Please complete the following:</span>
              </div>
              <ul className="pl-6 space-y-0.5 text-xs text-amber-200/90 list-disc">
                {missingChecklist.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {/* INLINE FEEDBACK + QUICK RECEIPT ACTIONS */}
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
                    <span>Download PDF Receipt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => printVtuReceipt(orderFeedback.receipt!)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold text-xs cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Receipt</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* SECTION 7: FULL-WIDTH "BUY AIRTIME" CTA */}
          <button
            type="submit"
            disabled={!canSubmit}
            className={`w-full py-4 px-6 rounded-full font-extrabold text-sm sm:text-base tracking-wide transition flex items-center justify-center gap-2 ${
              canSubmit
                ? 'bg-gradient-to-r from-orange-500 to-amber-400 hover:from-orange-400 hover:to-amber-300 text-slate-950 shadow-[0_8px_28px_rgba(249,115,22,0.28)] active:scale-[0.99] cursor-pointer'
                : 'bg-amber-400/35 text-amber-100/75 cursor-not-allowed'
            }`}
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {bulkProgress
                    ? `Sending Airtime (${bulkProgress.current} of ${bulkProgress.total})...`
                    : 'Processing Airtime...'}
                </span>
              </>
            ) : selectedNetwork && isAmountValid ? (
              <span>
                Buy {selectedNetwork} Airtime · ₦{totalPayable.toLocaleString()}
              </span>
            ) : (
              <span>Buy Airtime</span>
            )}
          </button>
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
