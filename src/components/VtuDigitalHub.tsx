import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileText,
  Globe,
  GraduationCap,
  History,
  Loader2,
  MessageSquare,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Ticket,
  TrendingUp,
  Trophy,
  Tv,
  Upload,
  Wallet,
  Wifi,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  downloadRechargeVouchersA4Pdf,
  downloadVtuReceiptPdf,
  printRechargeVouchersA4,
  printVtuReceipt,
  vtuOrderToBrandedReceipt,
  type VtuOrderReceiptModel,
} from '../utils/vtuReceipts';
import BrandedReceiptCard, { BrandedReceiptModal } from './BrandedReceiptCard';
import { ExamBodyLogo, FALLBACK_EXAM_ITEMS } from './ExamPinsPage';
import { get3XHubErrorMessage, type HubErrorServiceType } from '../../lib/hubErrors';
import type { TransactionSuccessPayload } from './TransactionSuccessModal';
import type { AdminErrorDebugInfo } from './TransactionErrorModal';

export type VtuModuleId =
  | 'airtime'
  | 'data'
  | 'cable'
  | 'recharge_pin'
  | 'electricity'
  | 'education'
  | 'isp'
  | 'betting'
  | 'bulk_sms'
  | 'marketing'
  | 'orders';

interface DataPlanItem {
  id: string;
  network: 'MTN' | 'GLO' | 'AIRTEL' | '9MOBILE';
  planType: 'SME' | 'CORPORATE GIFTING' | 'GIFTING' | 'DIRECT';
  name: string;
  validity: string;
  providerCost: number;
  sellingPrice: number;
}

interface CablePlanItem {
  id: string;
  provider: 'DSTV' | 'GOTV' | 'STARTIMES' | 'SHOWMAX';
  name: string;
  providerCost: number;
  sellingPrice: number;
}

interface IspPlanItem {
  id: string;
  provider: 'SMILE' | 'SPECTRANET';
  name: string;
  validity: string;
  providerCost: number;
  sellingPrice: number;
}

interface EducationItem {
  id: string;
  exam: 'WAEC' | 'NECO' | 'NABTEB' | 'NBAIS';
  name: string;
  providerCost: number;
  sellingPrice: number;
}

interface MarketingServiceItem {
  id: string;
  platform: string;
  category: string;
  name: string;
  ratePer1000: number;
  sellingRatePer1000: number;
  minQty: number;
  maxQty: number;
  description?: string;
}

interface VtuCatalogResponse {
  configured: boolean;
  tier: 'agent' | 'user';
  dataPlansSource: 'live_api' | 'fallback';
  marketingSource: 'live_api' | 'fallback';
  networks: Array<'MTN' | 'GLO' | 'AIRTEL' | '9MOBILE'>;
  dataPlans: DataPlanItem[];
  cableProviders: Array<'DSTV' | 'GOTV' | 'STARTIMES' | 'SHOWMAX'>;
  cablePlans: CablePlanItem[];
  rechargeDenominations: number[];
  discos: Array<{ id: string; code: string; name: string }>;
  educationItems: EducationItem[];
  ispProviders: Array<'SMILE' | 'SPECTRANET'>;
  ispPlans: IspPlanItem[];
  bettingProviders: Array<{ id: string; name: string }>;
  smsUnitPrice: number;
  marketingServices: MarketingServiceItem[];
  serviceMargins: Record<
    string,
    { enabled: boolean; markupType: 'fixed' | 'percent'; appliedMarkup: number }
  >;
}

interface VerificationResult {
  customerName: string;
  customerAddress?: string;
  currentPackage?: string;
  dueDate?: string;
  arrears?: number | null;
}

