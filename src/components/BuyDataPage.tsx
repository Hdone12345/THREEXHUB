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
  Phone,
  Printer,
  RefreshCw,
  Wallet,
  Wifi,
} from 'lucide-react';
import {
  applyDataPlanPriceOverrides,
  DATA_NETWORKS,
  DATA_PLAN_FILTER_TYPES,
  DATA_PLANS_BY_NETWORK,
  type DataNetworkId,
  type DataPlanCatalogEntry,
  type DataPlanTypeBadge,
} from '../../lib/dataPlansCatalog';
import { isValidNigerianPhone, normalizeNigerianPhone } from '../../lib/verifyplatformConfig';
import { apiFetch } from '../services/apiClient';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';
import {
  listUserDataOrders,
  loadDataPlanPriceOverrides,
  saveDataOrderRecord,
  subscribeToUserDataOrders,
  updateDataOrderRecordStatus,
  type DataOrderRecord,
} from '../services/dataPlansStore';
import { uploadPaymentReceiptToFirebaseStorage } from '../services/cloudStorage';
import {
  addPendingTransaction,
  loadPendingTransactions,
  reconcilePendingTransactionsWithReferences,
  removePendingTransaction,
  type PendingTransactionEntry,
} from '../utils/pendingTransactionStore';
import {
  buildVtuReceiptPdfBlob,
  downloadVtuReceiptPdf,
  printVtuReceipt,
  vtuOrderToBrandedReceipt,
  type VtuOrderReceiptModel,
} from '../utils/vtuReceipts';
import { BrandedReceiptModal } from './BrandedReceiptCard';
import { get3XHubErrorMessage, type HubErrorServiceType } from '../../lib/hubErrors';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';

