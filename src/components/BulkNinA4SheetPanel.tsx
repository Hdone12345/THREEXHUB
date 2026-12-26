import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Download,
  FlipHorizontal2,
  History,
  IdCard,
  Layers,
  Loader2,
  Maximize2,
  PauseCircle,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scissors,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Wallet,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  isValidNigerianPhone,
  isValidNinNumber,
  normalizeNigerianPhone,
  normalizeNinNumber,
} from '../../lib/verifyplatformConfig';
import {
  A4_HEIGHT_MM,
  A4_WIDTH_MM,
  CARDS_PER_A4_PAGE,
  CR80_HEIGHT_MM,
  CR80_WIDTH_MM,
  DEFAULT_A4_LAYOUT,
  computeA4SlotRectsMm,
  exportA4SheetPdfWithBlob,
  extractFrontBackFromVerifyPlatformPdf,
  printA4SheetPages,
  renderA4SheetToCanvas,
  type A4CardRenderSlot,
  type A4LayoutSettings,
  type ExtractedCardArtwork,
} from '../utils/ninA4CardExtractor';
import TransactionPinModal from './TransactionPinModal';
import {
  uploadA4SheetPdfToFirebaseStorage,
  uploadVerifiedSlipPdfToFirebaseStorage,
} from '../services/cloudStorage';
import type { StoredVerifiedRecordItem } from './VerificationRecoveryPanel';
import {
  buildBrandedPdfFilename,
  type VerifiedIdentitySlipData,
} from './VerifiedSlipModal';

// Strictly Premium-Only search modes for Plastic ID Card (Bulk A4)
type PlasticIdSearchMethod = 'nin' | 'phone';

type SlotStatus = 'ready' | 'verifying' | 'extracting' | 'verified' | 'error';

interface BulkNinSlot {
  id: string;
  method: PlasticIdSearchMethod;
  inputValue: string; // 11-digit NIN or 11-digit Phone
  status: SlotStatus;
  errorMessage?: string;
  refunded?: boolean;
  source?: 'verifyplatform' | 'history';
  reference?: string;
  fullName?: string;
  nin?: string;
  dateOfBirth?: string;
  photo?: string;
  officialPdfBase64?: string;
  artwork?: ExtractedCardArtwork | null;
  frontZoomOverride?: number;
  backZoomOverride?: number;
  flipBackOverride?: boolean;
}

interface RateLimitState {
  limit: number;
  used: number;
  remaining: number;
  resetInSeconds: number;
}

interface BulkProgressState {
  active: boolean;
  processed: number;
  total: number;
  succeeded: number;
  failed: number;
  currentSlotNum: number;
  currentTarget: string;
  retryCountdownSec: number;
  retryNote?: string;
}

interface BulkNinA4SheetPanelProps {
  userId?: string;
  authSessionToken?: string | null;
  walletBalance: number;
  ninUnitFee?: number;
  incomingSlip?: VerifiedIdentitySlipData | null;
  onIncomingSlipConsumed?: () => void;
  onWalletUpdated: (
    newBalance: number,
    transactions?: Array<{
      id: string;
      reference: string;
      type: 'SERVICE_DEBIT' | 'WALLET_REFUND';
      description: string;
      amount: number;
      status: 'COMPLETED' | 'FAILED' | 'REFUNDED';
      timestamp: string;
    }>
  ) => void;
  onOpenFundWallet: () => void;
  onRecordVerified?: () => void;
  hasTransactionPin?: boolean;
  onPinUpdated?: () => void;
}

const DEFAULT_PLASTIC_ID_PREMIUM_FEE = 160;
const DEFAULT_PLASTIC_ID_PHONE_FEE = 200; // ₦200 / card by Phone (5 cards / 1 A4 = ₦1,000)

function createQueuedSlot(
  inputValue: string,
  method: PlasticIdSearchMethod,
  indexSeed: number
): BulkNinSlot {
  return {
    id: `slot_${Date.now()}_${indexSeed}_${Math.random().toString(36).slice(2, 6)}`,
    method,
    inputValue,
    status: 'ready',
  };
}

function isSlotPendingVerification(slot: BulkNinSlot): boolean {
  if (slot.status === 'verified' && slot.artwork) return false;
  return slot.method === 'phone'
    ? isValidNigerianPhone(normalizeNigerianPhone(slot.inputValue))
    : isValidNinNumber(normalizeNinNumber(slot.inputValue));
}

function parseBulkEntries(
  rawText: string,
  deduplicate: boolean,
  method: PlasticIdSearchMethod = 'nin'
): string[] {
  const matches = rawText
    .split(/[\n,;\t]+/)
    .flatMap((line) => {
      const compact = line.trim();
      if (!compact) return [];
      // Support space-separated lists while still handling "+234 801 234 5678"
      const normalizedWhole =
        method === 'phone' ? normalizeNigerianPhone(compact) : normalizeNinNumber(compact);
      if (method === 'phone' ? isValidNigerianPhone(normalizedWhole) : isValidNinNumber(normalizedWhole)) {
        return [normalizedWhole];
      }
      return compact
        .split(/\s+/)
        .map((token) =>
          method === 'phone' ? normalizeNigerianPhone(token) : normalizeNinNumber(token)
        )
        .filter((val) => (method === 'phone' ? isValidNigerianPhone(val) : isValidNinNumber(val)));
    });

  if (!deduplicate) return matches;
  return Array.from(new Set(matches));
}