interface VtuDigitalHubProps {
  initialModule?: VtuModuleId;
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
  onRequestPinAction?: (
    title: string,
    fee: number,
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

const MODULE_TABS: Array<{ id: VtuModuleId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'airtime', label: 'Airtime', icon: Smartphone },
  { id: 'data', label: 'Data Bundles', icon: Wifi },
  { id: 'cable', label: 'Cable TV', icon: Tv },
  { id: 'recharge_pin', label: 'Recharge PINs', icon: Ticket },
  { id: 'electricity', label: 'Electricity', icon: Zap },
  { id: 'education', label: 'Education PINs', icon: GraduationCap },
  { id: 'isp', label: 'ISP Top-Ups', icon: Globe },
  { id: 'betting', label: 'Betting (38)', icon: Trophy },
  { id: 'bulk_sms', label: 'Bulk SMS', icon: MessageSquare },
  { id: 'marketing', label: 'Marketing Hub', icon: TrendingUp },
  { id: 'orders', label: 'Orders & Status', icon: History },
];

const VtuDigitalHub: React.FC<VtuDigitalHubProps> = ({
  initialModule = 'data',
  authSessionToken,
  walletBalance,
  onWalletUpdated,
  onOpenFundWallet,
  onRequestPinAction,
  onTransactionSuccess,
  onTransactionError,
}) => {
  const [activeModule, setActiveModule] = useState<VtuModuleId>(initialModule);
  const [catalog, setCatalog] = useState<VtuCatalogResponse | null>(null);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [orders, setOrders] = useState<VtuOrderReceiptModel[]>([]);
  const [ordersLoading, setOrdersLoading] = useState<boolean>(false);
  const [reconcilingRef, setReconcilingRef] = useState<string | null>(null);
  const [orderFilter, setOrderFilter] = useState<string>('all');

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [verifyingCustomer, setVerifyingCustomer] = useState<boolean>(false);
  const [banner, setBanner] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [latestOrder, setLatestOrder] = useState<VtuOrderReceiptModel | null>(null);
  const [previewReceiptOrder, setPreviewReceiptOrder] = useState<VtuOrderReceiptModel | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Module 2: Airtime
  const [airtimeNetwork, setAirtimeNetwork] = useState<'MTN' | 'GLO' | 'AIRTEL' | '9MOBILE'>('MTN');
  const [airtimePhone, setAirtimePhone] = useState('');
  const [airtimeAmount, setAirtimeAmount] = useState('500');

  // Module 3: Data Bundles
  const [dataNetwork, setDataNetwork] = useState<'MTN' | 'GLO' | 'AIRTEL' | '9MOBILE'>('MTN');
  const [dataPlanType, setDataPlanType] = useState<'SME' | 'CORPORATE GIFTING' | 'GIFTING' | 'DIRECT'>('SME');
  const [dataPlanId, setDataPlanId] = useState('');
  const [dataPhone, setDataPhone] = useState('');

  // Module 4: Cable TV
  const [cableProvider, setCableProvider] = useState<'DSTV' | 'GOTV' | 'STARTIMES' | 'SHOWMAX'>('DSTV');
  const [cableSmartcard, setCableSmartcard] = useState('');
  const [cablePlanId, setCablePlanId] = useState('');
  const [cableSubType, setCableSubType] = useState<'renew' | 'change'>('renew');
  const [cableVerified, setCableVerified] = useState<VerificationResult | null>(null);

  // Module 5: Recharge PINs
  const [pinNetwork, setPinNetwork] = useState<'MTN' | 'GLO' | 'AIRTEL' | '9MOBILE'>('MTN');
  const [pinDenomination, setPinDenomination] = useState<number>(500);
  const [pinQuantity, setPinQuantity] = useState<number>(5);
  const [pinCardName, setPinCardName] = useState('3X HUB');

  // Module 6: Electricity
  const [elecDisco, setElecDisco] = useState('ikeja-electric');
  const [elecMeterType, setElecMeterType] = useState<'prepaid' | 'postpaid'>('prepaid');
  const [elecMeterNumber, setElecMeterNumber] = useState('');
  const [elecAmount, setElecAmount] = useState('2000');
  const [elecPhone, setElecPhone] = useState('');
  const [elecVerified, setElecVerified] = useState<VerificationResult | null>(null);

  // Module 7: Education
  const [eduExamId, setEduExamId] = useState('waec-result');
  const [eduQty, setEduQty] = useState<number>(1);

  // Module 8: ISP
  const [ispProvider, setIspProvider] = useState<'SMILE' | 'SPECTRANET'>('SMILE');
  const [ispAccountId, setIspAccountId] = useState('');
  const [ispPlanId, setIspPlanId] = useState('');
  const [ispVerified, setIspVerified] = useState<VerificationResult | null>(null);

  // Module 9: Betting (38 providers)
  const [betSearch, setBetSearch] = useState('');
  const [betProvider, setBetProvider] = useState('bet9ja');
  const [betCustomerId, setBetCustomerId] = useState('');
  const [betAmount, setBetAmount] = useState('1000');
  const [betVerified, setBetVerified] = useState<VerificationResult | null>(null);

  // Module 10: Bulk SMS
  const [smsSenderId, setSmsSenderId] = useState('3XHUB');
  const [smsRecipientsText, setSmsRecipientsText] = useState('');
  const [smsMessage, setSmsMessage] = useState('');
  const smsFileInputRef = useRef<HTMLInputElement | null>(null);

  // Module 11: Marketing Hub
  const [mktPlatform, setMktPlatform] = useState<string>('ALL');
  const [mktServiceId, setMktServiceId] = useState<string>('');
  const [mktLink, setMktLink] = useState<string>('');
  const [mktQuantity, setMktQuantity] = useState<string>('1000');

  useEffect(() => {
    setActiveModule(initialModule);
  }, [initialModule]);

  const buildAuthHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authSessionToken) headers.Authorization = `Bearer ${authSessionToken}`;
    return headers;
  }, [authSessionToken]);

  const loadCatalog = useCallback(
    async (refresh = false) => {
      setCatalogLoading(true);
      try {
        const res = await apiFetch(`/api/vtu/catalog${refresh ? '?refresh=1' : ''}`, {
          headers: authSessionToken ? { Authorization: `Bearer ${authSessionToken}` } : undefined,
        });
        const data = (await res.json()) as VtuCatalogResponse;
        if (res.ok && data) {
          setCatalog(data);
        }
      } catch {
        setBanner({ tone: 'error', text: 'Could not load VTU service catalog. Please retry.' });
      } finally {
        setCatalogLoading(false);
      }
    },
    [authSessionToken]
  );

  const loadOrders = useCallback(async () => {
    if (!authSessionToken) return;
    setOrdersLoading(true);
    try {
      const res = await apiFetch('/api/vtu/orders?limit=80', {
        headers: { Authorization: `Bearer ${authSessionToken}` },
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.orders)) {
        setOrders(data.orders);
      }
    } catch {
      /* ignore transient fetch */
    } finally {
      setOrdersLoading(false);
    }
  }, [authSessionToken]);

  useEffect(() => {
    void loadCatalog(false);
    void loadOrders();
  }, [loadCatalog, loadOrders]);

  // Filtered Data plans
  const availableDataTypes = useMemo(() => {
    if (!catalog) return ['SME', 'CORPORATE GIFTING', 'GIFTING', 'DIRECT'] as const;
    const types = Array.from(
      new Set(catalog.dataPlans.filter((p) => p.network === dataNetwork).map((p) => p.planType))
    );
    return types.length > 0 ? types : (['SME', 'CORPORATE GIFTING', 'GIFTING', 'DIRECT'] as const);
  }, [catalog, dataNetwork]);

  const filteredDataPlans = useMemo(() => {
    if (!catalog) return [];
    return catalog.dataPlans.filter(
      (p) => p.network === dataNetwork && p.planType === dataPlanType
    );
  }, [catalog, dataNetwork, dataPlanType]);

  useEffect(() => {
    if (availableDataTypes.length > 0 && !availableDataTypes.includes(dataPlanType as never)) {
      setDataPlanType(availableDataTypes[0]);
    }
  }, [availableDataTypes, dataPlanType]);

  useEffect(() => {
    if (filteredDataPlans.length > 0 && !filteredDataPlans.some((p) => p.id === dataPlanId)) {
      setDataPlanId(filteredDataPlans[0].id);
    }
  }, [filteredDataPlans, dataPlanId]);

  // Filtered Cable plans
  const filteredCablePlans = useMemo(
    () => (catalog ? catalog.cablePlans.filter((p) => p.provider === cableProvider) : []),
    [catalog, cableProvider]
  );
  useEffect(() => {
    if (filteredCablePlans.length > 0 && !filteredCablePlans.some((p) => p.id === cablePlanId)) {
      setCablePlanId(filteredCablePlans[0].id);
    }
  }, [filteredCablePlans, cablePlanId]);

  // Filtered ISP plans
  const filteredIspPlans = useMemo(
    () => (catalog ? catalog.ispPlans.filter((p) => p.provider === ispProvider) : []),
    [catalog, ispProvider]
  );
  useEffect(() => {
    if (filteredIspPlans.length > 0 && !filteredIspPlans.some((p) => p.id === ispPlanId)) {
      setIspPlanId(filteredIspPlans[0].id);
    }
  }, [filteredIspPlans, ispPlanId]);

  // Filtered Betting providers (38)
  const filteredBettingProviders = useMemo(() => {
    const list = catalog?.bettingProviders || [];
    const q = betSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((b) => b.name.toLowerCase().includes(q) || b.id.includes(q));
  }, [catalog, betSearch]);

  // Bulk SMS parsed recipients & page/unit calculator
  const smsStats = useMemo(() => {
    const raw = smsRecipientsText.split(/[\n,;]+/);
    const valid = Array.from(
      new Set(
        raw
          .map((r) => r.replace(/[^\d+]/g, '').trim())
          .filter((r) => /^(0|\+?234)[789][01]\d{8}$/.test(r))
      )
    );
    const chars = smsMessage.length;
    const pages = chars === 0 ? 0 : chars <= 160 ? 1 : Math.ceil(chars / 153);
    const totalUnits = valid.length * pages;
    const unitPrice = catalog?.smsUnitPrice ?? 5.5;
    const estimatedTotal = Math.round(totalUnits * unitPrice);
    return { validRecipients: valid, chars, pages, totalUnits, unitPrice, estimatedTotal };
  }, [smsRecipientsText, smsMessage, catalog]);

  // Filtered Marketing services
  const mktPlatforms = useMemo(() => {
    const set = new Set((catalog?.marketingServices || []).map((s) => s.platform));
    return ['ALL', ...Array.from(set)];
  }, [catalog]);

  const filteredMarketingServices = useMemo(() => {
    const all = catalog?.marketingServices || [];
    if (mktPlatform === 'ALL') return all;
    return all.filter((s) => s.platform === mktPlatform);
  }, [catalog, mktPlatform]);

  useEffect(() => {
    if (
      filteredMarketingServices.length > 0 &&
      !filteredMarketingServices.some((s) => s.id === mktServiceId)
    ) {
      setMktServiceId(filteredMarketingServices[0].id);
      setMktQuantity(String(Math.max(100, filteredMarketingServices[0].minQty)));
    }
  }, [filteredMarketingServices, mktServiceId]);

  const selectedMarketingService = useMemo(
    () => filteredMarketingServices.find((s) => s.id === mktServiceId) || null,
    [filteredMarketingServices, mktServiceId]
  );

  const marketingEstimatedTotal = useMemo(() => {
    if (!selectedMarketingService) return 0;
    const qty = Math.max(0, Number(mktQuantity) || 0);
    return Math.max(1, Math.round((selectedMarketingService.sellingRatePer1000 * qty) / 1000));
  }, [selectedMarketingService, mktQuantity]);

  const handleCopy = (text: string) => {
    void copyTextToClipboard(text);
    setCopiedText(text);
    window.setTimeout(() => setCopiedText(null), 1800);
  };

  // Pre-payment verification helper (Cable Smartcard, Electricity Meter, ISP Account, Betting ID)
  const runCustomerVerification = async (
    type: 'cable' | 'electricity' | 'isp' | 'betting',
    provider: string,
    customerId: string,
    meterType?: 'prepaid' | 'postpaid'
  ) => {
    if (!customerId.trim()) {
      setBanner({ tone: 'warning', text: 'Enter the number/ID to verify first.' });
      return;
    }
    setVerifyingCustomer(true);
    setBanner(null);
    try {
      const res = await apiFetch('/api/vtu/verify', {
        method: 'POST',
        headers: buildAuthHeaders(),
        body: JSON.stringify({ type, provider, customerId: customerId.trim(), meterType }),
      });
      const data = await res.json();
      if (!res.ok || !data.verified) {
        const branded = get3XHubErrorMessage(
          data.error || `HTTP ${res.status}`,
          'vtu'
        );
        setBanner({ tone: 'error', text: branded.message });
        onTransactionError?.(data.error || `HTTP ${res.status}`, 'vtu', 0, () => {
          void runCustomerVerification(type, provider, customerId, meterType);
        });
        if (type === 'cable') setCableVerified(null);
        if (type === 'electricity') setElecVerified(null);
        if (type === 'isp') setIspVerified(null);
        if (type === 'betting') setBetVerified(null);
        return;
      }

      const result: VerificationResult = {
        customerName: data.customerName,
        customerAddress: data.customerAddress,
        currentPackage: data.currentPackage,
        dueDate: data.dueDate,
        arrears: data.arrears,
      };
      if (type === 'cable') setCableVerified(result);
      if (type === 'electricity') setElecVerified(result);
      if (type === 'isp') setIspVerified(result);
      if (type === 'betting') setBetVerified(result);
      setBanner({
        tone: 'success',
        text: `Verified: ${result.customerName}${result.customerAddress ? ` — ${result.customerAddress}` : ''}`,
      });
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'vtu');
      setBanner({ tone: 'error', text: branded.message });
      onTransactionError?.(err, 'vtu', 0, () => {
        void runCustomerVerification(type, provider, customerId, meterType);
      });
    } finally {
      setVerifyingCustomer(false);
    }
  };

  // Execute any VTU order — ALWAYS prompts the universal 4-digit Transaction PIN modal upfront
  const submitVtuOrder = async (
    title: string,
    estimatedPrice: number,
    payload: Record<string, unknown>,
    pinOverride?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!pinOverride && onRequestPinAction) {
      setBanner(null);
      onRequestPinAction(title, estimatedPrice, (enteredPin) =>
        submitVtuOrder(title, estimatedPrice, payload, enteredPin)
      );
      return { ok: true };
    }

    setSubmitting(true);
    setBanner(null);
    try {
      const res = await apiFetch('/api/vtu/order', {
        method: 'POST',
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          ...payload,
          ...(pinOverride ? { pin: pinOverride, transactionPin: pinOverride } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));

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
        return { ok: false, error: String(data.error || 'Incorrect 4-digit Transaction PIN.') };
      }

      if (!res.ok || !data.ok) {
        const svcKind: HubErrorServiceType =
          String(payload.serviceType || '') === 'data' ? 'data' : 'vtu';
        const refundedAmt = data.refunded
          ? typeof data.refundedAmount === 'number'
            ? data.refundedAmount
            : estimatedPrice
          : 0;
        const branded = get3XHubErrorMessage(
          data.error || `HTTP ${res.status}`,
          svcKind,
          refundedAmt
        );
        if (data.order) {
          setLatestOrder(data.order);
          setOrders((prev) => [data.order, ...prev.filter((o) => o.reference !== data.order.reference)]);
        }
        setBanner({
          tone: 'error',
          text: branded.message,
        });
        onTransactionError?.(
          data.error || `HTTP ${res.status}`,
          svcKind,
          refundedAmt,
          undefined,
          data.adminDebug || null
        );
        return { ok: true };
      }

      const order = data.order as VtuOrderReceiptModel;
      setLatestOrder(order);
      setOrders((prev) => [order, ...prev.filter((o) => o.reference !== order.reference)]);
      setBanner({
        tone: order.status === 'pending' ? 'info' : 'success',
        text: data.message || `${title} submitted successfully.`,
      });

      const summaryMessage =
        order.serviceType === 'data'
          ? `You have gifted ${order.planLabel || title} to ${order.target}.`
          : order.serviceType === 'airtime'
            ? `You have sent ₦${order.amountCharged.toLocaleString()} ${order.providerName} Airtime to ${order.target}.`
            : `Your ${order.serviceLabel || title} request was completed successfully.`;

      const modalDetails: Array<{ label: string; value: string }> = [
        ...(order.providerName ? [{ label: 'Provider', value: order.providerName }] : []),
        ...(order.target
          ? [
              {
                label:
                  order.serviceType === 'electricity'
                    ? 'Meter Number'
                    : order.serviceType === 'cable'
                      ? 'Smartcard / IUC'
                      : order.serviceType === 'bulk_sms'
                        ? 'Recipients'
                        : 'Recipient / Target',
                value: order.target,
              },
            ]
          : []),
        ...(order.planLabel ? [{ label: 'Plan / Package', value: order.planLabel }] : []),
        ...(order.meta?.customerName ? [{ label: 'Customer', value: order.meta.customerName }] : []),
        ...(order.meta?.meterToken ? [{ label: 'Meter Token', value: order.meta.meterToken }] : []),
        ...(order.meta?.units ? [{ label: 'Units Delivered', value: order.meta.units }] : []),
        ...(order.meta?.smsJobId ? [{ label: 'SMS Job ID', value: order.meta.smsJobId }] : []),
        ...(order.meta?.socialOrderId ? [{ label: 'Order ID', value: order.meta.socialOrderId }] : []),
      ];

      if (Array.isArray(order.meta?.vouchers) && order.meta.vouchers.length > 0) {
        order.meta.vouchers.slice(0, 4).forEach((v, idx) => {
          modalDetails.push({
            label: `Voucher #${idx + 1}`,
            value: `PIN: ${v.pin}${v.serial ? ` · S/N: ${v.serial}` : ''}`,
          });
        });
      }

      if (Array.isArray(order.meta?.educationPins) && order.meta.educationPins.length > 0) {
        order.meta.educationPins.slice(0, 4).forEach((p, idx) => {
          modalDetails.push({
            label: `${p.exam || 'Exam'} PIN #${idx + 1}`,
            value: `PIN: ${p.pin}${p.serial ? ` · S/N: ${p.serial}` : ''}`,
          });
        });
      }

      onTransactionSuccess?.({
        title: order.status === 'pending' ? 'Order Processing!' : 'Transaction Successful!',
        message: summaryMessage,
        reference: order.reference,
        amount: order.amountCharged,
        serviceId: order.serviceType,
        serviceName: order.serviceLabel || title,
        statusLabel: order.status === 'pending' ? 'Processing' : 'Completed',
        dateLabel: order.createdAt,
        details: modalDetails,
        primaryButtonLabel: 'View Receipt',
        secondaryButtonLabel: 'Buy Again',
        onPrimaryAction: () => {
          setPreviewReceiptOrder(order);
        },
        onSecondaryAction: () => {
          setBanner(null);
        },
      });

      return { ok: true };
    } catch (err) {
      const svcKind: HubErrorServiceType =
        String(payload.serviceType || '') === 'data' ? 'data' : 'vtu';
      const branded = get3XHubErrorMessage(err, svcKind);
      setBanner({ tone: 'error', text: branded.message });
      onTransactionError?.(err, svcKind, 0);
      return { ok: true };
    } finally {
      setSubmitting(false);
    }
  };

  const handleReconcileOrder = async (reference: string) => {
    setReconcilingRef(reference);
    setBanner(null);
    try {
      const res = await apiFetch(`/api/vtu/orders/${encodeURIComponent(reference)}/reconcile`, {
        method: 'POST',
        headers: buildAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (typeof data.walletBalance === 'number') {
        onWalletUpdated(data.walletBalance, data.transaction ? [data.transaction] : undefined);
      }
      if (!res.ok) {
        const branded = get3XHubErrorMessage(data.error || `HTTP ${res.status}`, 'vtu');
        setBanner({ tone: 'error', text: branded.message });
        onTransactionError?.(
          data.error || `HTTP ${res.status}`,
          'vtu',
          0,
          () => {
            void handleReconcileOrder(reference);
          },
          data.adminDebug || null
        );
        return;
      }
      const updated = data.order as VtuOrderReceiptModel;
      setOrders((prev) => prev.map((o) => (o.reference === updated.reference ? updated : o)));
      if (latestOrder?.reference === updated.reference) setLatestOrder(updated);
      setBanner({
        tone: updated.status === 'success' ? 'success' : updated.status === 'failed' ? 'warning' : 'info',
        text: data.refunded
          ? `Order #${updated.reference} confirmed FAILED — ₦${updated.amountCharged.toLocaleString()} returned to wallet.`
          : `Order #${updated.reference} status updated: ${updated.status.toUpperCase()} (${updated.message}).`,
      });
    } catch (err) {
      const branded = get3XHubErrorMessage(err, 'vtu');
      setBanner({ tone: 'error', text: branded.message });
      onTransactionError?.(err, 'vtu', 0, () => {
        void handleReconcileOrder(reference);
      });
    } finally {
      setReconcilingRef(null);
    }
  };

  const handleSmsCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setSmsRecipientsText((prev) => (prev.trim() ? `${prev}\n${text}` : text));
      setBanner({ tone: 'info', text: `Loaded recipients from ${file.name}.` });
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredOrders = useMemo(() => {
    if (orderFilter === 'all') return orders;
    if (orderFilter === 'pending') return orders.filter((o) => o.status === 'pending');
    return orders.filter((o) => o.serviceType === orderFilter);
  }, [orders, orderFilter]);

  const computeQuickPrice = (serviceType: string, baseCost: number): number => {
    const m = catalog?.serviceMargins?.[serviceType];
    if (!m) return Math.max(1, Math.round(baseCost));
    if (m.markupType === 'percent') {
      return Math.max(1, Math.round(baseCost + (baseCost * m.appliedMarkup) / 100));
    }
    return Math.max(1, Math.round(baseCost + m.appliedMarkup));
  };

  return (
    <div className="space-y-4">
      {/* Top Status & Balance Bar */}
      <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-300 text-xs font-extrabold">
            <Wifi className="w-3.5 h-3.5" />
            <span>VTU &amp; Digital Services Hub · 12 Modules</span>
          </span>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
              catalog?.configured
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
            }`}
          >
            <span>
              {catalog?.configured
                ? '3X Hub VTU Gateway Connected'
                : '3X Hub VTU Gateway Standby'}
            </span>
          </span>
          {catalog?.tier && (
            <span className="px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-400/30 text-indigo-200 text-[11px] font-bold uppercase">
              {catalog.tier === 'agent' ? 'Agent Tier Pricing' : 'Standard User Pricing'}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void loadCatalog(true);
              void loadOrders();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${catalogLoading ? 'animate-spin' : ''}`} />
            <span>Sync Catalog</span>
          </button>
          <button
            type="button"
            onClick={onOpenFundWallet}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs cursor-pointer tabular-nums"
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>₦{walletBalance.toLocaleString()} · Top Up</span>
          </button>
        </div>
      </div>

      {/* 11-Module Interactive Switcher Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-1.5 p-1.5 rounded-2xl bg-[#070D1B] border border-white/10">
        {MODULE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeModule === tab.id;
          const pendingCount =
            tab.id === 'orders' ? orders.filter((o) => o.status === 'pending').length : 0;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveModule(tab.id);
                setBanner(null);
              }}
              className={`px-2.5 py-2.5 rounded-xl text-xs font-extrabold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                active
                  ? 'bg-sky-400 text-slate-950 shadow-sm'
                  : 'bg-[#0D1629]/80 text-slate-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
              {pendingCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                  {pendingCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`rounded-xl px-4 py-3 border text-xs font-semibold flex items-start gap-2.5 ${
            banner.tone === 'success'
              ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-200'
              : banner.tone === 'warning'
                ? 'bg-amber-500/12 border-amber-400/35 text-amber-200'
                : banner.tone === 'error'
                  ? 'bg-rose-500/12 border-rose-400/35 text-rose-200'
                  : 'bg-sky-500/12 border-sky-400/35 text-sky-200'
          }`}
        >
          {banner.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="leading-relaxed">{banner.text}</span>
        </div>
      )}

      {/* MODULE 11: ORDERS & STATUS RECONCILIATION */}
      {activeModule === 'orders' ? (
        <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-white">VTU Transaction History &amp; Reconciliation</h3>
              <p className="text-[11px] text-slate-400">
                Re-view Electricity tokens, Education PINs, Recharge Vouchers, download 3X Hub Receipts, or reconcile pending transactions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={orderFilter}
                onChange={(e) => setOrderFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl bg-[#0D1629] border border-white/15 text-xs font-bold text-slate-200 outline-none"
              >
                <option value="all">All Services ({orders.length})</option>
                <option value="pending">Pending Only</option>
                <option value="airtime">Airtime</option>
                <option value="data">Data Bundles</option>
                <option value="cable">Cable TV</option>
                <option value="recharge_pin">Recharge PINs</option>
                <option value="electricity">Electricity</option>
                <option value="education">Education PINs</option>
                <option value="isp">ISP Top-Ups</option>
                <option value="betting">Betting</option>
                <option value="bulk_sms">Bulk SMS</option>
                <option value="marketing">Marketing Hub</option>
              </select>
              <button
                type="button"
                onClick={() => void loadOrders()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-slate-200 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${ordersLoading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {filteredOrders.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No VTU orders found for this filter yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredOrders.map((ord) => (
                <div
                  key={ord.id}
                  className="rounded-xl bg-[#0D1629] border border-white/10 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-extrabold text-white">{ord.serviceLabel}</span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                          ord.status === 'success'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                            : ord.status === 'failed'
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                              : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                        }`}
                      >
                        {ord.status}
                        {ord.refunded ? ' · REFUNDED' : ''}
                      </span>
                      <span className="font-mono text-[11px] text-sky-300">#{ord.reference}</span>
                    </div>
                    <p className="text-xs text-slate-300">
                      <strong>{ord.planLabel}</strong> · Target: <span className="font-mono text-white">{ord.target}</span>
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {ord.createdAt} · ₦{ord.amountCharged.toLocaleString()} · {ord.message}
                    </p>

                    {ord.meta?.meterToken && (
                      <div className="inline-flex items-center gap-2 mt-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-xs font-mono font-extrabold text-emerald-200">
                        <span>Token: {ord.meta.meterToken}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(ord.meta!.meterToken!)}
                          className="text-emerald-300 hover:text-white cursor-pointer"
                        >
                          {copiedText === ord.meta.meterToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    )}

                    {ord.meta?.educationPins && ord.meta.educationPins.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {ord.meta.educationPins.map((ep, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-1 rounded-lg bg-indigo-500/15 border border-indigo-400/30 text-[11px] font-mono text-indigo-200"
                          >
                            {ep.exam} PIN: <strong>{ep.pin}</strong> ({ep.serial})
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={reconcilingRef === ord.reference}
                      onClick={() => void handleReconcileOrder(ord.reference)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-200 font-bold text-[11px] cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${reconcilingRef === ord.reference ? 'animate-spin' : ''}`} />
                      <span>Check Status / Reconcile</span>
                    </button>

                    {ord.meta?.vouchers && ord.meta.vouchers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => downloadRechargeVouchersA4Pdf(ord)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-indigo-200 font-bold text-[11px] cursor-pointer"
                      >
                        <Ticket className="w-3.5 h-3.5" />
                        <span>A4 Vouchers PDF</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setPreviewReceiptOrder(ord)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-bold text-[11px] cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>View Receipt</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => downloadVtuReceiptPdf(ord)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-[11px] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Receipt PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => printVtuReceipt(ord)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 font-bold text-[11px] cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Print</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* SPLIT WORKSPACE: Left = Active Module Form | Right = Live Receipt, Tokens & Printable A4 Vouchers */
        <div className="grid lg:grid-cols-12 gap-5 items-start">
          {/* LEFT FORM PANEL (7/12) */}
          <div className="lg:col-span-7 rounded-2xl bg-[#070D1B] border border-white/10 p-4 sm:p-5 space-y-4">
            {/* 1. AIRTIME TOP-UP */}
            {activeModule === 'airtime' && (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-extrabold text-white">Airtime Top-Up</h3>
                    <p className="text-xs text-slate-400">Direct instant VTU airtime across MTN, Glo, Airtel &amp; 9Mobile.</p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">Select Network</label>
                  <div className="grid grid-cols-4 gap-2">
                    {(['MTN', 'GLO', 'AIRTEL', '9MOBILE'] as const).map((net) => (
                      <button
                        key={net}
                        type="button"
                        onClick={() => setAirtimeNetwork(net)}
                        className={`py-2.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                          airtimeNetwork === net
                            ? 'bg-sky-400 text-slate-950 border-sky-300'
                            : 'bg-[#0D1629] text-slate-300 border-white/10 hover:border-sky-400/40'
                        }`}
                      >
                        {net}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Phone Number (11 Digits)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={11}
                      value={airtimePhone}
                      onChange={(e) => setAirtimePhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                      placeholder="08031234567"
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Amount (₦50 – ₦50,000)</label>
                    <input
                      type="number"
                      min={50}
                      max={50000}
                      value={airtimeAmount}
                      onChange={(e) => setAirtimeAmount(e.target.value)}
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold tabular-nums text-white outline-none focus:border-sky-400"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[100, 200, 500, 1000, 2000, 5000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setAirtimeAmount(String(amt))}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-sky-400/20 border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
                    >
                      ₦{amt.toLocaleString()}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const amt = Math.round(Number(airtimeAmount) || 0);
                    const total = computeQuickPrice('airtime', amt);
                    void submitVtuOrder(`${airtimeNetwork} Airtime`, total, {
                      serviceType: 'airtime',
                      network: airtimeNetwork,
                      phoneNumber: airtimePhone,
                      amount: amt,
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>
                    Buy {airtimeNetwork} Airtime (Pay ₦
                    {computeQuickPrice('airtime', Math.max(0, Number(airtimeAmount) || 0)).toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 2. DATA BUNDLES */}
            {activeModule === 'data' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-extrabold text-white">Data Bundles</h3>
                    <p className="text-xs text-slate-400">
                      Cached live plans across SME, Corporate Gifting, Gifting &amp; Direct.
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] font-bold text-sky-300">
                    {catalog?.dataPlansSource === 'live_api' ? 'Live Provider Plans' : 'Standard Catalog'}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">1. Network</label>
                  <div className="grid grid-cols-4 gap-2">
                    {(['MTN', 'GLO', 'AIRTEL', '9MOBILE'] as const).map((net) => (
                      <button
                        key={net}
                        type="button"
                        onClick={() => setDataNetwork(net)}
                        className={`py-2.5 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                          dataNetwork === net
                            ? 'bg-sky-400 text-slate-950 border-sky-300'
                            : 'bg-[#0D1629] text-slate-300 border-white/10 hover:border-sky-400/40'
                        }`}
                      >
                        {net}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">2. Plan Type</label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {availableDataTypes.map((pt) => (
                      <button
                        key={pt}
                        type="button"
                        onClick={() => setDataPlanType(pt)}
                        className={`py-2 px-2 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                          dataPlanType === pt
                            ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                            : 'bg-[#0D1629] text-slate-300 border-white/10'
                        }`}
                      >
                        {pt}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">3. Data Plan</label>
                  <select
                    value={dataPlanId}
                    onChange={(e) => setDataPlanId(e.target.value)}
                    className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-semibold text-white outline-none focus:border-sky-400"
                  >
                    {filteredDataPlans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.name} ({plan.validity}) — ₦{plan.sellingPrice.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">4. Recipient Phone Number</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={11}
                    value={dataPhone}
                    onChange={(e) => setDataPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                    placeholder="08031234567"
                    className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                  />
                </div>

                <button
                  type="button"
                  disabled={submitting || !dataPlanId}
                  onClick={() => {
                    const chosen = filteredDataPlans.find((p) => p.id === dataPlanId);
                    if (!chosen) return;
                    void submitVtuOrder(chosen.name, chosen.sellingPrice, {
                      serviceType: 'data',
                      network: dataNetwork,
                      planId: chosen.id,
                      phoneNumber: dataPhone,
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wifi className="w-4 h-4" />}
                  <span>
                    Purchase Data Bundle (₦
                    {(filteredDataPlans.find((p) => p.id === dataPlanId)?.sellingPrice ?? 0).toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 3. CABLE TV SUBSCRIPTIONS */}
            {activeModule === 'cable' && (
              <>
                <div>
                  <h3 className="text-base font-extrabold text-white">Cable TV Subscriptions</h3>
                  <p className="text-xs text-slate-400">
                    Verify Smartcard / IUC number before payment across DStv, GOtv, Startimes &amp; Showmax.
                  </p>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {(['DSTV', 'GOTV', 'STARTIMES', 'SHOWMAX'] as const).map((prov) => (
                    <button
                      key={prov}
                      type="button"
                      onClick={() => {
                        setCableProvider(prov);
                        setCableVerified(null);
                      }}
                      className={`py-2.5 rounded-xl text-xs font-extrabold border cursor-pointer ${
                        cableProvider === prov
                          ? 'bg-sky-400 text-slate-950 border-sky-300'
                          : 'bg-[#0D1629] text-slate-300 border-white/10'
                      }`}
                    >
                      {prov}
                    </button>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={cableSmartcard}
                    onChange={(e) => {
                      setCableSmartcard(e.target.value.replace(/\s+/g, ''));
                      setCableVerified(null);
                    }}
                    placeholder="Enter Smartcard / IUC Number"
                    className="flex-1 px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    disabled={verifyingCustomer}
                    onClick={() => void runCustomerVerification('cable', cableProvider, cableSmartcard)}
                    className="px-4 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {verifyingCustomer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    <span>Verify IUC</span>
                  </button>
                </div>

                {cableVerified && (
                  <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-xs text-emerald-200 space-y-0.5">
                    <p className="font-extrabold text-white">Customer: {cableVerified.customerName}</p>
                    {cableVerified.currentPackage && <p>Current Bouquet: {cableVerified.currentPackage}</p>}
                    {cableVerified.dueDate && <p>Due Date: {cableVerified.dueDate}</p>}
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Action Type</label>
                    <select
                      value={cableSubType}
                      onChange={(e) => setCableSubType(e.target.value as 'renew' | 'change')}
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-semibold text-white outline-none"
                    >
                      <option value="renew">Renew Current Bouquet</option>
                      <option value="change">Change Bouquet / Upgrade</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Bouquet / Plan</label>
                    <select
                      value={cablePlanId}
                      onChange={(e) => setCablePlanId(e.target.value)}
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-semibold text-white outline-none"
                    >
                      {filteredCablePlans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — ₦{p.sellingPrice.toLocaleString()}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={submitting || !cablePlanId}
                  onClick={() => {
                    const chosen = filteredCablePlans.find((p) => p.id === cablePlanId);
                    if (!chosen) return;
                    void submitVtuOrder(`${cableProvider} ${chosen.name}`, chosen.sellingPrice, {
                      serviceType: 'cable',
                      provider: cableProvider,
                      smartcardNumber: cableSmartcard,
                      planId: chosen.id,
                      subscriptionType: cableSubType,
                      customerName: cableVerified?.customerName,
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Tv className="w-4 h-4" />}
                  <span>
                    Pay Cable Subscription (₦
                    {(filteredCablePlans.find((p) => p.id === cablePlanId)?.sellingPrice ?? 0).toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 4. RECHARGE PIN (PRINTABLE AIRTIME VOUCHERS) */}
            {activeModule === 'recharge_pin' && (
              <>
                <div>
                  <h3 className="text-base font-extrabold text-white">Recharge PINs (Printable A4 Vouchers)</h3>
                  <p className="text-xs text-slate-400">
                    Generate bulk MTN, Glo, Airtel &amp; 9Mobile voucher PINs with instant printable A4 card sheets.
                  </p>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {(['MTN', 'GLO', 'AIRTEL', '9MOBILE'] as const).map((net) => (
                    <button
                      key={net}
                      type="button"
                      onClick={() => setPinNetwork(net)}
                      className={`py-2.5 rounded-xl text-xs font-extrabold border cursor-pointer ${
                        pinNetwork === net
                          ? 'bg-sky-400 text-slate-950 border-sky-300'
                          : 'bg-[#0D1629] text-slate-300 border-white/10'
                      }`}
                    >
                      {net}
                    </button>
                  ))}
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Denomination</label>
                    <select
                      value={pinDenomination}
                      onChange={(e) => setPinDenomination(Number(e.target.value))}
                      className="w-full px-3 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none"
                    >
                      {(catalog?.rechargeDenominations || [100, 200, 500, 1000, 1500, 2000]).map((d) => (
                        <option key={d} value={d}>
                          ₦{d.toLocaleString()}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Quantity (1 – 50)</label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={pinQuantity}
                      onChange={(e) => setPinQuantity(Math.min(50, Math.max(1, Number(e.target.value) || 1)))}
                      className="w-full px-3 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Brand Name on Card</label>
                    <input
                      type="text"
                      maxLength={30}
                      value={pinCardName}
                      onChange={(e) => setPinCardName(e.target.value)}
                      className="w-full px-3 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-semibold text-white outline-none"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const total = computeQuickPrice('recharge_pin', pinDenomination * pinQuantity);
                    void submitVtuOrder(`${pinNetwork} Recharge PINs × ${pinQuantity}`, total, {
                      serviceType: 'recharge_pin',
                      network: pinNetwork,
                      denomination: pinDenomination,
                      quantity: pinQuantity,
                      cardName: pinCardName,
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Ticket className="w-4 h-4" />}
                  <span>
                    Generate {pinQuantity}× ₦{pinDenomination} {pinNetwork} PINs (₦
                    {computeQuickPrice('recharge_pin', pinDenomination * pinQuantity).toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 5. ELECTRICITY BILL PAYMENT */}
            {activeModule === 'electricity' && (
              <>
                <div>
                  <h3 className="text-base font-extrabold text-white">Electricity Bill Payment</h3>
                  <p className="text-xs text-slate-400">
                    Prepaid (instant meter token) &amp; Postpaid payments across all 11 Nigerian DisCos.
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Distribution Company (DisCo)</label>
                    <select
                      value={elecDisco}
                      onChange={(e) => {
                        setElecDisco(e.target.value);
                        setElecVerified(null);
                      }}
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-semibold text-white outline-none"
                    >
                      {(catalog?.discos || []).map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Meter Type</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['prepaid', 'postpaid'] as const).map((mt) => (
                        <button
                          key={mt}
                          type="button"
                          onClick={() => {
                            setElecMeterType(mt);
                            setElecVerified(null);
                          }}
                          className={`py-3 rounded-xl text-xs font-extrabold uppercase border cursor-pointer ${
                            elecMeterType === mt
                              ? 'bg-emerald-400 text-slate-950 border-emerald-300'
                              : 'bg-[#0D1629] text-slate-300 border-white/10'
                          }`}
                        >
                          {mt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={elecMeterNumber}
                    onChange={(e) => {
                      setElecMeterNumber(e.target.value.replace(/\s+/g, ''));
                      setElecVerified(null);
                    }}
                    placeholder="Enter Meter Number"
                    className="flex-1 px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    disabled={verifyingCustomer}
                    onClick={() =>
                      void runCustomerVerification('electricity', elecDisco, elecMeterNumber, elecMeterType)
                    }
                    className="px-4 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {verifyingCustomer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    <span>Verify Meter</span>
                  </button>
                </div>

                {elecVerified && (
                  <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-xs text-emerald-200 space-y-0.5">
                    <p className="font-extrabold text-white">Customer: {elecVerified.customerName}</p>
                    {elecVerified.customerAddress && <p>Address: {elecVerified.customerAddress}</p>}
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Amount (₦500 – ₦200,000)</label>
                    <input
                      type="number"
                      min={500}
                      max={200000}
                      value={elecAmount}
                      onChange={(e) => setElecAmount(e.target.value)}
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Customer Phone (Optional)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={11}
                      value={elecPhone}
                      onChange={(e) => setElecPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                      placeholder="08031234567"
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white outline-none"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const amt = Math.round(Number(elecAmount) || 0);
                    const total = computeQuickPrice('electricity', amt);
                    void submitVtuOrder(`Electricity (${elecMeterType.toUpperCase()})`, total, {
                      serviceType: 'electricity',
                      disco: elecDisco,
                      meterType: elecMeterType,
                      meterNumber: elecMeterNumber,
                      amount: amt,
                      phoneNumber: elecPhone,
                      customerName: elecVerified?.customerName,
                      customerAddress: elecVerified?.customerAddress,
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                  <span>
                    Pay Electricity Bill (Total ₦
                    {computeQuickPrice('electricity', Math.max(0, Number(elecAmount) || 0)).toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 6. EDUCATION RESULT CHECKER PINS */}
            {activeModule === 'education' && (() => {
              const allowedIds = new Set(['waec-result', 'neco-result', 'nabteb-result', 'nbais-result']);
              const catalogFiltered = (catalog?.educationItems || []).filter((e) => allowedIds.has(e.id));
              const items = catalogFiltered.length > 0 ? catalogFiltered : FALLBACK_EXAM_ITEMS;
              const selectedEdu = items.find((e) => e.id === eduExamId) || items[0];
              const eduTotal = (selectedEdu?.sellingPrice ?? 0) * eduQty;
              return (
                <>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <GraduationCap className="w-5 h-5 text-orange-400 shrink-0" />
                      <h3 className="text-base font-extrabold text-white">Exam PINs</h3>
                    </div>
                    <p className="text-xs text-slate-400 tabular-nums">
                      Wallet balance:{' '}
                      <span className="font-bold text-slate-200">
                        ₦{walletBalance.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {items.map((item) => {
                      const isSelected = eduExamId === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setEduExamId(item.id)}
                          className={`flex flex-col items-start justify-between gap-2.5 text-left p-3.5 rounded-2xl border-2 transition cursor-pointer ${
                            isSelected
                              ? 'border-orange-400 bg-orange-500/10 shadow-[0_0_20px_rgba(249,115,22,0.12)]'
                              : 'border-white/10 bg-[#0D1629] hover:border-white/25 hover:bg-[#111D35]'
                          }`}
                        >
                          <div className="w-full flex items-start justify-between gap-2">
                            <ExamBodyLogo exam={item.exam} />
                            <span
                              className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                                isSelected ? 'border-orange-400' : 'border-slate-600'
                              }`}
                              aria-hidden="true"
                            >
                              {isSelected && <span className="w-2.5 h-2.5 rounded-full bg-orange-400" />}
                            </span>
                          </div>
                          <div className="space-y-0.5 w-full">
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

                  <div className="max-w-xs space-y-1.5">
                    <label className="block text-xs font-bold text-slate-300">Number of cards</label>
                    <select
                      value={eduQty}
                      onChange={(e) => setEduQty(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none focus:border-orange-400 cursor-pointer"
                    >
                      {Array.from({ length: 20 }, (_, i) => i + 1).map((num) => (
                        <option key={num} value={num}>
                          {num}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={submitting || !selectedEdu}
                    onClick={() => {
                      if (!selectedEdu) return;
                      void submitVtuOrder(`${selectedEdu.exam} PIN × ${eduQty}`, eduTotal, {
                        serviceType: 'education',
                        planId: selectedEdu.id,
                        exam: selectedEdu.exam,
                        quantity: eduQty,
                      });
                    }}
                    className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 disabled:opacity-50 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-orange-500/20"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>
                      Buy {selectedEdu?.exam || 'Exam'} PIN · ₦{eduTotal.toLocaleString()}
                    </span>
                  </button>
                </>
              );
            })()}

            {/* 7. ISP TOP-UPS (SMILE & SPECTRANET) */}
            {activeModule === 'isp' && (
              <>
                <div>
                  <h3 className="text-base font-extrabold text-white">ISP Top-Ups (Smile &amp; Spectranet)</h3>
                  <p className="text-xs text-slate-400">Verify Account / Customer ID before selecting a data/account bundle.</p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(['SMILE', 'SPECTRANET'] as const).map((prov) => (
                    <button
                      key={prov}
                      type="button"
                      onClick={() => {
                        setIspProvider(prov);
                        setIspVerified(null);
                      }}
                      className={`py-2.5 rounded-xl text-xs font-extrabold border cursor-pointer ${
                        ispProvider === prov
                          ? 'bg-sky-400 text-slate-950 border-sky-300'
                          : 'bg-[#0D1629] text-slate-300 border-white/10'
                      }`}
                    >
                      {prov}
                    </button>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={ispAccountId}
                    onChange={(e) => {
                      setIspAccountId(e.target.value);
                      setIspVerified(null);
                    }}
                    placeholder={`Enter ${ispProvider} Account / Customer ID`}
                    className="flex-1 px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    disabled={verifyingCustomer}
                    onClick={() => void runCustomerVerification('isp', ispProvider, ispAccountId)}
                    className="px-4 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {verifyingCustomer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    <span>Verify ID</span>
                  </button>
                </div>

                {ispVerified && (
                  <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-xs text-emerald-200">
                    Account Verified: <strong className="text-white">{ispVerified.customerName}</strong>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">ISP Data / Account Plan</label>
                  <select
                    value={ispPlanId}
                    onChange={(e) => setIspPlanId(e.target.value)}
                    className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-semibold text-white outline-none"
                  >
                    {filteredIspPlans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.validity}) — ₦{p.sellingPrice.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={submitting || !ispPlanId}
                  onClick={() => {
                    const chosen = filteredIspPlans.find((p) => p.id === ispPlanId);
                    if (!chosen) return;
                    void submitVtuOrder(`${ispProvider} ${chosen.name}`, chosen.sellingPrice, {
                      serviceType: 'isp',
                      provider: ispProvider,
                      accountId: ispAccountId,
                      planId: chosen.id,
                      customerName: ispVerified?.customerName,
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                  <span>
                    Top Up {ispProvider} (₦
                    {(filteredIspPlans.find((p) => p.id === ispPlanId)?.sellingPrice ?? 0).toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 8. BETTING WALLET FUNDING (ALL 38 PROVIDERS) */}
            {activeModule === 'betting' && (
              <>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Betting Wallet Funding ({catalog?.bettingProviders.length || 38} Providers)
                  </h3>
                  <p className="text-xs text-slate-400">
                    Search any of the 38 supported betting providers, verify Customer/User ID, and fund instantly.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={betSearch}
                      onChange={(e) => setBetSearch(e.target.value)}
                      placeholder="Filter 38 betting providers (e.g. Bet9ja, SportyBet, 1xBet, BetKing)..."
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#0D1629] border border-white/15 text-xs text-white outline-none focus:border-sky-400"
                    />
                  </div>
                  <select
                    value={betProvider}
                    onChange={(e) => {
                      setBetProvider(e.target.value);
                      setBetVerified(null);
                    }}
                    className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none"
                  >
                    {filteredBettingProviders.map((bp) => (
                      <option key={bp.id} value={bp.id}>
                        {bp.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={betCustomerId}
                    onChange={(e) => {
                      setBetCustomerId(e.target.value);
                      setBetVerified(null);
                    }}
                    placeholder="Customer / User ID"
                    className="flex-1 px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-mono text-white outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    disabled={verifyingCustomer}
                    onClick={() => void runCustomerVerification('betting', betProvider, betCustomerId)}
                    className="px-4 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {verifyingCustomer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    <span>Verify ID</span>
                  </button>
                </div>

                {betVerified && (
                  <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-400/35 text-xs text-emerald-200">
                    Betting Account Verified: <strong className="text-white">{betVerified.customerName}</strong>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">Funding Amount (₦100 – ₦500,000)</label>
                  <input
                    type="number"
                    min={100}
                    max={500000}
                    value={betAmount}
                    onChange={(e) => setBetAmount(e.target.value)}
                    className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const amt = Math.round(Number(betAmount) || 0);
                    const total = computeQuickPrice('betting', amt);
                    void submitVtuOrder(`Betting Funding (${betProvider})`, total, {
                      serviceType: 'betting',
                      provider: betProvider,
                      customerId: betCustomerId,
                      amount: amt,
                      customerName: betVerified?.customerName,
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trophy className="w-4 h-4" />}
                  <span>
                    Fund Betting Wallet (Total ₦
                    {computeQuickPrice('betting', Math.max(0, Number(betAmount) || 0)).toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 9. BULK SMS */}
            {activeModule === 'bulk_sms' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-extrabold text-white">Bulk SMS Broadcast</h3>
                    <p className="text-xs text-slate-400">
                      Paste numbers or upload CSV/TXT with live SMS page/unit counter &amp; delivery tracking.
                    </p>
                  </div>
                  <input
                    ref={smsFileInputRef}
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    onChange={handleSmsCsvUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => smsFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-sky-300 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import CSV / TXT</span>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">Sender ID (Max 11 chars)</label>
                  <input
                    type="text"
                    maxLength={11}
                    value={smsSenderId}
                    onChange={(e) => setSmsSenderId(e.target.value.replace(/[^a-zA-Z0-9\s\-_]/g, '').slice(0, 11))}
                    placeholder="3XHUB"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none focus:border-sky-400"
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-xs font-bold text-slate-300">Recipient Phone Numbers</label>
                    <span className="text-[11px] font-bold text-emerald-300 tabular-nums">
                      {smsStats.validRecipients.length} valid recipient{smsStats.validRecipients.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={smsRecipientsText}
                    onChange={(e) => setSmsRecipientsText(e.target.value)}
                    placeholder="08031234567, 08097654321&#10;07011223344"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D1629] border border-white/15 text-xs font-mono text-white outline-none focus:border-sky-400"
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-xs font-bold text-slate-300">SMS Message</label>
                    <span className="text-[11px] font-bold text-sky-300 tabular-nums">
                      {smsStats.chars} chars · {smsStats.pages} page{smsStats.pages === 1 ? '' : 's'} · {smsStats.totalUnits} units
                    </span>
                  </div>
                  <textarea
                    rows={4}
                    maxLength={918}
                    value={smsMessage}
                    onChange={(e) => setSmsMessage(e.target.value)}
                    placeholder="Type your SMS broadcast message..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D1629] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                  />
                </div>

                <button
                  type="button"
                  disabled={submitting || smsStats.validRecipients.length === 0 || smsStats.pages === 0}
                  onClick={() =>
                    void submitVtuOrder(
                      `Bulk SMS (${smsStats.validRecipients.length} recipients)`,
                      smsStats.estimatedTotal,
                      {
                        serviceType: 'bulk_sms',
                        senderId: smsSenderId,
                        recipients: smsStats.validRecipients,
                        message: smsMessage,
                      }
                    )
                  }
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageSquare className="w-4 h-4" />}
                  <span>
                    Send Bulk SMS ({smsStats.totalUnits} units · Est. ₦{smsStats.estimatedTotal.toLocaleString()})
                  </span>
                </button>
              </>
            )}

            {/* 10. MARKETING HUB (SOCIAL GROWTH ORDERS) */}
            {activeModule === 'marketing' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-extrabold text-white">Marketing Hub (Social Growth Orders)</h3>
                    <p className="text-xs text-slate-400">
                      Dynamic social growth catalogue across platforms with real-time total pricing &amp; tracking.
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-[10px] font-bold text-sky-300">
                    {catalog?.marketingSource === 'live_api' ? 'Live API Catalog' : 'Standard Catalog'}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {mktPlatforms.map((plat) => (
                    <button
                      key={plat}
                      type="button"
                      onClick={() => setMktPlatform(plat)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer ${
                        mktPlatform === plat
                          ? 'bg-sky-400 text-slate-950 border-sky-300'
                          : 'bg-[#0D1629] text-slate-300 border-white/10'
                      }`}
                    >
                      {plat}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1.5">Select Social Growth Service</label>
                  <select
                    value={mktServiceId}
                    onChange={(e) => {
                      setMktServiceId(e.target.value);
                      const found = filteredMarketingServices.find((s) => s.id === e.target.value);
                      if (found) setMktQuantity(String(Math.max(found.minQty, Number(mktQuantity) || found.minQty)));
                    }}
                    className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-semibold text-white outline-none"
                  >
                    {filteredMarketingServices.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        [{svc.platform}] {svc.name} — ₦{svc.sellingRatePer1000.toLocaleString()} / 1,000
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">Target Link / @Username</label>
                    <input
                      type="text"
                      value={mktLink}
                      onChange={(e) => setMktLink(e.target.value)}
                      placeholder="https://instagram.com/yourhandle or @handle"
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm text-white outline-none focus:border-sky-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">
                      Quantity{' '}
                      {selectedMarketingService
                        ? `(${selectedMarketingService.minQty.toLocaleString()} – ${selectedMarketingService.maxQty.toLocaleString()})`
                        : ''}
                    </label>
                    <input
                      type="number"
                      min={selectedMarketingService?.minQty || 10}
                      max={selectedMarketingService?.maxQty || 1000000}
                      value={mktQuantity}
                      onChange={(e) => setMktQuantity(e.target.value)}
                      className="w-full px-3.5 py-3 rounded-xl bg-[#0D1629] border border-white/15 text-sm font-bold text-white outline-none"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={submitting || !selectedMarketingService}
                  onClick={() => {
                    if (!selectedMarketingService) return;
                    void submitVtuOrder(selectedMarketingService.name, marketingEstimatedTotal, {
                      serviceType: 'marketing',
                      serviceId: selectedMarketingService.id,
                      link: mktLink,
                      quantity: Math.round(Number(mktQuantity) || 0),
                    });
                  }}
                  className="w-full py-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <TrendingUp className="w-4 h-4" />}
                  <span>Place Social Growth Order (Total ₦{marketingEstimatedTotal.toLocaleString()})</span>
                </button>
              </>
            )}
          </div>

          {/* RIGHT PANEL (5/12): Live Order Output, Tokens, PINs, Printable Vouchers & Receipt Actions */}
          <div className="lg:col-span-5 rounded-2xl bg-gradient-to-br from-[#081020] to-[#111B36] border border-white/10 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-400" />
                <span className="text-xs font-extrabold text-white">Live Order Receipt &amp; Output</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveModule('orders')}
                className="text-[11px] font-bold text-sky-300 hover:text-sky-200 cursor-pointer"
              >
                View All Orders ({orders.length})
              </button>
            </div>

            {latestOrder ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-extrabold text-white text-sm">{latestOrder.serviceLabel}</span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                      latestOrder.status === 'success'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/35'
                        : latestOrder.status === 'failed'
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-400/35'
                          : 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                    }`}
                  >
                    {latestOrder.status}
                  </span>
                </div>

                {/* Electricity Prepaid Token Highlight */}
                {latestOrder.meta?.meterToken && (
                  <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-center space-y-1">
                    <p className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-300">
                      Prepaid Meter Token
                    </p>
                    <p className="text-lg font-mono font-black text-white tracking-wider">
                      {latestOrder.meta.meterToken}
                    </p>
                    {latestOrder.meta.units && (
                      <p className="text-[11px] text-emerald-200">Units: {latestOrder.meta.units}</p>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopy(latestOrder.meta!.meterToken!)}
                      className="mt-1 inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-400 text-slate-950 font-extrabold text-[11px] cursor-pointer"
                    >
                      {copiedText === latestOrder.meta.meterToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedText === latestOrder.meta.meterToken ? 'Copied!' : 'Copy Token'}</span>
                    </button>
                  </div>
                )}

                {/* Education PINs Highlight */}
                {latestOrder.meta?.educationPins && latestOrder.meta.educationPins.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-extrabold text-indigo-300">Issued Result Checker PINs:</p>
                    {latestOrder.meta.educationPins.map((ep, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 rounded-xl bg-[#070D1B] border border-indigo-400/30 flex items-center justify-between gap-2 font-mono text-[11px]"
                      >
                        <div>
                          <div className="text-white font-bold">{ep.exam} · {ep.pin}</div>
                          <div className="text-slate-400 text-[10px]">Serial: {ep.serial}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(`${ep.pin} / ${ep.serial}`)}
                          className="p-1.5 rounded-lg bg-white/10 text-sky-300 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Recharge Vouchers Preview */}
                {latestOrder.meta?.vouchers && latestOrder.meta.vouchers.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-extrabold text-amber-300">
                      Printable Airtime Vouchers ({latestOrder.meta.vouchers.length}):
                    </p>
                    <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                      {latestOrder.meta.vouchers.map((v, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-xl bg-[#070D1B] border border-dashed border-amber-400/40 font-mono text-[11px] space-y-0.5"
                        >
                          <div className="flex justify-between font-bold text-amber-300">
                            <span>3X HUB · {v.network}</span>
                            <span>₦{v.amount}</span>
                          </div>
                          <div className="text-white font-black text-xs">PIN: {v.pin}</div>
                          <div className="text-[10px] text-slate-400 flex justify-between">
                            <span>S/N: {v.serial}</span>
                            <span>Dial: {v.loadCode}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => downloadRechargeVouchersA4Pdf(latestOrder)}
                        className="py-2 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>A4 Vouchers PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => printRechargeVouchersA4(latestOrder)}
                        className="py-2 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print A4 Sheet</span>
                      </button>
                    </div>
                  </div>
                )}

                <BrandedReceiptCard receipt={vtuOrderToBrandedReceipt(latestOrder)} compact />

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => downloadVtuReceiptPdf(latestOrder)}
                    className="py-2.5 px-2 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => printVtuReceipt(latestOrder)}
                    className="py-2.5 px-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 font-bold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>
                  <button
                    type="button"
                    disabled={reconcilingRef === latestOrder.reference}
                    onClick={() => void handleReconcileOrder(latestOrder.reference)}
                    className="py-2.5 px-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-200 font-bold text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${reconcilingRef === latestOrder.reference ? 'animate-spin' : ''}`}
                    />
                    <span>Reconcile</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center space-y-2 text-xs text-slate-400">
                <p className="font-bold text-slate-200">Instant Automated Wallet Billing</p>
                <p className="leading-relaxed">
                  Complete any VTU or digital order on the left to immediately view your 3X Hub Receipt, Prepaid Electricity Token, Education Checker PINs, or Printable A4 Airtime Vouchers here.
                </p>
              </div>
            )}
          </div>
        </div>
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
};

export default VtuDigitalHub;