interface BuyDataPageProps {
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

export const NETWORK_THEME: Record<
  DataNetworkId,
  {
    label: string;
    activeBorder: string;
    activeBg: string;
    activeText: string;
    checkBg: string;
    accentPrice: string;
  }
> = {
  MTN: {
    label: 'MTN',
    activeBorder: 'border-amber-400',
    activeBg: 'bg-amber-400/12',
    activeText: 'text-amber-300',
    checkBg: 'bg-amber-400 text-slate-950',
    accentPrice: 'text-amber-300',
  },
  GLO: {
    label: 'GLO',
    activeBorder: 'border-emerald-400',
    activeBg: 'bg-emerald-500/12',
    activeText: 'text-emerald-300',
    checkBg: 'bg-emerald-400 text-slate-950',
    accentPrice: 'text-emerald-300',
  },
  AIRTEL: {
    label: 'AIRTEL',
    activeBorder: 'border-rose-500',
    activeBg: 'bg-rose-500/12',
    activeText: 'text-rose-300',
    checkBg: 'bg-rose-500 text-white',
    accentPrice: 'text-rose-300',
  },
  '9MOBILE': {
    label: '9MOBILE',
    activeBorder: 'border-lime-400',
    activeBg: 'bg-lime-500/12',
    activeText: 'text-lime-300',
    checkBg: 'bg-lime-400 text-slate-950',
    accentPrice: 'text-lime-300',
  },
};

const TYPE_BADGE_STYLES: Record<DataPlanTypeBadge, string> = {
  GIFTING: 'bg-amber-500/15 text-amber-300 border border-amber-400/30',
  SME: 'bg-sky-500/15 text-sky-300 border border-sky-400/30',
  CGIFTING: 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30',
  DATATRANSFER: 'bg-orange-500/15 text-orange-300 border border-orange-400/30',
};

export function NetworkProviderLogo({ network }: { network: DataNetworkId }) {
  if (network === 'MTN') {
    return (
      <svg viewBox="0 0 64 44" className="w-12 h-9 shrink-0" aria-hidden="true">
        <rect width="64" height="44" rx="8" fill="#FFCC00" />
        <ellipse cx="32" cy="22" rx="24" ry="13.5" fill="none" stroke="#111827" strokeWidth="2.8" />
        <text
          x="32"
          y="26.5"
          textAnchor="middle"
          fill="#111827"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontWeight="900"
          fontSize="14"
          letterSpacing="0.5"
        >
          MTN
        </text>
      </svg>
    );
  }
  if (network === 'GLO') {
    return (
      <svg viewBox="0 0 48 48" className="w-10 h-10 shrink-0" aria-hidden="true">
        <circle cx="24" cy="24" r="22" fill="#00A859" />
        <text
          x="24"
          y="30"
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontWeight="900"
          fontSize="18"
          letterSpacing="-0.5"
        >
          glo
        </text>
      </svg>
    );
  }
  if (network === 'AIRTEL') {
    return (
      <svg viewBox="0 0 48 48" className="w-10 h-10 shrink-0" aria-hidden="true">
        <rect width="48" height="48" rx="9" fill="#E40000" />
        <path
          d="M27.5 11.5C21.5 11.5 16 15.8 16 20.5c0 2.7 1.8 4.4 4.1 4.4 2.4 0 4.3-1.6 5.8-3.8-.6 2.8-.2 4.8 1.5 5.4 2 .7 4.9-1.2 6.2-4.6 1.5-3.8-.2-10.4-6.1-10.4z"
          fill="#FFFFFF"
        />
        <text
          x="24"
          y="39.5"
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontWeight="800"
          fontSize="11.5"
        >
          airtel
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 48" className="w-10 h-10 shrink-0" aria-hidden="true">
      <rect width="48" height="48" rx="9" fill="#052E16" />
      <circle cx="24" cy="18" r="7.5" fill="none" stroke="#84CC16" strokeWidth="3.5" />
      <path d="M31.5 18c0 9-4 15-10.5 16.5" fill="none" stroke="#22C55E" strokeWidth="3.5" strokeLinecap="round" />
      <text
        x="24"
        y="43"
        textAnchor="middle"
        fill="#DCFCE7"
        fontFamily="system-ui, -apple-system, sans-serif"
        fontWeight="800"
        fontSize="8"
      >
        9mobile
      </text>
    </svg>
  );
}

export default function BuyDataPage({
  cloudUserId,
  authSessionToken,
  walletBalance,
  onWalletUpdated,
  onOpenFundWallet,
  onRequestPinAction,
  onTransactionSuccess,
  onTransactionError,
}: BuyDataPageProps) {
  const [viewMode, setViewMode] = useState<'buy' | 'orders'>('buy');
  const [selectedNetwork, setSelectedNetwork] = useState<DataNetworkId>('MTN');
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<'ALL' | DataPlanTypeBadge>('ALL');
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [phoneNumber, setPhoneNumber] = useState('');

  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [livePlansByNetwork, setLivePlansByNetwork] = useState<
    Record<DataNetworkId, DataPlanCatalogEntry[]> | null
  >(null);
  const [submitting, setSubmitting] = useState(false);
  const [orderFeedback, setOrderFeedback] = useState<{
    kind: 'success' | 'pending' | 'error';
    message: string;
    refunded?: boolean;
    receipt?: VtuOrderReceiptModel;
  } | null>(null);

  const [dataOrders, setDataOrders] = useState<DataOrderRecord[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [hasLoadedOrders, setHasLoadedOrders] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<PendingTransactionEntry[]>([]);
  const [reconcilingRef, setReconcilingRef] = useState<string | null>(null);
  const [previewReceiptOrder, setPreviewReceiptOrder] = useState<VtuOrderReceiptModel | null>(null);

  // Load editable prices from Firestore `settings/data_plans` + live Bigisub plans once on mount
  useEffect(() => {
    let active = true;
    void loadDataPlanPriceOverrides().then((overrides) => {
      if (active) setPriceOverrides(overrides);
    });
    void apiFetch('/api/vtu/catalog', {
      method: 'GET',
      tokenOverride: authSessionToken ?? undefined,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            dataPlansSource?: string;
            dataPlans?: Array<{
              id: string;
              network: DataNetworkId;
              planType?: string;
              badgeType?: DataPlanTypeBadge;
              sizeLabel?: string;
              name: string;
              validity?: string;
              providerCost: number;
              sellingPrice: number;
            }>;
          } | null
        ) => {
          if (!active || !data || data.dataPlansSource !== 'live_api' || !Array.isArray(data.dataPlans)) {
            return;
          }
          const grouped: Record<DataNetworkId, DataPlanCatalogEntry[]> = {
            MTN: [],
            GLO: [],
            AIRTEL: [],
            '9MOBILE': [],
          };
          for (const item of data.dataPlans) {
            if (!grouped[item.network]) continue;
            const badge: DataPlanTypeBadge =
              item.badgeType ||
              (item.planType === 'CORPORATE GIFTING'
                ? 'CGIFTING'
                : item.planType === 'DIRECT'
                  ? 'DATATRANSFER'
                  : item.planType === 'GIFTING'
                    ? 'GIFTING'
                    : 'SME');
            grouped[item.network].push({
              id: String(item.id),
              network: item.network,
              size: item.sizeLabel || item.name,
              price: Math.round(Number(item.sellingPrice || item.providerCost || 0)),
              validity: item.validity || '30 days',
              type: badge,
              providerPlanId: String(item.id),
            });
          }
          for (const net of DATA_NETWORKS) {
            grouped[net].sort((a, b) => a.price - b.price);
          }
          const totalCount =
            grouped.MTN.length +
            grouped.GLO.length +
            grouped.AIRTEL.length +
            grouped['9MOBILE'].length;
          if (totalCount > 0) {
            setLivePlansByNetwork(grouped);
          }
        }
      )
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [authSessionToken]);

  const loadDataOrders = useCallback(async () => {
    if (!cloudUserId) return;
    setLoadingOrders(true);
    try {
      const list = await listUserDataOrders(cloudUserId);
      setDataOrders(list);
      setHasLoadedOrders(true);
    } finally {
      setLoadingOrders(false);
    }
  }, [cloudUserId]);

  // Real-time Firestore listener (backed by IndexedDB offline cache) + pending order reconciliation
  useEffect(() => {
    if (!cloudUserId) return;
    setPendingOrders(
      loadPendingTransactions(cloudUserId).filter((p) => p.service === 'data')
    );
    setLoadingOrders(true);
    const unsubscribe = subscribeToUserDataOrders(
      cloudUserId,
      (list) => {
        setDataOrders(list);
        setHasLoadedOrders(true);
        setLoadingOrders(false);
        const remaining = reconcilePendingTransactionsWithReferences(
          cloudUserId,
          new Set(list.map((item) => item.reference))
        );
        setPendingOrders(remaining.filter((p) => p.service === 'data'));
      },
      () => {
        setLoadingOrders(false);
        setHasLoadedOrders(true);
      }
    );
    return () => {
      unsubscribe();
    };
  }, [cloudUserId]);

  const networkPlans = useMemo(() => {
    const baseList =
      livePlansByNetwork && livePlansByNetwork[selectedNetwork].length > 0
        ? livePlansByNetwork[selectedNetwork]
        : DATA_PLANS_BY_NETWORK[selectedNetwork];
    return applyDataPlanPriceOverrides(baseList, priceOverrides);
  }, [livePlansByNetwork, selectedNetwork, priceOverrides]);

  const typeCounts = useMemo(() => {
    const counts: Record<'ALL' | DataPlanTypeBadge, number> = {
      ALL: networkPlans.length,
      SME: 0,
      GIFTING: 0,
      CGIFTING: 0,
      DATATRANSFER: 0,
    };
    for (const p of networkPlans) {
      counts[p.type] += 1;
    }
    return counts;
  }, [networkPlans]);

  const visiblePlans = useMemo(() => {
    if (selectedTypeFilter === 'ALL') return networkPlans;
    return networkPlans.filter((p) => p.type === selectedTypeFilter);
  }, [networkPlans, selectedTypeFilter]);

  const selectedPlan: DataPlanCatalogEntry | null = useMemo(
    () => networkPlans.find((p) => p.id === selectedPlanId) || null,
    [networkPlans, selectedPlanId]
  );

  const normalizedPhone = normalizeNigerianPhone(phoneNumber);
  const isPhoneValid = isValidNigerianPhone(normalizedPhone);

  const missingChecklist = useMemo(() => {
    const items: string[] = [];
    if (!selectedPlan) items.push('Select a data plan');
    if (!isPhoneValid) items.push('Enter phone number');
    return items;
  }, [selectedPlan, isPhoneValid]);

  const canSubmit = missingChecklist.length === 0 && !submitting;

  const handleSelectNetwork = (net: DataNetworkId) => {
    setSelectedNetwork(net);
    setSelectedTypeFilter('ALL');
    setSelectedPlanId('');
    setOrderFeedback(null);
  };

  const handleBuyData = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan || !isPhoneValid) return;

    if (walletBalance < selectedPlan.price) {
      setOrderFeedback({
        kind: 'error',
        message: `Insufficient wallet balance. Required: ₦${selectedPlan.price.toLocaleString()}, Available: ₦${walletBalance.toLocaleString()}.`,
      });
      return;
    }

    const activePlan = selectedPlan;
    const recipientPhone = normalizedPhone;
    setOrderFeedback(null);

    onRequestPinAction(
      `Buy Data (${activePlan.network} ${activePlan.size})`,
      recipientPhone,
      activePlan.price,
      async (pin: string) => {
        setSubmitting(true);
        let pendingLocalId = '';
        if (cloudUserId) {
          const addedPending = addPendingTransaction(cloudUserId, {
            service: 'data',
            label: `${activePlan.network} ${activePlan.size}`,
            target: recipientPhone,
            amount: activePlan.price,
          });
          pendingLocalId = addedPending.id;
          setPendingOrders(
            loadPendingTransactions(cloudUserId).filter((p) => p.service === 'data')
          );
        }
        try {
          const res = await apiFetch('/api/vtu/order', {
            method: 'POST',
            tokenOverride: authSessionToken ?? undefined,
            body: JSON.stringify({
              serviceType: 'data',
              network: activePlan.network,
              planId: activePlan.id,
              phoneNumber: recipientPhone,
              transactionPin: pin,
              pin,
            }),
          });

          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
            code?: string;
            refunded?: boolean;
            refundedAmount?: number;
            walletBalance?: number;
            cloudSaved?: boolean;
            transactions?: Array<{
              id: string;
              reference: string;
              type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
              description: string;
              amount: number;
              status: 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
              timestamp: string;
            }>;
            order?: VtuOrderReceiptModel & {
              status?: 'pending' | 'success' | 'failed';
              providerReference?: string;
              message?: string;
            };
            adminDebug?: AdminErrorDebugInfo | null;
          };

          if (typeof data.walletBalance === 'number') {
            onWalletUpdated(data.walletBalance, data.transactions);
          }

          if (
            data.code === 'INVALID_PIN' ||
            data.code === 'PIN_NOT_SET' ||
            (res.status === 403 && /pin/i.test(String(data.error || '')))
          ) {
            if (cloudUserId && pendingLocalId) {
              removePendingTransaction(cloudUserId, pendingLocalId);
              setPendingOrders(
                loadPendingTransactions(cloudUserId).filter((p) => p.service === 'data')
              );
            }
            return { ok: false, error: data.error || 'Incorrect 4-digit Transaction PIN.' };
          }

          if (!res.ok || !data.ok) {
            if (cloudUserId && pendingLocalId) {
              removePendingTransaction(cloudUserId, pendingLocalId);
              setPendingOrders(
                loadPendingTransactions(cloudUserId).filter((p) => p.service === 'data')
              );
            }
            const refundedAmt = data.refunded
              ? typeof data.refundedAmount === 'number'
                ? data.refundedAmount
                : activePlan.price
              : 0;
            const branded = get3XHubErrorMessage(
              data.error || `HTTP ${res.status}`,
              'data',
              refundedAmt
            );
            setOrderFeedback({
              kind: 'error',
              message: branded.message,
              refunded: refundedAmt > 0,
            });
            onTransactionError?.(
              data.error || `HTTP ${res.status}`,
              'data',
              refundedAmt,
              undefined,
              data.adminDebug || null
            );
            return { ok: true };
          }

          const order = data.order;
          const effectiveStatus =
            order?.status === 'success' ? 'success' : order?.status === 'failed' ? 'failed' : 'pending';
          const effectiveRef = order?.reference || `3X-DATA-${Date.now()}`;
          const effectiveMsg =
            order?.message ||
            (effectiveStatus === 'success'
              ? `You have gifted ${activePlan.size} to ${recipientPhone}.`
              : `Your data order has been submitted (${effectiveRef}).`);

          // Server already persists atomically to Firestore before responding; only save client-side as fallback if cloudSaved is false
          if (cloudUserId && !data.cloudSaved) {
            const saved = await saveDataOrderRecord({
              userId: cloudUserId,
              network: activePlan.network,
              planId: activePlan.id,
              planSize: activePlan.size,
              planType: activePlan.type,
              validity: activePlan.validity,
              phoneNumber: recipientPhone,
              amount: order?.amountCharged ?? activePlan.price,
              status: effectiveStatus,
              reference: effectiveRef,
              providerReference: order?.providerReference || effectiveRef,
              message: effectiveMsg,
            });
            if (saved.record) {
              setDataOrders((prev) => [
                saved.record!,
                ...prev.filter((item) => item.docId !== saved.record!.docId),
              ]);
            }
          }
          if (cloudUserId && pendingLocalId) {
            removePendingTransaction(cloudUserId, pendingLocalId);
            setPendingOrders(
              loadPendingTransactions(cloudUserId).filter((p) => p.service === 'data')
            );
          }

          const receiptModel: VtuOrderReceiptModel = order || {
            id: effectiveRef,
            reference: effectiveRef,
            serviceType: 'data',
            serviceLabel: 'Data Bundles',
            providerName: activePlan.network,
            target: recipientPhone,
            planLabel: `${activePlan.network} ${activePlan.size} (${activePlan.type} · ${activePlan.validity})`,
            quantity: 1,
            amountCharged: activePlan.price,
            status: effectiveStatus,
            message: effectiveMsg,
            createdAt: new Date().toLocaleString(),
            updatedAt: new Date().toLocaleString(),
          };

          // Archive VTU receipt PDF permanently to Firebase Storage (`receipts/{uid}/{ref}.pdf`)
          if (cloudUserId) {
            try {
              const { blob, fileName } = buildVtuReceiptPdfBlob(receiptModel);
              void uploadPaymentReceiptToFirebaseStorage({
                userId: cloudUserId,
                txId: effectiveRef,
                blob,
                fileName,
                label: `Data Receipt · ${activePlan.network} ${activePlan.size} (${recipientPhone})`,
              });
            } catch {
              // Non-blocking receipt archival
            }
          }

          setOrderFeedback({
            kind: effectiveStatus === 'success' ? 'success' : 'pending',
            message: effectiveMsg,
            receipt: receiptModel,
          });

          onTransactionSuccess?.({
            title: 'Transaction Successful!',
            message: `You have gifted ${activePlan.size} to ${recipientPhone}.`,
            reference: effectiveRef,
            amount: receiptModel.amountCharged,
            serviceId: 'buy_data',
            serviceName: `${activePlan.network} Data (${activePlan.size})`,
            theme: 'sky',
            statusLabel: effectiveStatus === 'success' ? 'Completed' : 'Processing',
            dateLabel: receiptModel.createdAt,
            details: [
              { label: 'Network', value: activePlan.network },
              { label: 'Recipient Phone', value: recipientPhone },
              { label: 'Data Plan', value: `${activePlan.network} ${activePlan.size}` },
              ...(activePlan.validity ? [{ label: 'Validity', value: activePlan.validity }] : []),
            ],
            primaryButtonLabel: 'View Receipt',
            secondaryButtonLabel: 'Buy Again',
            onPrimaryAction: () => {
              setPreviewReceiptOrder(receiptModel);
              void loadDataOrders();
            },
            onSecondaryAction: () => {
              setPhoneNumber('');
              setSelectedPlanId('');
              setOrderFeedback(null);
              setViewMode('buy');
            },
          });

          return { ok: true };
        } catch (err) {
          const branded = get3XHubErrorMessage(err, 'data');
          setOrderFeedback({
            kind: 'error',
            message: branded.message,
          });
          onTransactionError?.(err, 'data', 0);
          return { ok: true };
        } finally {
          setSubmitting(false);
        }
      }
    );
  };