const BulkNinA4SheetPanel: React.FC<BulkNinA4SheetPanelProps> = ({
  userId,
  authSessionToken,
  walletBalance,
  ninUnitFee = DEFAULT_PLASTIC_ID_PREMIUM_FEE,
  incomingSlip,
  onIncomingSlipConsumed,
  onWalletUpdated,
  onOpenFundWallet,
  onRecordVerified,
  hasTransactionPin = true,
  onPinUpdated,
}) => {
  // Single Search Input State + Hidden Bulk Queue
  const [searchMethod, setSearchMethod] = useState<PlasticIdSearchMethod>('nin');
  const [currentInput, setCurrentInput] = useState<string>('');
  const [showHiddenQueue, setShowHiddenQueue] = useState<boolean>(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Holds all queued (hidden until search) + verified cards
  const [slots, setSlots] = useState<BulkNinSlot[]>([]);
  const [workspaceStep, setWorkspaceStep] = useState<'search' | 'preview'>('search');
  const [activePage, setActivePage] = useState<number>(0);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [layout, setLayout] = useState<A4LayoutSettings>({ ...DEFAULT_A4_LAYOUT });
  const [showLayoutControls, setShowLayoutControls] = useState<boolean>(true);
  const [consentAccepted, setConsentAccepted] = useState<boolean>(true);
  const [pinModalOpen, setPinModalOpen] = useState<boolean>(false);
  const [pinModalError, setPinModalError] = useState<string | null>(null);
  const [localHasPin, setLocalHasPin] = useState<boolean>(hasTransactionPin);
  const [pendingBatchAuth, setPendingBatchAuth] = useState<{
    onlyFailed: boolean;
    workingSlots: BulkNinSlot[];
    totalFee: number;
    targetSummary: string;
  } | null>(null);

  useEffect(() => {
    setLocalHasPin(hasTransactionPin);
  }, [hasTransactionPin]);

  // Batch Paste drawer (100+ cards ready)
  const [showBatchPaste, setShowBatchPaste] = useState<boolean>(false);
  const [batchPasteMethod, setBatchPasteMethod] = useState<PlasticIdSearchMethod>('nin');
  const [batchPasteText, setBatchPasteText] = useState<string>('');
  const [deduplicatePaste, setDeduplicatePaste] = useState<boolean>(true);

  // History Picker modal (targetSlotId === '__new__' appends a new verified card)
  const [historyModalSlotId, setHistoryModalSlotId] = useState<string | null>(null);
  const [historyRecords, setHistoryRecords] = useState<StoredVerifiedRecordItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);
  const [historyQuery, setHistoryQuery] = useState<string>('');
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Controlled Bulk Processor + Progress Bar + Rate Limit
  const [runningBulk, setRunningBulk] = useState<boolean>(false);
  const stopBulkRef = useRef<boolean>(false);
  const [bulkProgress, setBulkProgress] = useState<BulkProgressState>({
    active: false,
    processed: 0,
    total: 0,
    succeeded: 0,
    failed: 0,
    currentSlotNum: 0,
    currentTarget: '',
    retryCountdownSec: 0,
  });
  const [bulkBanner, setBulkBanner] = useState<{
    tone: 'info' | 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  const [rateLimit, setRateLimit] = useState<RateLimitState>({
    limit: 60,
    used: 0,
    remaining: 60,
    resetInSeconds: 0,
  });
  const [premiumUnitFee, setPremiumUnitFee] = useState<number>(
    ninUnitFee || DEFAULT_PLASTIC_ID_PREMIUM_FEE
  );
  const [phoneUnitFee, setPhoneUnitFee] = useState<number>(DEFAULT_PLASTIC_ID_PHONE_FEE);

  // Export / Print / 100% Scale Preview state
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number } | null>(null);
  const [printingSheet, setPrintingSheet] = useState<boolean>(false);
  const [showFullScalePreview, setShowFullScalePreview] = useState<boolean>(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullScaleCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Derived lists: verified cards (for Next Page A4 sheet) & pending queued items (hidden in Step 1)
  const verifiedSlots = useMemo(
    () => slots.filter((s) => s.status === 'verified' && Boolean(s.artwork)),
    [slots]
  );

  const pendingSlots = useMemo(
    () => slots.filter((s) => isSlotPendingVerification(s)),
    [slots]
  );

  const failedSlots = useMemo(
    () => slots.filter((s) => s.status === 'error' && isSlotPendingVerification(s)),
    [slots]
  );

  const cleanedCurrentInput =
    searchMethod === 'phone'
      ? normalizeNigerianPhone(currentInput)
      : normalizeNinNumber(currentInput);
  const currentInputIsValid =
    searchMethod === 'phone'
      ? isValidNigerianPhone(cleanedCurrentInput)
      : isValidNinNumber(cleanedCurrentInput);
  const activeMethodFee = searchMethod === 'phone' ? phoneUnitFee : premiumUnitFee;
  const getFeeForMethod = useCallback(
    (m: PlasticIdSearchMethod) => (m === 'phone' ? phoneUnitFee : premiumUnitFee),
    [phoneUnitFee, premiumUnitFee]
  );

  // Live Quantity & Total Price counter (counts hidden queued items per method + valid current input)
  const liveQuantity = pendingSlots.length + (currentInputIsValid ? 1 : 0);
  const liveTotalPrice =
    pendingSlots.reduce((sum, s) => sum + getFeeForMethod(s.method), 0) +
    (currentInputIsValid ? activeMethodFee : 0);
  const liveSheetsEstimate = Math.max(1, Math.ceil((verifiedSlots.length + liveQuantity) / CARDS_PER_A4_PAGE));

  const filledCardCount = verifiedSlots.length;
  const totalPreviewPages = Math.max(1, Math.ceil(filledCardCount / CARDS_PER_A4_PAGE));
  const safeActivePage = Math.min(activePage, totalPreviewPages - 1);

  const previewPageSlots = useMemo(() => {
    const start = safeActivePage * CARDS_PER_A4_PAGE;
    return verifiedSlots.slice(start, start + CARDS_PER_A4_PAGE);
  }, [verifiedSlots, safeActivePage]);

  const parsedPasteEntries = useMemo(
    () => parseBulkEntries(batchPasteText, deduplicatePaste, batchPasteMethod),
    [batchPasteText, deduplicatePaste, batchPasteMethod]
  );

  // Fetch authoritative Verifyplatform rate limit & Plastic ID Premium pricing (NIN ₦160 · Phone ₦200) on mount
  useEffect(() => {
    let active = true;
    void apiFetch('/api/verifyplatform/status')
      .then((res) => res.json())
      .then((data) => {
        if (!active || !data) return;
        if (data.rateLimit) {
          setRateLimit(data.rateLimit);
        }
        const serverNinFee = Number(data?.pricing?.plasticIdPremium);
        if (Number.isFinite(serverNinFee) && serverNinFee > 0) {
          setPremiumUnitFee(serverNinFee);
        }
        const serverPhoneFee = Number(data?.pricing?.plasticIdPremiumPhone);
        if (Number.isFinite(serverPhoneFee) && serverPhoneFee > 0) {
          setPhoneUnitFee(serverPhoneFee);
        }
      })
      .catch(() => {
        /* ignore offline status check */
      });
    return () => {
      active = false;
    };
  }, []);

  // Accept incoming verified slip pushed from the single Verify New tab
  useEffect(() => {
    if (!incomingSlip || !incomingSlip.officialPdfBase64) return;
    const pdfBase64 = incomingSlip.officialPdfBase64;
    let cancelled = false;

    const ingestIncoming = async () => {
      try {
        const artwork = await extractFrontBackFromVerifyPlatformPdf(pdfBase64);
        if (cancelled) return;
        setSlots((prev) => {
          const created: BulkNinSlot = {
            id: `slot_${Date.now()}_${prev.length}_${Math.random().toString(36).slice(2, 6)}`,
            method: 'nin',
            inputValue: incomingSlip.nin || incomingSlip.maskedValue || '',
            status: 'verified',
            source: 'verifyplatform',
            reference: incomingSlip.reference,
            fullName: incomingSlip.fullName || incomingSlip.maskedValue || 'Verified NIN Card',
            nin: incomingSlip.nin || incomingSlip.maskedValue || undefined,
            dateOfBirth: incomingSlip.dateOfBirth ?? undefined,
            photo: incomingSlip.photo ?? undefined,
            officialPdfBase64: pdfBase64,
            artwork,
          };
          const next = [...prev, created];
          const verifiedCount = next.filter((s) => s.status === 'verified' && s.artwork).length;
          setActivePage(Math.max(0, Math.ceil(verifiedCount / CARDS_PER_A4_PAGE) - 1));
          setSelectedSlotId(created.id);
          return next;
        });
        setWorkspaceStep('preview');
        setBulkBanner({
          tone: 'success',
          message: `Added ${incomingSlip.fullName || incomingSlip.nin || 'verified Premium slip'} into the A4 Plastic ID sheet (₦0 — already verified).`,
        });
      } catch {
        if (!cancelled) {
          setBulkBanner({
            tone: 'error',
            message: 'Unable to auto-crop Front & Back card artwork from the selected PDF slip.',
          });
        }
      } finally {
        onIncomingSlipConsumed?.();
      }
    };

    void ingestIncoming();
    return () => {
      cancelled = true;
    };
  }, [incomingSlip, onIncomingSlipConsumed]);

  // Return to Search page automatically if all verified cards are cleared
  useEffect(() => {
    if (filledCardCount === 0 && workspaceStep === 'preview') {
      setWorkspaceStep('search');
    }
  }, [filledCardCount, workspaceStep]);

  // Re-render live A4 canvas whenever Next Page preview is active
  useEffect(() => {
    if (workspaceStep !== 'preview' || filledCardCount === 0) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const renderSlots: A4CardRenderSlot[] = Array.from({ length: CARDS_PER_A4_PAGE }, (_, idx) => {
      const slot = previewPageSlots[idx];
      return {
        slotIndex: safeActivePage * CARDS_PER_A4_PAGE + idx,
        label: slot?.fullName,
        nin: slot?.nin,
        artwork: slot?.artwork ?? null,
        frontZoomOverride: slot?.frontZoomOverride,
        backZoomOverride: slot?.backZoomOverride,
        flipBackOverride: slot?.flipBackOverride,
      };
    });
    void renderA4SheetToCanvas(canvas, renderSlots, layout, {
      dpi: 130,
      forExport: false,
      pageNumber: safeActivePage + 1,
    });
  }, [workspaceStep, filledCardCount, previewPageSlots, layout, safeActivePage]);

  // Re-render 100% print scale modal canvas when open
  useEffect(() => {
    if (!showFullScalePreview || filledCardCount === 0) return;
    const canvas = fullScaleCanvasRef.current;
    if (!canvas) return;
    const renderSlots: A4CardRenderSlot[] = Array.from({ length: CARDS_PER_A4_PAGE }, (_, idx) => {
      const slot = previewPageSlots[idx];
      return {
        slotIndex: safeActivePage * CARDS_PER_A4_PAGE + idx,
        label: slot?.fullName,
        nin: slot?.nin,
        artwork: slot?.artwork ?? null,
        frontZoomOverride: slot?.frontZoomOverride,
        backZoomOverride: slot?.backZoomOverride,
        flipBackOverride: slot?.flipBackOverride,
      };
    });
    void renderA4SheetToCanvas(canvas, renderSlots, layout, {
      dpi: 180,
      forExport: false,
      pageNumber: safeActivePage + 1,
    });
  }, [showFullScalePreview, filledCardCount, previewPageSlots, layout, safeActivePage]);

  const updateSlot = useCallback((slotId: string, updater: (prev: BulkNinSlot) => BulkNinSlot) => {
    setSlots((prev) => prev.map((s) => (s.id === slotId ? updater(s) : s)));
  }, []);

  // "+" Button: Add current 11-digit NIN or Phone into the hidden queue, clear the single input box, and keep counting live!
  const handleAddCurrentToHiddenQueue = () => {
    const digits =
      searchMethod === 'phone'
        ? normalizeNigerianPhone(currentInput)
        : normalizeNinNumber(currentInput);
    const valid =
      searchMethod === 'phone' ? isValidNigerianPhone(digits) : isValidNinNumber(digits);
    if (!valid) {
      setBulkBanner({
        tone: 'warning',
        message:
          searchMethod === 'phone'
            ? 'Enter a valid 11-digit Nigerian phone number (e.g. 08012345678 or +2348012345678) before pressing +.'
            : 'Enter a valid 11-digit NIN number before pressing +.',
      });
      inputRef.current?.focus();
      return;
    }

    const newSlot = createQueuedSlot(digits, searchMethod, slots.length);
    setSlots((prev) => [...prev, newSlot]);
    setCurrentInput('');
    setBulkBanner(null);
    window.setTimeout(() => inputRef.current?.focus(), 20);
  };

  const handleRemoveSlot = (slotId: string) => {
    setSlots((prev) => prev.filter((s) => s.id !== slotId));
  };

  const handleClearPendingQueue = () => {
    setSlots((prev) => prev.filter((s) => s.status === 'verified' && Boolean(s.artwork)));
    setCurrentInput('');
    setShowHiddenQueue(false);
    setBulkBanner(null);
  };

  const handleMoveVerifiedSlot = (verifiedIndex: number, direction: -1 | 1) => {
    const targetIdx = verifiedIndex + direction;
    if (targetIdx < 0 || targetIdx >= verifiedSlots.length) return;
    const idA = verifiedSlots[verifiedIndex].id;
    const idB = verifiedSlots[targetIdx].id;
    setSlots((prev) => {
      const next = [...prev];
      const posA = next.findIndex((s) => s.id === idA);
      const posB = next.findIndex((s) => s.id === idB);
      if (posA === -1 || posB === -1) return prev;
      const temp = next[posA];
      next[posA] = next[posB];
      next[posB] = temp;
      return next;
    });
  };

  const handleApplyBatchPaste = () => {
    const tokens = parseBulkEntries(batchPasteText, deduplicatePaste, batchPasteMethod);
    if (tokens.length === 0) {
      setBulkBanner({
        tone: 'warning',
        message:
          'Paste one or more valid 11-digit NINs or Nigerian phone numbers (e.g. 08012345678 or +2348012345678).',
      });
      return;
    }

    setSlots((prev) => [
      ...prev,
      ...tokens.map((token, idx) => createQueuedSlot(token, batchPasteMethod, prev.length + idx)),
    ]);

    setBatchPasteText('');
    setShowBatchPaste(false);
    const pasteUnitFee = batchPasteMethod === 'phone' ? phoneUnitFee : premiumUnitFee;
    setBulkBanner({
      tone: 'success',
      message: `Added ${tokens.length} ${batchPasteMethod === 'phone' ? 'Phone Number(s)' : 'NIN(s)'} to your queue (₦${(tokens.length * pasteUnitFee).toLocaleString()}). Click "Search & Verify" when ready.`,
    });
  };

  // Load already-verified Verifyplatform NIN slips from History (₦0 re-use)
  const fetchHistoryRecords = useCallback(
    async (queryText: string) => {
      setHistoryLoading(true);
      setHistoryError(null);
      try {
        const params = new URLSearchParams({
          scope: 'user',
          limit: '60',
        });
        if (queryText.trim()) params.set('q', queryText.trim());
        const headers: Record<string, string> = {};
        if (authSessionToken) headers.Authorization = `Bearer ${authSessionToken}`;
        const res = await apiFetch(`/api/identity/records/search?${params.toString()}`, { headers });
        const data = await res.json();
        if (!res.ok) {
          setHistoryError(data?.error || 'Could not load verification history.');
          return;
        }
        const allItems = (data?.records || []) as StoredVerifiedRecordItem[];
        const ninItems = allItems.filter((item) => item.identityType === 'nin');
        setHistoryRecords(ninItems);
      } catch {
        setHistoryError('Network error while loading verification history.');
      } finally {
        setHistoryLoading(false);
      }
    },
    [authSessionToken]
  );

  const openHistoryModal = (targetSlotId: string) => {
    setHistoryModalSlotId(targetSlotId);
    setHistoryQuery('');
    void fetchHistoryRecords('');
  };

  const handleInsertHistoryRecord = async (record: StoredVerifiedRecordItem) => {
    if (!historyModalSlotId) return;
    if (record.requiresPaymentToDownload) {
      setHistoryError(
        'This slip is older than 7 days. Please unlock it from Search / Recover Slip first or verify fresh.'
      );
      return;
    }
    const pdfBase64 = record.officialPdfBase64 || undefined;
    if (!pdfBase64) {
      setHistoryError('This history record does not contain a 3X Hub PDF slip.');
      return;
    }

    const targetSlotId = historyModalSlotId;
    setHistoryModalSlotId(null);

    try {
      const artwork = await extractFrontBackFromVerifyPlatformPdf(pdfBase64);
      if (targetSlotId === '__new__') {
        setSlots((prev) => {
          const created: BulkNinSlot = {
            id: `slot_${Date.now()}_${prev.length}_${Math.random().toString(36).slice(2, 6)}`,
            method: 'nin',
            inputValue: record.biodata?.nin || record.maskedValue || '',
            status: 'verified',
            source: 'history',
            reference: record.reference,
            fullName: record.biodata?.fullName || record.maskedValue,
            nin: record.biodata?.nin || record.maskedValue,
            dateOfBirth: record.biodata?.dateOfBirth ?? undefined,
            photo: record.biodata?.photo ?? undefined,
            officialPdfBase64: pdfBase64,
            artwork,
          };
          const next = [...prev, created];
          const vCount = next.filter((s) => s.status === 'verified' && s.artwork).length;
          setActivePage(Math.max(0, Math.ceil(vCount / CARDS_PER_A4_PAGE) - 1));
          return next;
        });
      } else {
        updateSlot(targetSlotId, (prev) => ({
          ...prev,
          method: 'nin',
          inputValue: record.biodata?.nin || record.maskedValue || '',
          status: 'verified',
          source: 'history',
          reference: record.reference,
          fullName: record.biodata?.fullName || record.maskedValue,
          nin: record.biodata?.nin || record.maskedValue,
          dateOfBirth: record.biodata?.dateOfBirth ?? undefined,
          photo: record.biodata?.photo ?? undefined,
          officialPdfBase64: pdfBase64,
          artwork,
          errorMessage: undefined,
          refunded: false,
        }));
      }
      setWorkspaceStep('preview');
      setBulkBanner({
        tone: 'success',
        message: `Inserted ${record.biodata?.fullName || record.maskedValue} from History at ₦0 (auto-cropped at 300 DPI).`,
      });
    } catch {
      setBulkBanner({
        tone: 'error',
        message: 'Failed to crop Front & Back cards from this PDF slip.',
      });
    }
  };

  const waitWithCountdown = async (seconds: number, note: string): Promise<boolean> => {
    for (let s = seconds; s > 0; s -= 1) {
      if (stopBulkRef.current) return false;
      setBulkProgress((prev) => ({
        ...prev,
        retryCountdownSec: s,
        retryNote: note,
      }));
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
    }
    setBulkProgress((prev) => ({
      ...prev,
      retryCountdownSec: 0,
      retryNote: undefined,
    }));
    return !stopBulkRef.current;
  };

  // Verify a single slot strictly via Verifyplatform Premium endpoint (nin_by_nin.php or nin_by_phone_premium.php)
  const verifySingleSlot = useCallback(
    async (
      slot: BulkNinSlot,
      allowAutoRetry = true,
      authorizedPin = ''
    ): Promise<{
      ok: boolean;
      shouldPauseBatch?: boolean;
      pauseReason?: string;
      pinError?: { code?: string; message: string };
    }> => {
      if (!consentAccepted) {
        setBulkBanner({
          tone: 'warning',
          message: 'Please confirm data-subject consent before verifying NIN records.',
        });
        return { ok: false, shouldPauseBatch: true, pauseReason: 'Data-subject consent required.' };
      }

      const digits =
        slot.method === 'phone'
          ? normalizeNigerianPhone(slot.inputValue)
          : normalizeNinNumber(slot.inputValue);
      const isValidTarget =
        slot.method === 'phone' ? isValidNigerianPhone(digits) : isValidNinNumber(digits);
      if (!isValidTarget) {
        updateSlot(slot.id, (prev) => ({
          ...prev,
          status: 'error',
          errorMessage:
            slot.method === 'phone'
              ? 'Enter a valid 11-digit Nigerian phone number (e.g. 08012345678 or +2348012345678).'
              : 'Enter a valid 11-digit NIN number.',
        }));
        return { ok: false };
      }

      const maxAttempts = allowAutoRetry ? 3 : 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        if (stopBulkRef.current) {
          return { ok: false, shouldPauseBatch: true, pauseReason: 'Bulk batch paused by user.' };
        }

        updateSlot(slot.id, (prev) => ({
          ...prev,
          status: 'verifying',
          errorMessage: undefined,
          refunded: false,
        }));

        try {
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
          };
          if (authSessionToken) headers.Authorization = `Bearer ${authSessionToken}`;

          const cleanPin = authorizedPin.trim();
          const pinPayload = cleanPin ? { transactionPin: cleanPin } : {};

          // Strictly calls backend Premium-Only Plastic ID route (nin_by_nin.php or nin_by_phone_premium.php · ₦160)
          const res = await apiFetch('/api/verifyplatform/plastic-id-premium', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              method: slot.method,
              value: digits,
              consentAcknowledged: true,
              ...pinPayload,
            }),
          });

          const data = await res.json().catch(() => ({}));

          if (data?.rateLimit) {
            setRateLimit(data.rateLimit);
          }

          if (typeof data?.walletBalance === 'number') {
            const txs = Array.isArray(data.transactions)
              ? data.transactions
              : data.transaction
                ? [data.transaction]
                : undefined;
            onWalletUpdated(data.walletBalance, txs);
          }

          if (!res.ok || !data?.verified) {
            const errMsg = String(
              data?.error || data?.providerError || `Verification failed (HTTP ${res.status}).`
            );
            const errCode = typeof data?.code === 'string' ? data.code : '';
            const isPinIssue =
              errCode === 'PIN_NOT_SET' ||
              errCode === 'PIN_REQUIRED' ||
              errCode === 'PIN_INVALID' ||
              errCode === 'PIN_LOCKED' ||
              ((res.status === 400 || res.status === 403 || res.status === 429) && /pin/i.test(errMsg));

            if (isPinIssue) {
              updateSlot(slot.id, (prev) => ({
                ...prev,
                status: 'ready',
                errorMessage: errMsg,
              }));
              return {
                ok: false,
                shouldPauseBatch: true,
                pauseReason: errMsg,
                pinError: { code: errCode, message: errMsg },
              };
            }

            if (res.status === 402) {
              updateSlot(slot.id, (prev) => ({
                ...prev,
                status: 'error',
                errorMessage: errMsg,
              }));
              return {
                ok: false,
                shouldPauseBatch: true,
                pauseReason:
                  'Insufficient wallet balance for remaining cards. Fund wallet via Paystack and click Search & Verify to resume.',
              };
            }

            const isRateLimit = res.status === 429 || data?.rateLimited === true;
            const isUnavailable = res.status === 503 || data?.serviceUnavailable === true;
            const retrySec = Number(data?.retryAfterSeconds) || (isRateLimit ? 30 : 6);

            if ((isUnavailable || (isRateLimit && retrySec <= 90)) && attempt < maxAttempts) {
              const waitSec = isUnavailable ? Math.min(15, 5 * attempt) : Math.max(5, Math.min(90, retrySec));
              const keepGoing = await waitWithCountdown(
                waitSec,
                isRateLimit
                  ? `3X Hub verification rate limit (HTTP 429). Auto-retrying in ${waitSec}s (attempt ${attempt + 1}/${maxAttempts})…`
                  : `3X Hub verification temporarily busy (HTTP 503). Retrying in ${waitSec}s (attempt ${attempt + 1}/${maxAttempts})…`
              );
              if (keepGoing) continue;
              return { ok: false, shouldPauseBatch: true, pauseReason: 'Bulk batch paused by user.' };
            }

            updateSlot(slot.id, (prev) => ({
              ...prev,
              status: 'error',
              refunded: Boolean(data?.refunded),
              errorMessage: errMsg,
            }));

            if (isRateLimit) {
              return {
                ok: false,
                shouldPauseBatch: true,
                pauseReason: `3X Hub hourly rate limit reached (HTTP 429). Wait ~${Math.max(1, Math.ceil(retrySec / 60))} min and resume.`,
              };
            }

            if (isUnavailable) {
              return {
                ok: false,
                shouldPauseBatch: true,
                pauseReason:
                  '3X Hub verification service temporarily unavailable (HTTP 503). Click Retry Failed shortly.',
              };
            }

            return { ok: false };
          }

          const pdfBase64: string | undefined =
            data.pdfBase64 ||
            data.officialPdfBase64 ||
            data.pdf_base64 ||
            data.slip_base64 ||
            data.slip ||
            data.pdf;
          if (!pdfBase64) {
            const keysHint =
              Array.isArray(data?.providerResponseKeys) && data.providerResponseKeys.length > 0
                ? ` (keys: ${data.providerResponseKeys.join(', ')})`
                : '';
            updateSlot(slot.id, (prev) => ({
              ...prev,
              status: 'error',
              refunded: Boolean(data?.refunded),
              errorMessage: `3X Hub did not include the Premium PDF slip${keysHint}.`,
            }));
            return { ok: false };
          }

          updateSlot(slot.id, (prev) => ({
            ...prev,
            status: 'extracting',
            reference: data.reference,
            fullName: data.biodata?.fullName || data.maskedValue || digits,
            nin: data.biodata?.nin || data.maskedValue || digits,
            dateOfBirth: data.biodata?.dateOfBirth,
            photo: data.biodata?.photo,
            officialPdfBase64: pdfBase64,
          }));

          // Server already archives PDF + original portrait photo atomically to Firebase Storage; only run client fallback if needed
          const serverArchivedUrl =
            (data as { cloudRecord?: { downloadURL?: string }; downloadURL?: string }).cloudRecord?.downloadURL ||
            (data as { downloadURL?: string }).downloadURL ||
            null;
          if (!serverArchivedUrl) {
            void uploadVerifiedSlipPdfToFirebaseStorage({
              userId: userId || 'guest_user',
              reference: String(data.reference || `bulk_${slot.id}`),
              pdfBase64,
              photoBase64: data.biodata?.photo || null,
              type: 'NIN_PREMIUM',
              nin: data.biodata?.nin || digits || null,
              fullName: data.biodata?.fullName || data.maskedValue || digits || null,
              firstName: (data.biodata as { firstName?: string } | undefined)?.firstName || null,
              lastName: (data.biodata as { lastName?: string } | undefined)?.lastName || null,
              middleName: (data.biodata as { middleName?: string } | undefined)?.middleName || null,
              dateOfBirth: data.biodata?.dateOfBirth || null,
              gender: (data.biodata as { gender?: string } | undefined)?.gender || null,
              phoneNumber: (data.biodata as { phoneNumber?: string } | undefined)?.phoneNumber || null,
              stateOfOrigin: (data.biodata as { stateOfOrigin?: string } | undefined)?.stateOfOrigin || null,
              address: (data.biodata as { address?: string } | undefined)?.address || null,
              residenceLga: (data.biodata as { residenceLga?: string } | undefined)?.residenceLga || null,
              trackingId: (data.biodata as { trackingId?: string } | undefined)?.trackingId || null,
              slipType: 'premium_slip',
              method: 'nin',
              fileName: buildBrandedPdfFilename(
                data.biodata?.fullName || data.maskedValue || digits,
                'NIN'
              ),
              label: `Verified Premium Slip · ${data.biodata?.fullName || data.maskedValue || digits}`,
            })
              .then(() => {
                onRecordVerified?.();
              })
              .catch((storageErr) => {
                console.warn('Non-blocking bulk slip cloud save skipped:', storageErr);
              });
          }

          // Authentic 300-DPI Front & Back bounding-box detection & CR80 extraction
          const artwork = await extractFrontBackFromVerifyPlatformPdf(pdfBase64);
          updateSlot(slot.id, (prev) => ({
            ...prev,
            status: 'verified',
            source: 'verifyplatform',
            reference: data.reference,
            fullName: data.biodata?.fullName || data.maskedValue || digits,
            nin: data.biodata?.nin || data.maskedValue || digits,
            dateOfBirth: data.biodata?.dateOfBirth,
            photo: data.biodata?.photo,
            officialPdfBase64: pdfBase64,
            artwork,
            errorMessage: undefined,
            refunded: false,
          }));

          onRecordVerified?.();
          return { ok: true };
        } catch {
          if (attempt < maxAttempts) {
            const keepGoing = await waitWithCountdown(
              4,
              `Temporary network hiccup — retrying attempt ${attempt + 1}/${maxAttempts}…`
            );
            if (keepGoing) continue;
          }
          updateSlot(slot.id, (prev) => ({
            ...prev,
            status: 'error',
            errorMessage: 'Network error communicating with 3X Hub verification backend.',
          }));
          return { ok: false };
        }
      }

      return { ok: false };
    },
    [authSessionToken, consentAccepted, onRecordVerified, onWalletUpdated, updateSlot, userId]
  );

  // Execute the verified batch with the user's 4-digit Transaction PIN
  const executeSearchAndVerify = async (
    onlyFailed: boolean,
    workingSlots: BulkNinSlot[],
    authorizedPin: string
  ) => {
    const queue = workingSlots.filter((slot) =>
      onlyFailed ? slot.status === 'error' && isSlotPendingVerification(slot) : isSlotPendingVerification(slot)
    );
    if (queue.length === 0) return;

    setRunningBulk(true);
    stopBulkRef.current = false;
    setBulkProgress({
      active: true,
      processed: 0,
      total: queue.length,
      succeeded: 0,
      failed: 0,
      currentSlotNum: 1,
      currentTarget: queue[0].inputValue,
      retryCountdownSec: 0,
    });
    setBulkBanner(null);

    let successCount = 0;
    let failCount = 0;
    let pausedByError: string | null = null;
    let pinFailureInfo: { code?: string; message: string } | null = null;

    for (let i = 0; i < queue.length; i += 1) {
      if (stopBulkRef.current) break;

      const slot = queue[i];
      setBulkProgress((prev) => ({
        ...prev,
        processed: i,
        currentSlotNum: i + 1,
        currentTarget: slot.inputValue,
        retryCountdownSec: 0,
        retryNote: undefined,
      }));

      const result = await verifySingleSlot(slot, true, authorizedPin);
      if (result.ok) {
        successCount += 1;
      } else {
        failCount += 1;
      }

      setBulkProgress((prev) => ({
        ...prev,
        processed: i + 1,
        succeeded: successCount,
        failed: failCount,
      }));

      if (result.pinError) {
        pinFailureInfo = result.pinError;
        pausedByError = result.pinError.message;
        break;
      }

      if (result.shouldPauseBatch) {
        pausedByError = result.pauseReason || 'Bulk verification paused.';
        break;
      }

      if (i < queue.length - 1 && !stopBulkRef.current) {
        await new Promise((resolve) => window.setTimeout(resolve, 900));
      }
    }

    setBulkProgress((prev) => ({ ...prev, active: false, retryCountdownSec: 0, retryNote: undefined }));
    setRunningBulk(false);

    if (pinFailureInfo) {
      if (pinFailureInfo.code === 'PIN_NOT_SET') {
        setLocalHasPin(false);
      }
      const remainingFee = queue.reduce((sum, s) => sum + getFeeForMethod(s.method), 0);
      setPendingBatchAuth({
        onlyFailed,
        workingSlots,
        totalFee: remainingFee,
        targetSummary:
          queue.length === 1
            ? `${queue[0].method === 'phone' ? 'Phone' : 'NIN'}: ${queue[0].inputValue}`
            : `${queue.length} Plastic ID Card${queue.length > 1 ? 's' : ''}`,
      });
      setPinModalError(pinFailureInfo.message);
      setPinModalOpen(true);
      return;
    }

    if (stopBulkRef.current) {
      setBulkBanner({
        tone: 'warning',
        message: `Search paused at ${successCount + failCount} of ${queue.length} (${successCount} verified, ${failCount} failed/refunded).`,
      });
    } else if (pausedByError) {
      setBulkBanner({
        tone: 'warning',
        message: pausedByError,
      });
    } else {
      const sheetsReady = Math.max(1, Math.ceil((filledCardCount + successCount) / CARDS_PER_A4_PAGE));
      setBulkBanner({
        tone: failCount > 0 && successCount === 0 ? 'error' : 'success',
        message:
          failCount === 0
            ? `All ${successCount} Premium card(s) verified, auto-cropped at 300 DPI, and arranged on ${sheetsReady} A4 sheet(s)!`
            : `Finished: ${successCount} verified into A4 Plastic ID sheets, ${failCount} failed.`,
      });
    }

    // Automatically move to Next Page (A4 Layout Editor & Print Sheet) once verification returns results
    if (successCount > 0) {
      setActivePage(0);
      setWorkspaceStep('preview');
    } else if (failCount > 0) {
      setShowHiddenQueue(true);
    }
  };

  // Main Search & Verify Button: commits current input (if valid 11 digits) + prompts 4-Digit Transaction PIN modal
  const handleStartSearchAndVerify = async (onlyFailed = false) => {
    if (!consentAccepted) {
      setBulkBanner({
        tone: 'warning',
        message: 'Please confirm data-subject consent before verifying NIN records.',
      });
      return;
    }

    let workingSlots = [...slots];

    if (!onlyFailed && cleanedCurrentInput.length > 0) {
      if (!currentInputIsValid) {
        setBulkBanner({
          tone: 'warning',
          message:
            searchMethod === 'phone'
              ? 'Enter a valid 11-digit Nigerian phone number (e.g. 08012345678 or +2348012345678) before searching.'
              : 'Finish entering the 11-digit NIN number (or clear the box) before searching.',
        });
        inputRef.current?.focus();
        return;
      }
      const trailingSlot = createQueuedSlot(cleanedCurrentInput, searchMethod, workingSlots.length);
      workingSlots = [...workingSlots, trailingSlot];
      setSlots(workingSlots);
      setCurrentInput('');
    }

    const queue = workingSlots.filter((slot) =>
      onlyFailed ? slot.status === 'error' && isSlotPendingVerification(slot) : isSlotPendingVerification(slot)
    );

    if (queue.length === 0) {
      setBulkBanner({
        tone: 'info',
        message: onlyFailed
          ? 'No failed cards waiting to be retried.'
          : 'Enter an 11-digit NIN or Phone Number above (click + to add more), then click Search & Verify.',
      });
      inputRef.current?.focus();
      return;
    }

    const totalFee = queue.reduce((sum, s) => sum + getFeeForMethod(s.method), 0);
    const targetSummary =
      queue.length === 1
        ? `${queue[0].method === 'phone' ? 'Phone' : 'NIN'}: ${queue[0].inputValue}`
        : `${queue.length} Plastic ID Card${queue.length > 1 ? 's' : ''}`;

    setPinModalError(null);
    setPendingBatchAuth({
      onlyFailed,
      workingSlots,
      totalFee,
      targetSummary,
    });
    setPinModalOpen(true);
  };

  const buildAllRenderSlots = (): A4CardRenderSlot[] =>
    verifiedSlots.map((slot, idx) => ({
      slotIndex: idx,
      label: slot.fullName,
      nin: slot.nin,
      artwork: slot.artwork,
      frontZoomOverride: slot.frontZoomOverride,
      backZoomOverride: slot.backZoomOverride,
      flipBackOverride: slot.flipBackOverride,
    }));

  const handleDownloadA4Pdf = async () => {
    if (filledCardCount === 0) return;
    setExportingPdf(true);
    setExportProgress({ current: 1, total: totalPreviewPages });
    try {
      const firstCardName = verifiedSlots[0]?.fullName || verifiedSlots[0]?.nin || 'NIN';
      const batchName =
        filledCardCount > 1 ? `${firstCardName} +${filledCardCount - 1}` : firstCardName;
      const exportFilename = buildBrandedPdfFilename(
        batchName,
        `NIN PLASTIC ID A4${layout.mirrorPrint ? ' MIRRORED' : ''}`
      );
      const exportResult = await exportA4SheetPdfWithBlob(
        buildAllRenderSlots(),
        layout,
        exportFilename,
        (current, total) => setExportProgress({ current, total })
      );
      if (exportResult.blob && exportResult.renderedPages > 0) {
        void uploadA4SheetPdfToFirebaseStorage({
          userId: userId || 'guest_user',
          pdfBlob: exportResult.blob,
          fileName: exportFilename,
          cardCount: filledCardCount,
          pageCount: exportResult.renderedPages,
        });
      }
      setBulkBanner({
        tone: 'success',
        message: `Downloaded 300-DPI ${layout.mirrorPrint ? 'MIRRORED ' : ''}multi-page A4 PDF (${exportResult.renderedPages} page${exportResult.renderedPages > 1 ? 's' : ''}, ${filledCardCount} CR80 card${filledCardCount > 1 ? 's' : ''}, 210mm × 297mm) ready for PVC cutting & lamination.`,
      });
    } catch {
      setBulkBanner({
        tone: 'error',
        message: 'Could not generate the 300-DPI A4 PDF. Please try again.',
      });
    } finally {
      setExportingPdf(false);
      setExportProgress(null);
    }
  };

  const handlePrintA4Sheet = async () => {
    if (filledCardCount === 0) return;
    setPrintingSheet(true);
    setExportProgress({ current: 1, total: totalPreviewPages });
    try {
      await printA4SheetPages(buildAllRenderSlots(), layout, (current, total) =>
        setExportProgress({ current, total })
      );
    } catch {
      setBulkBanner({
        tone: 'error',
        message: 'Unable to open A4 print dialog right now.',
      });
    } finally {
      setPrintingSheet(false);
      setExportProgress(null);
    }
  };

  const slotRectsMm = useMemo(() => computeA4SlotRectsMm(layout), [layout]);
  const progressPct =
    bulkProgress.total > 0 ? Math.min(100, Math.round((bulkProgress.processed / bulkProgress.total) * 100)) : 0;

  return (
    <div className="space-y-4">
      {/* Top Compact Status & Step Bar */}
      <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-300 text-xs font-extrabold">
            <IdCard className="w-3.5 h-3.5" />
            <span>Plastic ID Card (Bulk A4) · Premium Only</span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/30 text-amber-200 text-xs font-extrabold tabular-nums">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {searchMethod === 'phone'
                ? `By Phone: ₦${phoneUnitFee.toLocaleString()} / Card · 1 A4 (5) = ₦${(phoneUnitFee * CARDS_PER_A4_PAGE).toLocaleString()}`
                : `By NIN: ₦${premiumUnitFee.toLocaleString()} / Card · By Phone: ₦${phoneUnitFee.toLocaleString()}`}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 text-sky-200 text-[11px] font-bold tabular-nums">
            <Wallet className="w-3.5 h-3.5 text-sky-400" />
            <span>Wallet: ₦{walletBalance.toLocaleString()}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 text-slate-300 text-[11px] font-semibold tabular-nums">
            <span>API Quota: {rateLimit.remaining}/{rateLimit.limit}/hr</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filledCardCount > 0 && workspaceStep === 'search' && (
            <button
              type="button"
              onClick={() => setWorkspaceStep('preview')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs transition cursor-pointer shadow-sm"
            >
              <span>Next Page: A4 Sheet ({filledCardCount} Ready)</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}

          {filledCardCount > 0 && workspaceStep === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setWorkspaceStep('search')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-slate-100 font-extrabold text-xs transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4 text-sky-400" />
                <span>Back to Search / Add More</span>
              </button>

              <button
                type="button"
                onClick={() => setLayout((l) => ({ ...l, mirrorPrint: !l.mirrorPrint }))}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border font-extrabold text-xs transition cursor-pointer ${
                  layout.mirrorPrint
                    ? 'bg-amber-400 hover:bg-amber-300 border-amber-300 text-slate-950 shadow-sm'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-200'
                }`}
                title="Mirror A4 sheet horizontally for PVC heat transfer / sublimation"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
                <span>Mirror A4: {layout.mirrorPrint ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                disabled={exportingPdf || printingSheet}
                onClick={() => void handleDownloadA4Pdf()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-extrabold text-xs transition cursor-pointer shadow-sm"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {exportingPdf && exportProgress
                    ? `Exporting Page ${exportProgress.current}/${exportProgress.total}…`
                    : layout.mirrorPrint
                      ? `Download Mirrored A4 PDF (${totalPreviewPages}p)`
                      : `Download All A4 Pages (PDF · ${totalPreviewPages}p)`}
                </span>
              </button>

              <button
                type="button"
                disabled={printingSheet || exportingPdf}
                onClick={() => void handlePrintA4Sheet()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 disabled:opacity-45 border border-indigo-400/35 text-indigo-200 font-bold text-xs transition cursor-pointer"
              >
                {printingSheet ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5" />
                )}
                <span>{printingSheet ? 'Preparing Print…' : layout.mirrorPrint ? 'Print Mirrored A4' : 'Print A4'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live Bulk Processing Progress Bar */}
      {bulkProgress.active && (
        <div className="rounded-2xl bg-[#0D1629] border border-sky-400/35 p-3.5 sm:p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-extrabold text-white">
              <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
              <span>
                Processing {Math.min(bulkProgress.processed + 1, bulkProgress.total)} of {bulkProgress.total}…
              </span>
              {bulkProgress.currentTarget && (
                <span className="font-mono text-sky-300 font-bold">({bulkProgress.currentTarget})</span>
              )}
            </div>
            <div className="flex items-center gap-3 text-[11px] font-bold tabular-nums">
              <span className="text-emerald-300">{bulkProgress.succeeded} Verified</span>
              {bulkProgress.failed > 0 && (
                <span className="text-rose-300">{bulkProgress.failed} Failed</span>
              )}
              <span className="text-sky-300 font-mono">{progressPct}%</span>
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-[#070D1B] border border-white/10 overflow-hidden">
            <div
              style={{ width: `${progressPct}%` }}
              className="h-full bg-gradient-to-r from-sky-400 to-emerald-400 transition-all duration-300"
            />
          </div>

          {bulkProgress.retryNote && (
            <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-200">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>{bulkProgress.retryNote}</span>
            </div>
          )}
        </div>
      )}

      {/* Feedback Banner */}
      {bulkBanner && (
        <div
          className={`rounded-xl px-3.5 py-2.5 border text-xs font-semibold flex items-start justify-between gap-3 ${
            bulkBanner.tone === 'success'
              ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
              : bulkBanner.tone === 'warning'
                ? 'bg-amber-500/12 border-amber-400/30 text-amber-200'
                : bulkBanner.tone === 'error'
                  ? 'bg-rose-500/12 border-rose-400/30 text-rose-200'
                  : 'bg-sky-500/12 border-sky-400/30 text-sky-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {bulkBanner.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{bulkBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setBulkBanner(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Transaction PIN authorization is handled via the 3XHUB TransactionPinModal */}

      {/* ===================================================================== */}
      {/* PAGE 1: SINGLE CLEAN SEARCH BOX + HIDDEN "+" QUEUE + QUANTITY & PRICE */}
      {/* ===================================================================== */}
      {workspaceStep === 'search' || filledCardCount === 0 ? (
        <div className="max-w-2xl mx-auto space-y-4">
          <div className="rounded-2xl bg-[#070D1B] border border-white/12 p-4 sm:p-6 space-y-5 shadow-[0_12px_36px_rgba(2,6,23,0.45)]">
            {/* Search Mode Selector: By NIN or By Phone (Premium Only) */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="inline-flex rounded-xl bg-[#0D1629] p-1 border border-white/12">
                <button
                  type="button"
                  onClick={() => {
                    setSearchMethod('nin');
                    setBatchPasteMethod('nin');
                    inputRef.current?.focus();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    searchMethod === 'nin'
                      ? 'bg-sky-400 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <IdCard className="w-3.5 h-3.5" />
                  <span>Search by NIN (₦{premiumUnitFee})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSearchMethod('phone');
                    setBatchPasteMethod('phone');
                    inputRef.current?.focus();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    searchMethod === 'phone'
                      ? 'bg-sky-400 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Search by Phone (₦{phoneUnitFee})</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBatchPasteMethod(searchMethod);
                    setShowBatchPaste((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-indigo-200 font-bold text-[11px] cursor-pointer"
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                  <span>Paste List</span>
                </button>
                <button
                  type="button"
                  onClick={() => openHistoryModal('__new__')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-300 font-bold text-[11px] cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>History (₦0)</span>
                </button>
              </div>
            </div>

            {/* ONE SINGLE SEARCH INPUT BOX + "+" ADD BUTTON */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-300">
                {searchMethod === 'phone'
                  ? 'Enter 11-Digit Phone Number (press + to add more before searching)'
                  : 'Enter 11-Digit NIN Number (press + to add more before searching)'}
              </label>

              <div className="flex items-stretch gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    ref={inputRef}
                    type="text"
                    inputMode={searchMethod === 'phone' ? 'tel' : 'numeric'}
                    maxLength={searchMethod === 'phone' ? 18 : 11}
                    disabled={runningBulk}
                    value={currentInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCurrentInput(
                        searchMethod === 'phone'
                          ? raw.replace(/[^\d+\-\s()]/g, '').slice(0, 18)
                          : raw.replace(/\D/g, '').slice(0, 11)
                      );
                      if (bulkBanner?.tone === 'warning') setBulkBanner(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCurrentToHiddenQueue();
                      }
                    }}
                    placeholder={
                      searchMethod === 'phone'
                        ? 'e.g. 08012345678 or +2348012345678'
                        : 'e.g. 72838167644'
                    }
                    className="w-full h-12 px-4 pr-14 rounded-xl bg-[#0D1629] border border-white/15 focus:border-sky-400 text-base font-mono font-bold text-white placeholder:text-slate-500 outline-none transition"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400 tabular-nums">
                    {cleanedCurrentInput.length}/11
                  </span>
                </div>

                {/* "+" Add Button: hides the added number into the queue and resets the single box */}
                <button
                  type="button"
                  disabled={runningBulk || !currentInputIsValid}
                  onClick={handleAddCurrentToHiddenQueue}
                  title="Add this number to your batch and enter another"
                  className="inline-flex items-center justify-center gap-1.5 px-4 sm:px-5 h-12 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 font-extrabold text-sm transition cursor-pointer shrink-0 shadow-sm"
                >
                  <Plus className="w-5 h-5 stroke-[2.6]" />
                  <span className="hidden sm:inline">Add</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Each time you click <strong className="text-sky-300">+</strong>, the number is saved quietly into your batch and the box clears for the next one. Click <strong className="text-emerald-300">Search &amp; Verify</strong> when finished.
              </p>
            </div>

            {/* LIVE QUANTITY & TOTAL PRICE COUNTER */}
            <div className="rounded-xl bg-[#0D1629] border border-white/10 p-3.5 sm:p-4 grid grid-cols-3 gap-3 text-center">
              <div className="space-y-0.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Quantity
                </div>
                <div className="text-lg sm:text-xl font-black text-white tabular-nums">
                  {liveQuantity}
                  <span className="text-xs font-semibold text-slate-400 ml-1">
                    {liveQuantity === 1 ? 'Card' : 'Cards'}
                  </span>
                </div>
              </div>

              <div className="space-y-0.5 border-x border-white/10">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  A4 Sheets (5/Page)
                </div>
                <div className="text-lg sm:text-xl font-black text-sky-300 tabular-nums">
                  {liveQuantity > 0 ? Math.ceil(liveQuantity / CARDS_PER_A4_PAGE) : 0}
                  <span className="text-xs font-semibold text-slate-400 ml-1">
                    {Math.ceil(liveQuantity / CARDS_PER_A4_PAGE) === 1 ? 'Page' : 'Pages'}
                  </span>
                </div>
              </div>

              <div className="space-y-0.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Total Price
                </div>
                <div className="text-lg sm:text-xl font-black text-emerald-400 tabular-nums">
                  ₦{liveTotalPrice.toLocaleString()}
                </div>
              </div>
            </div>

            {/* Hidden Queue Compact Summary (collapsed by default so entries stay hidden as requested) */}
            {pendingSlots.length > 0 && (
              <div className="rounded-xl bg-[#0D1629]/80 border border-white/10 px-3.5 py-2.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-200 font-bold">
                    <Layers className="w-3.5 h-3.5 text-sky-400" />
                    <span>
                      {pendingSlots.length} number{pendingSlots.length > 1 ? 's' : ''} added &amp; ready
                      {failedSlots.length > 0 ? ` (${failedSlots.length} failed)` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowHiddenQueue((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300 hover:text-sky-200 cursor-pointer"
                    >
                      <span>{showHiddenQueue ? 'Hide List' : 'View / Edit'}</span>
                      {showHiddenQueue ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={runningBulk}
                      onClick={handleClearPendingQueue}
                      className="text-[11px] font-bold text-rose-300 hover:text-rose-200 disabled:opacity-40 cursor-pointer"
                    >
                      Clear All
                    </button>
                  </div>
                </div>

                {showHiddenQueue && (
                  <div className="max-h-56 overflow-y-auto space-y-1.5 pt-2 border-t border-white/10">
                    {pendingSlots.map((item, idx) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#070D1B] border border-white/8 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-mono text-slate-400 w-6">#{idx + 1}</span>
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-bold uppercase">
                            {item.method}
                          </span>
                          <span className="font-mono font-bold text-white truncate">
                            {item.inputValue}
                          </span>
                          {item.errorMessage && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-400 truncate">
                              <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                              <span className="truncate">{item.errorMessage}</span>
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={runningBulk}
                          onClick={() => handleRemoveSlot(item.id)}
                          className="p-1 text-rose-300 hover:text-rose-200 disabled:opacity-40 cursor-pointer shrink-0"
                          title="Remove from batch"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Optional Bulk Paste Drawer (100+ cards at once) */}
            {showBatchPaste && (
              <div className="rounded-xl bg-[#0D1629] border border-sky-400/30 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-sky-300">
                    Paste Multiple 11-Digit {batchPasteMethod === 'phone' ? 'Phone Numbers' : 'NINs'} (100+ Supported)
                  </p>
                  <div className="inline-flex rounded-lg bg-[#070D1B] p-0.5 border border-white/10">
                    <button
                      type="button"
                      onClick={() => setBatchPasteMethod('nin')}
                      className={`px-2.5 py-1 rounded text-[10px] font-extrabold cursor-pointer ${
                        batchPasteMethod === 'nin' ? 'bg-sky-400 text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      By NIN
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchPasteMethod('phone')}
                      className={`px-2.5 py-1 rounded text-[10px] font-extrabold cursor-pointer ${
                        batchPasteMethod === 'phone' ? 'bg-sky-400 text-slate-950' : 'text-slate-300'
                      }`}
                    >
                      By Phone
                    </button>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={batchPasteText}
                  onChange={(e) => setBatchPasteText(e.target.value)}
                  placeholder={
                    batchPasteMethod === 'phone'
                      ? '08031234567\n08097654321\n07011223344'
                      : '72838167644\n12345678901\n98765432109'
                  }
                  className="w-full rounded-xl bg-[#070D1B] border border-white/12 px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 outline-none focus:border-sky-400"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deduplicatePaste}
                      onChange={(e) => setDeduplicatePaste(e.target.checked)}
                      className="w-3.5 h-3.5 rounded accent-sky-400 cursor-pointer"
                    />
                    <span>
                      Remove duplicates
                      {parsedPasteEntries.length > 0
                        ? ` (${parsedPasteEntries.length} valid · ₦${(parsedPasteEntries.length * (batchPasteMethod === 'phone' ? phoneUnitFee : premiumUnitFee)).toLocaleString()})`
                        : ''}
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowBatchPaste(false)}
                      className="px-2.5 py-1 text-xs text-slate-400 hover:text-white cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={parsedPasteEntries.length === 0}
                      onClick={handleApplyBatchPaste}
                      className="px-3.5 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-45 text-slate-950 font-extrabold text-xs cursor-pointer"
                    >
                      Add {parsedPasteEntries.length} to Batch
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Insufficient Balance Warning */}
            {liveTotalPrice > walletBalance && liveQuantity > 0 && (
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/12 border border-amber-400/30 text-xs text-amber-200">
                <span>
                  Total price (₦{liveTotalPrice.toLocaleString()}) exceeds wallet balance (₦
                  {walletBalance.toLocaleString()}).
                </span>
                <button
                  type="button"
                  onClick={onOpenFundWallet}
                  className="px-3 py-1 rounded-lg bg-amber-400 text-slate-950 font-extrabold shrink-0 cursor-pointer"
                >
                  Fund Wallet
                </button>
              </div>
            )}

            {/* Consent + Primary Search & Verify Button */}
            <div className="pt-2 border-t border-white/[0.08] space-y-3">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="w-4 h-4 rounded accent-sky-400 cursor-pointer"
                />
                <span>Data-subject consent obtained (Premium Slip)</span>
              </label>

              <div className="flex flex-col sm:flex-row gap-2.5">
                {runningBulk ? (
                  <button
                    type="button"
                    onClick={() => {
                      stopBulkRef.current = true;
                    }}
                    className="flex-1 h-12 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 transition cursor-pointer"
                  >
                    <PauseCircle className="w-5 h-5" />
                    <span>Pause Verification</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={liveQuantity === 0}
                    onClick={() => void handleStartSearchAndVerify(false)}
                    className="flex-1 h-12 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 transition cursor-pointer shadow-md"
                  >
                    <Search className="w-4 h-4" />
                    <span>
                      {liveQuantity > 0
                        ? `Search & Verify (${liveQuantity} ${liveQuantity === 1 ? 'Card' : 'Cards'} · ₦${liveTotalPrice.toLocaleString()})`
                        : 'Search & Verify'}
                    </span>
                  </button>
                )}

                {!runningBulk && failedSlots.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleStartSearchAndVerify(true)}
                    className="sm:w-auto px-4 h-12 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-200 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Retry Failed ({failedSlots.length})</span>
                  </button>
                )}
              </div>

              {filledCardCount > 0 && (
                <button
                  type="button"
                  onClick={() => setWorkspaceStep('preview')}
                  className="w-full py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <span>
                    Open Next Page: View {filledCardCount} Verified Card{filledCardCount > 1 ? 's' : ''} on A4 Sheet ({liveSheetsEstimate}p)
                  </span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ============================================================================ */
        /* NEXT PAGE (SHOWN ONLY AFTER VERIFICATION RETURNS RESULT): A4 EDITOR & SHEET */
        /* ============================================================================ */
        <div className="space-y-3">
          {/* Page Navigation Strip */}
          <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safeActivePage === 0}
                onClick={() => setActivePage((p) => Math.max(0, p - 1))}
                title="Previous A4 Page"
                className="p-1.5 rounded-lg bg-[#0D1629] hover:bg-white/10 disabled:opacity-35 border border-white/10 text-slate-200 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <select
                aria-label="Select A4 Preview Page"
                value={safeActivePage}
                onChange={(e) => setActivePage(Number(e.target.value))}
                className="px-3 py-1.5 rounded-lg bg-[#0D1629] border border-sky-400/35 text-xs font-extrabold text-sky-200 outline-none cursor-pointer"
              >
                {Array.from({ length: totalPreviewPages }, (_, pageIdx) => {
                  const startNum = pageIdx * CARDS_PER_A4_PAGE + 1;
                  const endNum = Math.min(filledCardCount, (pageIdx + 1) * CARDS_PER_A4_PAGE);
                  return (
                    <option key={pageIdx} value={pageIdx} className="bg-[#0D1629] text-white">
                      A4 Page {pageIdx + 1} of {totalPreviewPages} (Cards {startNum}–{endNum})
                    </option>
                  );
                })}
              </select>

              <button
                type="button"
                disabled={safeActivePage >= totalPreviewPages - 1}
                onClick={() => setActivePage((p) => Math.min(totalPreviewPages - 1, p + 1))}
                title="Next A4 Page"
                className="p-1.5 rounded-lg bg-[#0D1629] hover:bg-white/10 disabled:opacity-35 border border-white/10 text-slate-200 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 font-semibold">
              <span className="text-emerald-300 font-extrabold">
                {filledCardCount} Verified Card{filledCardCount > 1 ? 's' : ''}
              </span>
              <span>·</span>
              <span>
                {totalPreviewPages} A4 Page{totalPreviewPages > 1 ? 's' : ''} (5 Cards / Page)
              </span>
            </div>
          </div>

          <div className="grid xl:grid-cols-12 gap-4 items-start">
            {/* LEFT (5/12): Verified Cards on Active A4 Page (Reorder / Flip / Zoom / Replace / Remove) */}
            <div className="xl:col-span-5 space-y-2.5">
              {previewPageSlots.map((slot, localIdx) => {
                const verifiedIdx = safeActivePage * CARDS_PER_A4_PAGE + localIdx;
                const cardNum = verifiedIdx + 1;
                const isSelected = selectedSlotId === slot.id;

                return (
                  <div
                    key={slot.id}
                    onClick={() => setSelectedSlotId(slot.id)}
                    className={`rounded-2xl p-3 border transition ${
                      isSelected
                        ? 'bg-[#0E1C36] border-emerald-400/60'
                        : 'bg-[#070D1B] border-emerald-400/25 hover:border-emerald-400/45'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center justify-center shrink-0 tabular-nums">
                          {cardNum}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-white truncate">
                            {slot.fullName || `Card #${cardNum}`}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate font-mono">
                            {slot.nin || slot.inputValue} · 300 DPI CR80
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={verifiedIdx === 0}
                          onClick={() => handleMoveVerifiedSlot(verifiedIdx, -1)}
                          title="Move card up"
                          className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 text-slate-300 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={verifiedIdx === verifiedSlots.length - 1}
                          onClick={() => handleMoveVerifiedSlot(verifiedIdx, 1)}
                          title="Move card down"
                          className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 text-slate-300 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSlot(slot.id)}
                          title="Remove card"
                          className="p-1.5 rounded-lg bg-rose-500/12 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {slot.artwork && (
                      <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="rounded-lg overflow-hidden border border-white/15 bg-white aspect-[85.6/53.98]">
                            <img
                              src={slot.artwork.frontDataUrl}
                              alt={`Card ${cardNum} Front`}
                              className="w-full h-full object-contain"
                            />
                          </div>
                          <div className="rounded-lg overflow-hidden border border-white/15 bg-white aspect-[85.6/53.98]">
                            <img
                              src={
                                (slot.flipBackOverride ?? layout.autoFlipBack180)
                                  ? slot.artwork.backUprightDataUrl
                                  : slot.artwork.backRawDataUrl
                              }
                              alt={`Card ${cardNum} Back`}
                              className="w-full h-full object-contain"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                updateSlot(slot.id, (prev) => ({
                                  ...prev,
                                  flipBackOverride: !(prev.flipBackOverride ?? layout.autoFlipBack180),
                                }))
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-slate-200 cursor-pointer"
                            >
                              <RotateCw className="w-3 h-3 text-sky-300" />
                              <span>Flip Back 180°</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openHistoryModal(slot.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-emerald-300 cursor-pointer"
                            >
                              <ArrowLeftRight className="w-3 h-3" />
                              <span>Replace</span>
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                            <span>Zoom</span>
                            <input
                              type="range"
                              min={0.9}
                              max={1.15}
                              step={0.01}
                              value={slot.frontZoomOverride ?? 1}
                              onChange={(e) => {
                                const z = Number(e.target.value);
                                updateSlot(slot.id, (prev) => ({
                                  ...prev,
                                  frontZoomOverride: z,
                                  backZoomOverride: z,
                                }));
                              }}
                              className="w-16 accent-sky-400 cursor-pointer"
                            />
                            <span className="font-mono text-slate-200 w-8">
                              {Math.round((slot.frontZoomOverride ?? 1) * 100)}%
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => setWorkspaceStep('search')}
                className="w-full py-2.5 rounded-xl border border-dashed border-sky-400/40 bg-sky-500/8 hover:bg-sky-500/15 text-sky-300 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add More NIN / Phone Cards</span>
              </button>
            </div>

            {/* RIGHT (7/12): In-Page A4 Layout Editor + Live A4 Print Sheet Preview */}
            <div className="xl:col-span-7 space-y-3">
              {/* Interactive Layout Controls Panel */}
              <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-extrabold text-slate-100">
                      In-Page A4 Layout Editor (210mm × 297mm · 5× CR80 {CR80_WIDTH_MM}×{CR80_HEIGHT_MM}mm)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowFullScalePreview(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-bold text-[11px] cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>100% Print Scale</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayout({ ...DEFAULT_A4_LAYOUT })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 font-bold text-[11px] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowLayoutControls((v) => !v)}
                      className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 font-bold text-[11px] cursor-pointer"
                    >
                      {showLayoutControls ? 'Hide Controls' : 'Show Controls'}
                    </button>
                  </div>
                </div>

                {showLayoutControls && (
                  <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setLayout((prev) => ({ ...prev, showCutMarks: !prev.showCutMarks }))}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                          layout.showCutMarks
                            ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                            : 'bg-[#0D1629] border-white/10 text-slate-400'
                        }`}
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Cut Marks: {layout.showCutMarks ? 'ON' : 'OFF'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setLayout((prev) => ({ ...prev, mirrorPrint: !prev.mirrorPrint }))}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                          layout.mirrorPrint
                            ? 'bg-amber-400/25 border-amber-400/50 text-amber-200'
                            : 'bg-[#0D1629] border-white/10 text-slate-400'
                        }`}
                      >
                        <FlipHorizontal2 className="w-3.5 h-3.5" />
                        <span>Mirror Print (PVC Sublimation): {layout.mirrorPrint ? 'ON' : 'OFF'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setLayout((prev) => ({ ...prev, autoFlipBack180: !prev.autoFlipBack180 }))
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition cursor-pointer ${
                          layout.autoFlipBack180
                            ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                            : 'bg-[#0D1629] border-white/10 text-slate-400'
                        }`}
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span>Auto-Flip Folded Back 180°: {layout.autoFlipBack180 ? 'ON' : 'OFF'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span>X Nudge</span>
                          <span className="font-mono text-sky-300">{layout.offsetXMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={-10}
                          max={10}
                          step={0.5}
                          value={layout.offsetXMm}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, offsetXMm: Number(e.target.value) }))
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span>Y Nudge</span>
                          <span className="font-mono text-sky-300">{layout.offsetYMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={-10}
                          max={10}
                          step={0.5}
                          value={layout.offsetYMm}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, offsetYMm: Number(e.target.value) }))
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span>Col Gap</span>
                          <span className="font-mono text-sky-300">{layout.horizontalGapMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={2}
                          max={16}
                          step={0.2}
                          value={layout.horizontalGapMm}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, horizontalGapMm: Number(e.target.value) }))
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span>Row Gap</span>
                          <span className="font-mono text-sky-300">{layout.verticalGapMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={5.5}
                          step={0.2}
                          value={layout.verticalGapMm}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, verticalGapMm: Number(e.target.value) }))
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span className="inline-flex items-center gap-1">
                            <ZoomIn className="w-3 h-3 text-emerald-400" />
                            Front Fit
                          </span>
                          <span className="font-mono text-emerald-300">
                            {Math.round(layout.frontZoom * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.85}
                          max={1.25}
                          step={0.01}
                          value={layout.frontZoom}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, frontZoom: Number(e.target.value) }))
                          }
                          className="w-full accent-emerald-400 cursor-pointer"
                        />
                      </div>

                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span className="inline-flex items-center gap-1">
                            <ZoomIn className="w-3 h-3 text-indigo-400" />
                            Back Fit
                          </span>
                          <span className="font-mono text-indigo-300">
                            {Math.round(layout.backZoom * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.85}
                          max={1.25}
                          step={0.01}
                          value={layout.backZoom}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, backZoom: Number(e.target.value) }))
                          }
                          className="w-full accent-indigo-400 cursor-pointer"
                        />
                      </div>

                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span>Front Crop Y</span>
                          <span className="font-mono text-slate-200">{layout.frontCropY}%</span>
                        </div>
                        <input
                          type="range"
                          min={-8}
                          max={8}
                          step={0.5}
                          value={layout.frontCropY}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, frontCropY: Number(e.target.value) }))
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                        <div className="flex justify-between font-bold text-slate-300 mb-1">
                          <span>Back Crop Y</span>
                          <span className="font-mono text-slate-200">{layout.backCropY}%</span>
                        </div>
                        <input
                          type="range"
                          min={-8}
                          max={8}
                          step={0.5}
                          value={layout.backCropY}
                          onChange={(e) =>
                            setLayout((prev) => ({ ...prev, backCropY: Number(e.target.value) }))
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>
                    </div>

                    {/* Print Color, Contrast & Brightness / Darkness Controls */}
                    <div className="pt-2 border-t border-white/10 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-emerald-300">
                          Color, Contrast &amp; Brightness (Dark / Bright)
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { label: 'Original', b: 100, c: 100, s: 100 },
                            { label: 'Vivid Color', b: 100, c: 118, s: 132 },
                            { label: 'Darker / Bold', b: 86, c: 128, s: 116 },
                            { label: 'Brighter', b: 114, c: 112, s: 110 },
                          ].map((preset) => {
                            const isActive =
                              layout.brightness === preset.b &&
                              layout.contrast === preset.c &&
                              layout.saturation === preset.s;
                            return (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() =>
                                  setLayout((prev) => ({
                                    ...prev,
                                    brightness: preset.b,
                                    contrast: preset.c,
                                    saturation: preset.s,
                                  }))
                                }
                                className={`px-2 py-1 rounded-lg text-[10px] font-extrabold border cursor-pointer transition ${
                                  isActive
                                    ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                                    : 'bg-[#0D1629] hover:bg-white/[0.08] border-white/10 text-slate-300'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                        <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                          <div className="flex justify-between font-bold text-slate-300 mb-1">
                            <span>Contrast</span>
                            <span className="font-mono text-amber-300">{layout.contrast}%</span>
                          </div>
                          <input
                            type="range"
                            min={50}
                            max={180}
                            step={2}
                            value={layout.contrast}
                            onChange={(e) =>
                              setLayout((prev) => ({ ...prev, contrast: Number(e.target.value) }))
                            }
                            className="w-full accent-amber-400 cursor-pointer"
                          />
                        </div>

                        <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                          <div className="flex justify-between font-bold text-slate-300 mb-1">
                            <span>Color / Saturation</span>
                            <span className="font-mono text-emerald-300">{layout.saturation}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={200}
                            step={2}
                            value={layout.saturation}
                            onChange={(e) =>
                              setLayout((prev) => ({ ...prev, saturation: Number(e.target.value) }))
                            }
                            className="w-full accent-emerald-400 cursor-pointer"
                          />
                        </div>

                        <div className="bg-[#0D1629] rounded-xl p-2.5 border border-white/[0.08]">
                          <div className="flex justify-between font-bold text-slate-300 mb-1">
                            <span>Dark ← Bright</span>
                            <span className="font-mono text-sky-300">{layout.brightness}%</span>
                          </div>
                          <input
                            type="range"
                            min={50}
                            max={150}
                            step={2}
                            value={layout.brightness}
                            onChange={(e) =>
                              setLayout((prev) => ({ ...prev, brightness: Number(e.target.value) }))
                            }
                            className="w-full accent-sky-400 cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Live A4 Portrait Print Sheet Preview */}
              <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-[11px] text-slate-400">
                  <div className="flex items-center gap-2 font-semibold">
                    <span className="text-slate-200 font-bold">
                      A4 Print Sheet Preview · Page {safeActivePage + 1} of {totalPreviewPages}
                    </span>
                    <span>•</span>
                    <span>Left = Front ({CR80_WIDTH_MM}×{CR80_HEIGHT_MM}mm)</span>
                    <span>•</span>
                    <span>Right = Back</span>
                  </div>
                  {layout.mirrorPrint && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-400/40 text-amber-200 font-extrabold text-[10px]">
                      MIRRORED FOR PVC HEAT TRANSFER
                    </span>
                  )}
                </div>

                <div className="relative mx-auto w-full max-w-[560px] aspect-[210/297] rounded-xl overflow-hidden shadow-[0_14px_40px_rgba(2,6,23,0.75)] ring-1 ring-white/15 bg-white">
                  <canvas ref={previewCanvasRef} className="w-full h-full block" />

                  {slotRectsMm.map((rect, rowIdx) => {
                    const slot = previewPageSlots[rowIdx];
                    const topPct = (rect.front.y / A4_HEIGHT_MM) * 100;
                    const heightPct = (rect.front.h / A4_HEIGHT_MM) * 100;
                    const leftPct = (rect.front.x / A4_WIDTH_MM) * 100;
                    const widthPct = ((rect.back.x + rect.back.w - rect.front.x) / A4_WIDTH_MM) * 100;

                    if (slot?.artwork) {
                      return (
                        <button
                          key={slot.id}
                          type="button"
                          onClick={() => setSelectedSlotId(slot.id)}
                          style={{
                            top: `${topPct}%`,
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            height: `${heightPct}%`,
                          }}
                          title={`Select Card ${safeActivePage * CARDS_PER_A4_PAGE + rowIdx + 1}`}
                          className={`absolute rounded transition cursor-pointer ${
                            selectedSlotId === slot.id
                              ? 'ring-2 ring-sky-400/90 bg-sky-400/[0.04]'
                              : 'hover:ring-2 hover:ring-sky-400/60'
                          }`}
                        />
                      );
                    }

                    return (
                      <div
                        key={`empty_${rowIdx}`}
                        style={{
                          top: `${topPct}%`,
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                        className="absolute flex items-center justify-center bg-slate-900/5 hover:bg-sky-500/12 transition"
                      >
                        <button
                          type="button"
                          onClick={() => openHistoryModal('__new__')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900/90 hover:bg-sky-500 text-white hover:text-slate-950 font-extrabold text-[10px] sm:text-[11px] shadow-md transition cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Insert History (₦0)</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* History Picker Modal */}
      {historyModalSlotId && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          onClick={() => setHistoryModalSlotId(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[85vh] rounded-3xl bg-[#0D1629] border border-white/15 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-white">
                  Insert Verified Premium Slip from History (₦0 · Free)
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Select any previously verified 3X Hub NIN slip to extract Front &amp; Back at 300 DPI without re-charging.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalSlotId(null)}
                className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-white/10 flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void fetchHistoryRecords(historyQuery);
                  }}
                  placeholder="Search by full name, NIN, phone number, or reference..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#070D1B] border border-white/12 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                />
              </div>
              <button
                type="button"
                onClick={() => void fetchHistoryRecords(historyQuery)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
                <span>Search</span>
              </button>
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-2">
              {historyError && (
                <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/30 text-xs text-rose-200">
                  {historyError}
                </div>
              )}

              {historyLoading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                  <span>Loading verified 3X Hub NIN records…</span>
                </div>
              ) : historyRecords.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 space-y-1">
                  <p className="font-bold text-slate-200">No matching verified NIN slips found in History.</p>
                  <p>Verify a NIN or Phone via 3X Hub Premium to populate your sheet and history.</p>
                </div>
              ) : (
                historyRecords.map((rec) => {
                  const hasPdf = Boolean(rec.officialPdfBase64 || rec.hasOfficialPdf);
                  const locked = Boolean(rec.requiresPaymentToDownload);
                  return (
                    <div
                      key={rec.id}
                      className="rounded-xl bg-[#070D1B] border border-white/10 hover:border-sky-400/40 p-3 flex items-center justify-between gap-3 transition"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {rec.biodata?.photo ? (
                          <img
                            src={rec.biodata.photo}
                            alt={rec.biodata?.fullName || 'NIN Photo'}
                            className="w-10 h-12 rounded-lg object-cover border border-white/15 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-12 rounded-lg bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300 shrink-0">
                            <IdCard className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-white truncate uppercase">
                            {rec.biodata?.fullName || rec.maskedValue}
                          </div>
                          <div className="text-[11px] font-mono text-sky-300 truncate">
                            {rec.biodata?.nin || rec.maskedValue}
                            {rec.biodata?.dateOfBirth ? ` · DOB: ${rec.biodata.dateOfBirth}` : ''}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {rec.slipLabel} · {rec.verifiedAt} · #{rec.reference}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={!hasPdf || locked}
                        onClick={() => void handleInsertHistoryRecord(rec)}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 text-slate-950 font-extrabold text-xs shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{locked ? 'Expired (>7d)' : hasPdf ? 'Add to Sheet' : 'No PDF'}</span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* 100% Print Scale Preview Modal */}
      {showFullScalePreview && filledCardCount > 0 && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex flex-col overflow-hidden"
          onClick={() => setShowFullScalePreview(false)}
        >
          <div
            className="px-4 py-3 bg-[#0D1629] border-b border-white/10 flex flex-wrap items-center justify-between gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 text-xs text-slate-200 font-bold">
              <IdCard className="w-4 h-4 text-sky-400" />
              <span>
                100% Physical Print Scale Preview — A4 (210mm × 297mm) · CR80 (85.6mm × 53.98mm) · Page{' '}
                {safeActivePage + 1}/{totalPreviewPages}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={exportingPdf}
                onClick={() => void handleDownloadA4Pdf()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download All A4 Pages (PDF)</span>
              </button>
              <button
                type="button"
                disabled={printingSheet}
                onClick={() => void handlePrintA4Sheet()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-45 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print A4</span>
              </button>
              <button
                type="button"
                onClick={() => setShowFullScalePreview(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 overflow-auto p-6 flex justify-center items-start"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{ width: '210mm', height: '297mm' }}
              className="bg-white shadow-2xl ring-2 ring-sky-400/40 shrink-0"
            >
              <canvas ref={fullScaleCanvasRef} className="w-full h-full block" />
            </div>
          </div>
        </div>
      )}
      <TransactionPinModal
        isOpen={pinModalOpen}
        onClose={() => {
          if (runningBulk) return;
          setPinModalOpen(false);
          setPinModalError(null);
          setPendingBatchAuth(null);
        }}
        mode="authorize"
        hasTransactionPin={localHasPin}
        onPinUpdated={() => {
          setLocalHasPin(true);
          onPinUpdated?.();
        }}
        serviceLabel="Plastic ID Card (Bulk A4 · Premium)"
        targetSummary={pendingBatchAuth?.targetSummary}
        amountFee={pendingBatchAuth?.totalFee}
        submitting={runningBulk}
        externalError={pinModalError}
        onClearExternalError={() => setPinModalError(null)}
        onConfirmPin={(enteredPin) => {
          const batch = pendingBatchAuth;
          setPinModalOpen(false);
          setPinModalError(null);
          if (batch) {
            void executeSearchAndVerify(batch.onlyFailed, batch.workingSlots, enteredPin);
          }
        }}
      />
    </div>
  );
};

export default BulkNinA4SheetPanel;