  const handleReconcileOrder = async (order: DataOrderRecord) => {
    setReconcilingRef(order.reference);
    try {
      const res = await apiFetch(
        `/api/vtu/orders/${encodeURIComponent(order.reference)}/reconcile`,
        {
          method: 'POST',
          tokenOverride: authSessionToken ?? undefined,
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        walletBalance?: number;
        transactions?: Array<{
          id: string;
          reference: string;
          type: 'PAYSTACK_FUNDING' | 'SERVICE_DEBIT' | 'WALLET_REFUND';
          description: string;
          amount: number;
          status: 'PAID' | 'COMPLETED' | 'FAILED' | 'REFUNDED';
          timestamp: string;
        }>;
        order?: {
          status?: 'pending' | 'success' | 'failed';
          providerReference?: string;
          message?: string;
        };
      };
      if (typeof data.walletBalance === 'number') {
        onWalletUpdated(data.walletBalance, data.transactions);
      }
      if (res.ok && data.order?.status) {
        const nextStatus =
          data.order.status === 'success'
            ? 'success'
            : data.order.status === 'failed'
              ? 'failed'
              : 'pending';
        await updateDataOrderRecordStatus(order.docId, {
          status: nextStatus,
          providerReference: data.order.providerReference || order.providerReference,
          message: data.order.message || order.message,
        });
        setDataOrders((prev) =>
          prev.map((item) =>
            item.docId === order.docId
              ? {
                  ...item,
                  status: nextStatus,
                  providerReference: data.order?.providerReference || item.providerReference,
                  message: data.order?.message || item.message,
                }
              : item
          )
        );
      }
    } finally {
      setReconcilingRef(null);
    }
  };

  const buildReceiptFromOrder = (order: DataOrderRecord): VtuOrderReceiptModel => ({
    id: order.docId,
    reference: order.reference,
    providerReference: order.providerReference,
    serviceType: 'data',
    serviceLabel: 'Data Bundles',
    providerName: order.network,
    target: order.phoneNumber,
    planLabel: `${order.network} ${order.planSize} (${order.planType} · ${order.validity})`,
    quantity: 1,
    amountCharged: order.amount,
    status: order.status,
    message: order.message,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  });

  return (
    <div className="space-y-5">
      {/* Compact Data-Only Action Bar (Wallet Balance Badge + View Data Orders Link — NO other VTU tabs) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenFundWallet}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#070D1B] hover:bg-white/[0.06] border border-sky-400/25 text-xs font-bold text-sky-300 transition cursor-pointer tabular-nums"
          >
            <Wallet className="w-3.5 h-3.5 text-sky-400" />
            <span>Balance: ₦{walletBalance.toLocaleString()}</span>
            <span className="text-sky-400/80 font-semibold">· Top Up</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            const next = viewMode === 'buy' ? 'orders' : 'buy';
            setViewMode(next);
            if (next === 'orders') void loadDataOrders();
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#070D1B] hover:bg-white/[0.08] border border-white/15 text-xs font-bold text-slate-200 transition cursor-pointer"
        >
          {viewMode === 'orders' ? (
            <>
              <ArrowLeft className="w-3.5 h-3.5 text-sky-400" />
              <span>Back to Buy Data</span>
            </>
          ) : (
            <>
              <History className="w-3.5 h-3.5 text-sky-400" />
              <span>View Data Orders ({dataOrders.length})</span>
            </>
          )}
        </button>
      </div>

      {viewMode === 'orders' ? (
        /* Dedicated Data Orders History View */
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-50">Data Orders History</h3>
              <p className="text-xs text-slate-400">
                Permanent Firebase archive of all your MTN, GLO, AIRTEL &amp; 9MOBILE data orders
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadDataOrders()}
              disabled={loadingOrders}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#070D1B] hover:bg-white/[0.08] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loadingOrders ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          {pendingOrders.length > 0 && (
            <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-3.5 py-2.5 flex items-center gap-2 text-xs text-sky-200">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
              <span>
                Syncing {pendingOrders.length} recent data{' '}
                {pendingOrders.length === 1 ? 'purchase' : 'purchases'} with Firebase…
              </span>
            </div>
          )}

          {(loadingOrders || !hasLoadedOrders) && dataOrders.length === 0 ? (
            <div className="space-y-3" aria-label="Loading data orders">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-2.5 animate-pulse"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-3.5 w-44 rounded bg-white/[0.08]" />
                    <div className="h-3 w-16 rounded bg-white/[0.06]" />
                  </div>
                  <div className="h-3 w-56 max-w-full rounded bg-white/[0.05]" />
                </div>
              ))}
            </div>
          ) : dataOrders.length === 0 ? (
            <div className="py-12 text-center rounded-2xl bg-[#070D1B] border border-white/[0.08] space-y-2">
              <Wifi className="w-7 h-7 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">No data orders yet</p>
              <p className="text-xs text-slate-500">
                Completed and pending data purchases will appear here automatically.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {dataOrders.map((order) => (
                <div
                  key={order.docId}
                  className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-100">
                        {order.network} {order.planSize}{' '}
                        <span className="text-xs font-semibold text-slate-400">
                          · {order.validity} ({order.planType})
                        </span>
                      </p>
                      <p className="text-xs font-mono text-slate-400 tabular-nums mt-0.5">
                        {order.phoneNumber} · ₦{order.amount.toLocaleString()} · {order.createdAt}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-bold ${
                        order.status === 'success'
                          ? 'text-emerald-400'
                          : order.status === 'failed'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {order.status === 'success' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : order.status === 'failed' ? (
                        <AlertCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      <span className="capitalize">{order.status}</span>
                    </span>
                  </div>

                  {order.message && (
                    <p className="text-xs text-slate-300">{order.message}</p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                    <span className="text-[11px] font-mono text-slate-500">
                      Ref: {order.reference}
                    </span>
                    <div className="flex items-center gap-2">
                      {order.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => void handleReconcileOrder(order)}
                          disabled={reconcilingRef === order.reference}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${reconcilingRef === order.reference ? 'animate-spin' : ''}`}
                          />
                          <span>Check Status</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setPreviewReceiptOrder(buildReceiptFromOrder(order))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-xs font-bold cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        <span>View Receipt</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadVtuReceiptPdf(buildReceiptFromOrder(order))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 text-xs font-bold cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download PDF</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* Main Data-Only Purchase Workflow */
        <form onSubmit={handleBuyData} className="space-y-6">
          {/* SECTION 1: SELECT NETWORK PROVIDER (4 Official Brand Logo Cards) */}
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-3.5">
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
                    onClick={() => handleSelectNetwork(net)}
                    className={`relative flex flex-col items-center justify-center gap-2.5 py-4 px-3 rounded-2xl border-2 transition cursor-pointer ${
                      isSelected
                        ? `${theme.activeBorder} ${theme.activeBg} shadow-[0_0_24px_rgba(251,191,36,0.12)]`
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

          {/* SECTION 2: SELECT DATA PLAN (Quick Filter Bar + Scrollable 3-Column Card Grid) */}
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold tracking-wider uppercase text-slate-400">
                  SELECT DATA PLAN
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  Showing {visiblePlans.length} {selectedNetwork} plans
                  {selectedPlan
                    ? ` · Selected: ${selectedPlan.size} (₦${selectedPlan.price.toLocaleString()})`
                    : ''}
                </p>
              </div>

              {/* Optional Quick Filter Pill Bar */}
              <div className="flex flex-wrap items-center gap-1.5">
                {DATA_PLAN_FILTER_TYPES.map((filterType) => {
                  const count = typeCounts[filterType];
                  if (filterType !== 'ALL' && count === 0) return null;
                  const active = selectedTypeFilter === filterType;
                  return (
                    <button
                      key={filterType}
                      type="button"
                      onClick={() => setSelectedTypeFilter(filterType)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition cursor-pointer ${
                        active
                          ? 'bg-sky-400 text-slate-950 shadow-sm'
                          : 'bg-[#0D1629] text-slate-300 hover:text-white border border-white/10'
                      }`}
                    >
                      {filterType === 'ALL' ? 'All' : filterType} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Scrollable 3-Column Data Plan Card Grid (2 columns on mobile, 3 on desktop) */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3 max-h-[430px] overflow-y-auto pr-1.5">
              {visiblePlans.map((plan) => {
                const isSelected = selectedPlanId === plan.id;
                const theme = NETWORK_THEME[plan.network];
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlanId(plan.id);
                      setOrderFeedback(null);
                    }}
                    className={`relative flex flex-col items-center justify-center text-center rounded-2xl p-3.5 sm:p-4 border-2 transition cursor-pointer ${
                      isSelected
                        ? `${theme.activeBorder} ${theme.activeBg} shadow-md`
                        : 'border-white/[0.08] bg-[#0D1629] hover:border-white/25 hover:bg-[#111D35]'
                    }`}
                  >
                    {isSelected && (
                      <span
                        className={`absolute top-2 right-2 w-4.5 h-4.5 rounded-full flex items-center justify-center ${theme.checkBg}`}
                        aria-hidden="true"
                      >
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}

                    {/* Data Size */}
                    <span className="text-sm sm:text-base font-extrabold text-slate-50 leading-tight">
                      {plan.size}
                    </span>

                    {/* Price */}
                    <span
                      className={`mt-1 text-sm sm:text-base font-black tabular-nums ${
                        isSelected ? theme.accentPrice : 'text-amber-400'
                      }`}
                    >
                      ₦{plan.price.toLocaleString()}
                    </span>

                    {/* Validity / Description */}
                    <span className="mt-1 text-[11px] text-slate-400 leading-snug line-clamp-2 min-h-[16px]">
                      {plan.validity}
                    </span>

                    {/* Type Pill Badge */}
                    <span
                      className={`mt-2 inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide uppercase ${TYPE_BADGE_STYLES[plan.type]}`}
                    >
                      {plan.type}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* SECTION 3: Recipient Phone Number (4-Digit PIN opens via universal popup modal on submit) */}
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="buy-data-phone"
                  className="text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
                >
                  <Phone className="w-3.5 h-3.5 text-sky-400" />
                  <span>Recipient Phone Number</span>
                </label>
                {phoneNumber.trim().length > 0 && (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      isPhoneValid ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {isPhoneValid ? normalizedPhone : '11 digits required'}
                  </span>
                )}
              </div>
              <input
                id="buy-data-phone"
                type="tel"
                inputMode="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="e.g. 08031234567"
                autoComplete="tel"
                className="w-full px-4 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20"
              />
            </div>
          </div>

          {/* SECTION 4: Amber Validation Reminder Box */}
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

          {/* Inline Order Result / Auto-Refund Feedback */}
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

          {/* SECTION 5: Full-Width "Buy Data" Button */}
          <button
            type="submit"
            disabled={!canSubmit}
            className={`w-full py-4 px-6 rounded-full font-extrabold text-sm sm:text-base tracking-wide transition flex items-center justify-center gap-2 ${
              canSubmit
                ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 shadow-[0_8px_28px_rgba(251,191,36,0.28)] active:scale-[0.99] cursor-pointer'
                : 'bg-amber-400/35 text-amber-100/70 cursor-not-allowed'
            }`}
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Processing Data Order...</span>
              </>
            ) : selectedPlan ? (
              <span>
                Buy Data · {selectedPlan.network} {selectedPlan.size} (₦
                {selectedPlan.price.toLocaleString()})
              </span>
            ) : (
              <span>Buy Data</span>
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
