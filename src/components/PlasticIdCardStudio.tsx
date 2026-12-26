import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FlipHorizontal2,
  IdCard,
  ImagePlus,
  Loader2,
  Maximize2,
  Plus,
  Printer,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  A4CardRenderSlot,
  A4LayoutSettings,
  CARDS_PER_A4_PAGE,
  CR80_HEIGHT_MM,
  CR80_WIDTH_MM,
  DEFAULT_A4_LAYOUT,
  ExtractedCardArtwork,
  exportA4SheetPdfWithBlob,
  extractFrontBackFromImageDataUrl,
  extractFrontBackFromVerifyPlatformPdf,
  printA4SheetPages,
  renderA4SheetToCanvas,
} from '../utils/ninA4CardExtractor';
import {
  uploadA4SheetPdfToFirebaseStorage,
  uploadUserSlipToFirebaseStorage,
} from '../services/cloudStorage';
import { buildBrandedPdfFilename } from './VerifiedSlipModal';
import TransactionPinModal from './TransactionPinModal';

export interface StudioWalletTxPayload {
  id: string;
  reference: string;
  type: 'SERVICE_DEBIT' | 'WALLET_REFUND';
  description: string;
  amount: number;
  status: 'COMPLETED' | 'FAILED' | 'REFUNDED';
  timestamp: string;
}

interface PlasticIdCardStudioProps {
  userId?: string;
  authSessionToken?: string | null;
  walletBalance?: number;
  ninUnitFee?: number;
  onBack?: () => void;
  onWalletUpdated?: (newBalance: number, transactions?: StudioWalletTxPayload[]) => void;
  onOpenFundWallet?: () => void;
  onRecordVerified?: () => void;
  hasTransactionPin?: boolean;
  onPinUpdated?: () => void;
}

type UploadImportMode = 'auto' | 'front_only' | 'pair_front_back';

interface UploadedPvcCard {
  id: string;
  fileName: string;
  fileType: 'pdf' | 'image';
  artwork: ExtractedCardArtwork;
  frontZoomOverride?: number;
  backZoomOverride?: number;
  flipBackOverride?: boolean;
  cloudDocId?: string;
  cloudStoragePath?: string;
  cloudDownloadUrl?: string;
}

interface BannerState {
  tone: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB per file
const DEFAULT_SINGLE_CARD_FEE = 20; // ₦20 per ID Card
const DEFAULT_A4_SHEET_FEE = 200; // ₦200 per A4 Print Sheet

function createCardId(): string {
  return `upvc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name);
}

/**
 * Renders a single card side (Front or Back) onto a crisp 300-DPI CR80 canvas
 * with the active Brightness / Contrast / Color Saturation & Mirror settings.
 */
async function renderSingleCr80SideToDataUrl(
  srcDataUrl: string,
  layout: A4LayoutSettings
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = (err) => reject(err);
    el.src = srcDataUrl;
  });

  const w = 1011; // 85.6mm @ 300 DPI
  const h = 638; // 53.98mm @ 300 DPI
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return srcDataUrl;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  if (layout.mirrorPrint) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  if (
    'filter' in ctx &&
    (layout.brightness !== 100 || layout.contrast !== 100 || layout.saturation !== 100)
  ) {
    ctx.filter = `brightness(${layout.brightness}%) contrast(${layout.contrast}%) saturate(${layout.saturation}%)`;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

export default function PlasticIdCardStudio({
  userId,
  authSessionToken,
  walletBalance = 0,
  onWalletUpdated,
  onOpenFundWallet,
  hasTransactionPin = true,
  onPinUpdated,
}: PlasticIdCardStudioProps) {
  const [cards, setCards] = useState<UploadedPvcCard[]>([]);
  const [importMode, setImportMode] = useState<UploadImportMode>('auto');
  const [isDragging, setIsDragging] = useState(false);
  const [processingState, setProcessingState] = useState<{
    active: boolean;
    current: number;
    total: number;
    fileName: string;
  }>({ active: false, current: 0, total: 0, fileName: '' });
  const [banner, setBanner] = useState<BannerState | null>(null);

  // Server-driven pricing (defaults: ₦20 per ID Card, ₦200 per A4 Sheet)
  const [singleCardFee, setSingleCardFee] = useState<number>(DEFAULT_SINGLE_CARD_FEE);
  const [a4SheetFee, setA4SheetFee] = useState<number>(DEFAULT_A4_SHEET_FEE);

  // Track already-paid exports in this session so re-downloading Normal/Mirrored or Printing doesn't double-charge
  const [paidA4BatchKey, setPaidA4BatchKey] = useState<string | null>(null);
  const [paidCardIds, setPaidCardIds] = useState<Record<string, boolean>>({});
  const [localHasPin, setLocalHasPin] = useState(hasTransactionPin);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinModalError, setPinModalError] = useState<string | null>(null);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [pendingExportAction, setPendingExportAction] = useState<
    | { kind: 'single'; card: UploadedPvcCard; fee: number; summary: string }
    | { kind: 'a4_pdf'; forceMirror?: boolean; fee: number; summary: string }
    | { kind: 'a4_print'; fee: number; summary: string }
    | null
  >(null);

  useEffect(() => {
    setLocalHasPin(hasTransactionPin);
  }, [hasTransactionPin]);

  // A4 Layout & Pagination
  const [layout, setLayout] = useState<A4LayoutSettings>({ ...DEFAULT_A4_LAYOUT });
  const [showLayoutControls, setShowLayoutControls] = useState(true);
  const [activePage, setActivePage] = useState(0);
  const [showFullScaleModal, setShowFullScaleModal] = useState(false);
  const [exportState, setExportState] = useState<{
    busy: 'pdf' | 'print' | 'single' | null;
    busyCardId?: string;
    currentPage: number;
    totalPages: number;
  }>({ busy: null, currentPage: 0, totalPages: 0 });

  // Target card ID when attaching/replacing a Back image on a specific card
  const [backTargetCardId, setBackTargetCardId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const backUploadInputRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullScaleCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync dynamic prices from backend on mount
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await apiFetch('/api/verifyplatform/status');
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        const pCard = Number(data?.pricing?.pvcStudioCard);
        const pA4 = Number(data?.pricing?.pvcStudioA4);
        if (Number.isFinite(pCard) && pCard > 0) setSingleCardFee(pCard);
        if (Number.isFinite(pA4) && pA4 > 0) setA4SheetFee(pA4);
      } catch {
        // Keep defaults (₦20 / card, ₦200 / A4)
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const totalPages = Math.max(1, Math.ceil(Math.max(1, cards.length) / CARDS_PER_A4_PAGE));
  const currentBatchKey = useMemo(() => cards.map((c) => c.id).join('|'), [cards]);
  const isCurrentA4BatchPaid = Boolean(currentBatchKey && paidA4BatchKey === currentBatchKey);
  const a4TotalPrice = totalPages * a4SheetFee;
  const allSingleCardsPrice = cards.length * singleCardFee;

  useEffect(() => {
    if (activePage >= totalPages) {
      setActivePage(Math.max(0, totalPages - 1));
    }
  }, [activePage, totalPages]);

  const allRenderSlots: A4CardRenderSlot[] = useMemo(
    () =>
      cards.map((card, idx) => ({
        slotIndex: idx,
        label: card.fileName,
        artwork: card.artwork,
        frontZoomOverride: card.frontZoomOverride,
        backZoomOverride: card.backZoomOverride,
        flipBackOverride: card.flipBackOverride,
      })),
    [cards]
  );

  const currentPageCards = useMemo(() => {
    const start = activePage * CARDS_PER_A4_PAGE;
    return cards.slice(start, start + CARDS_PER_A4_PAGE);
  }, [cards, activePage]);

  const currentPageRenderSlots = useMemo(() => {
    const start = activePage * CARDS_PER_A4_PAGE;
    const slice = allRenderSlots.slice(start, start + CARDS_PER_A4_PAGE);
    while (slice.length < CARDS_PER_A4_PAGE) {
      slice.push({ slotIndex: start + slice.length, artwork: null });
    }
    return slice;
  }, [allRenderSlots, activePage]);

  // Render live A4 preview canvas whenever cards, layout, or activePage changes
  useEffect(() => {
    if (cards.length === 0 || !previewCanvasRef.current) return;
    let cancelled = false;
    void (async () => {
      if (!previewCanvasRef.current || cancelled) return;
      await renderA4SheetToCanvas(previewCanvasRef.current, currentPageRenderSlots, layout, {
        dpi: 150,
        forExport: false,
        pageNumber: activePage + 1,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [cards.length, currentPageRenderSlots, layout, activePage]);

  // Render 100% print scale modal canvas when open
  useEffect(() => {
    if (!showFullScaleModal || !fullScaleCanvasRef.current || cards.length === 0) return;
    let cancelled = false;
    void (async () => {
      if (!fullScaleCanvasRef.current || cancelled) return;
      await renderA4SheetToCanvas(fullScaleCanvasRef.current, currentPageRenderSlots, layout, {
        dpi: 200,
        forExport: false,
        pageNumber: activePage + 1,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [showFullScaleModal, cards.length, currentPageRenderSlots, layout, activePage]);

  // Server-enforced wallet charge helper (₦20 / ID card or ₦200 / A4 page)
  const chargeWalletForExport = useCallback(
    async (
      mode: 'single_card' | 'a4_sheet',
      quantity: number,
      authorizedPin: string
    ): Promise<{ ok: boolean; pinError?: { code?: string; message: string } }> => {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (authSessionToken) headers.Authorization = `Bearer ${authSessionToken}`;
        const cleanPin = authorizedPin.trim();
        const pinPayload = cleanPin ? { transactionPin: cleanPin } : {};

        const res = await apiFetch('/api/studio/pvc-export-charge', {
          method: 'POST',
          headers,
          body: JSON.stringify({ mode, quantity, ...pinPayload }),
        });

        const data = await res.json().catch(() => ({}));

        if (typeof data?.walletBalance === 'number') {
          const txs = data.transaction ? [data.transaction as StudioWalletTxPayload] : undefined;
          onWalletUpdated?.(data.walletBalance, txs);
        }

        if (!res.ok || !data?.ok) {
          const errMsg = String(data?.error || `Could not process wallet charge (HTTP ${res.status}).`);
          const errCode = typeof data?.code === 'string' ? data.code : '';
          const isPinIssue =
            errCode === 'PIN_NOT_SET' ||
            errCode === 'PIN_REQUIRED' ||
            errCode === 'PIN_INVALID' ||
            errCode === 'PIN_LOCKED' ||
            ((res.status === 400 || res.status === 403 || res.status === 429) && /pin/i.test(errMsg));

          if (isPinIssue) {
            if (errCode === 'PIN_NOT_SET') {
              setLocalHasPin(false);
            }
            return { ok: false, pinError: { code: errCode, message: errMsg } };
          }
          setBanner({
            tone: res.status === 402 ? 'warning' : 'error',
            message: errMsg,
          });
          return { ok: false };
        }

        return { ok: true };
      } catch {
        setBanner({
          tone: 'error',
          message: 'Network error while verifying wallet charge. Please try again.',
        });
        return { ok: false };
      }
    },
    [authSessionToken, onWalletUpdated]
  );

  // Process any number of uploaded PDFs and/or Images into A4 CR80 cards (preview free; charge on export)
  const handleFilesSelected = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
      if (files.length === 0) return;

      const validFiles: File[] = [];
      const skippedNames: string[] = [];
      for (const file of files) {
        if ((!isPdfFile(file) && !isImageFile(file)) || file.size > MAX_FILE_SIZE_BYTES) {
          skippedNames.push(file.name);
        } else {
          validFiles.push(file);
        }
      }

      if (validFiles.length === 0) {
        setBanner({
          tone: 'error',
          message: 'Please upload PDF or Image files (PNG, JPG, WEBP) under 25 MB each.',
        });
        return;
      }

      setProcessingState({
        active: true,
        current: 0,
        total: validFiles.length,
        fileName: validFiles[0].name,
      });
      setBanner(null);

      const newlyCreated: UploadedPvcCard[] = [];
      let failedCount = 0;

      const storageOwnerId = userId || 'guest_user';
      const filesToCloudArchive: Array<{ cardId: string; file: File }> = [];

      if (importMode === 'pair_front_back') {
        let idx = 0;
        while (idx < validFiles.length) {
          const file = validFiles[idx];
          setProcessingState({
            active: true,
            current: idx + 1,
            total: validFiles.length,
            fileName: file.name,
          });

          try {
            const dataUrl = await readFileAsDataUrl(file);
            if (isPdfFile(file)) {
              const artwork = await extractFrontBackFromVerifyPlatformPdf(dataUrl);
              const cardId = createCardId();
              newlyCreated.push({
                id: cardId,
                fileName: file.name,
                fileType: 'pdf',
                artwork,
              });
              filesToCloudArchive.push({ cardId, file });
              idx += 1;
            } else {
              const frontArt = await extractFrontBackFromImageDataUrl(dataUrl, 'front_only');
              const nextFile = validFiles[idx + 1];
              if (nextFile && isImageFile(nextFile)) {
                setProcessingState({
                  active: true,
                  current: idx + 2,
                  total: validFiles.length,
                  fileName: nextFile.name,
                });
                const backDataUrl = await readFileAsDataUrl(nextFile);
                const backArt = await extractFrontBackFromImageDataUrl(backDataUrl, 'front_only');
                const cardId = createCardId();
                newlyCreated.push({
                  id: cardId,
                  fileName: `${file.name} + ${nextFile.name}`,
                  fileType: 'image',
                  artwork: {
                    frontDataUrl: frontArt.frontDataUrl,
                    backUprightDataUrl: backArt.frontDataUrl,
                    backRawDataUrl: backArt.frontDataUrl,
                    backWasInverted: false,
                    layoutDetected: 'two_page',
                    dpiExtracted: 300,
                  },
                });
                filesToCloudArchive.push({ cardId, file });
                idx += 2;
              } else {
                const cardId = createCardId();
                newlyCreated.push({
                  id: cardId,
                  fileName: file.name,
                  fileType: 'image',
                  artwork: frontArt,
                });
                filesToCloudArchive.push({ cardId, file });
                idx += 1;
              }
            }
          } catch {
            failedCount += 1;
            idx += 1;
          }
          await new Promise((r) => window.setTimeout(r, 0));
        }
      } else {
        for (let i = 0; i < validFiles.length; i += 1) {
          const file = validFiles[i];
          setProcessingState({
            active: true,
            current: i + 1,
            total: validFiles.length,
            fileName: file.name,
          });

          try {
            const dataUrl = await readFileAsDataUrl(file);
            if (isPdfFile(file)) {
              const artwork = await extractFrontBackFromVerifyPlatformPdf(dataUrl);
              const cardId = createCardId();
              newlyCreated.push({
                id: cardId,
                fileName: file.name,
                fileType: 'pdf',
                artwork,
              });
              filesToCloudArchive.push({ cardId, file });
            } else {
              const artwork = await extractFrontBackFromImageDataUrl(
                dataUrl,
                importMode === 'front_only' ? 'front_only' : 'auto'
              );
              const cardId = createCardId();
              newlyCreated.push({
                id: cardId,
                fileName: file.name,
                fileType: 'image',
                artwork,
              });
              filesToCloudArchive.push({ cardId, file });
            }
          } catch {
            failedCount += 1;
          }
          await new Promise((r) => window.setTimeout(r, 0));
        }
      }

      setProcessingState({ active: false, current: 0, total: 0, fileName: '' });

      if (newlyCreated.length > 0) {
        setCards((prev) => {
          const next = [...prev, ...newlyCreated];
          const nextTotalPages = Math.max(1, Math.ceil(next.length / CARDS_PER_A4_PAGE));
          setActivePage(nextTotalPages - 1);
          return next;
        });

        // Direct browser-to-Firebase Storage upload (uploads/{uid}/slips/{fileId}) — bypasses Vercel completely
        void Promise.all(
          filesToCloudArchive.map(async ({ cardId, file }) => {
            const uploadRes = await uploadUserSlipToFirebaseStorage({
              userId: storageOwnerId,
              file,
              fileName: file.name,
              fileId: cardId,
              label: `Uploaded Slip · ${file.name}`,
            });
            if (uploadRes.ok && uploadRes.record) {
              setCards((prev) =>
                prev.map((c) =>
                  c.id === cardId
                    ? {
                        ...c,
                        cloudDocId: uploadRes.record?.docId,
                        cloudStoragePath: uploadRes.record?.storagePath,
                        cloudDownloadUrl: uploadRes.record?.downloadURL,
                      }
                    : c
                )
              );
            }
          })
        );

        const warnParts: string[] = [];
        if (skippedNames.length > 0) warnParts.push(`${skippedNames.length} unsupported/oversized skipped`);
        if (failedCount > 0) warnParts.push(`${failedCount} failed to read`);
        setBanner({
          tone: warnParts.length > 0 ? 'warning' : 'success',
          message: `Uploaded ${newlyCreated.length} card${newlyCreated.length > 1 ? 's' : ''} onto A4 preview (₦${singleCardFee}/ID Card · ₦${a4SheetFee}/A4 Sheet on export)${warnParts.length > 0 ? ` — ${warnParts.join(', ')}.` : '.'}`,
        });
      } else {
        setBanner({
          tone: 'error',
          message: 'Could not read the selected file(s). Please check that they are valid PDF or image files.',
        });
      }
    },
    [importMode, singleCardFee, a4SheetFee, userId]
  );

  // Attach or replace Back side image for a specific card
  const handleAttachBackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = backTargetCardId;
    setBackTargetCardId(null);
    if (!file || !targetId) return;

    try {
      const dataUrl = await readFileAsDataUrl(file);
      let backImgUrl = '';
      if (isPdfFile(file)) {
        const extracted = await extractFrontBackFromVerifyPlatformPdf(dataUrl);
        backImgUrl = extracted.backUprightDataUrl || extracted.frontDataUrl;
      } else {
        const extracted = await extractFrontBackFromImageDataUrl(dataUrl, 'front_only');
        backImgUrl = extracted.frontDataUrl;
      }
      if (!backImgUrl) return;

      setCards((prev) =>
        prev.map((c) =>
          c.id === targetId
            ? {
                ...c,
                artwork: {
                  ...c.artwork,
                  backUprightDataUrl: backImgUrl,
                  backRawDataUrl: backImgUrl,
                  backWasInverted: false,
                },
              }
            : c
        )
      );
      setBanner({ tone: 'success', message: 'Attached Back side image to card.' });
    } catch {
      setBanner({ tone: 'error', message: 'Could not read the selected Back image/PDF.' });
    }
  };

  const moveCard = (globalIdx: number, direction: -1 | 1) => {
    const targetIdx = globalIdx + direction;
    if (targetIdx < 0 || targetIdx >= cards.length) return;
    setCards((prev) => {
      const copy = [...prev];
      const temp = copy[globalIdx];
      copy[globalIdx] = copy[targetIdx];
      copy[targetIdx] = temp;
      return copy;
    });
  };

  const removeCard = (id: string) => {
    // Only remove from the active studio sheet; keep uploaded cloud records immutable in Firebase Storage.
    setCards((prev) => prev.filter((c) => c.id !== id));
  };

  const updateCard = (id: string, updater: (prev: UploadedPvcCard) => UploadedPvcCard) => {
    setCards((prev) => prev.map((c) => (c.id === id ? updater(c) : c)));
  };

  // Export single uploaded card as CR80 PVC PDF (₦20 / card)
  const executeDownloadSingleCardPdf = async (card: UploadedPvcCard, authorizedPin = '') => {
    const alreadyPaid = isCurrentA4BatchPaid || Boolean(paidCardIds[card.id]);
    setExportState({ busy: 'single', busyCardId: card.id, currentPage: 1, totalPages: 1 });
    try {
      if (!alreadyPaid) {
        setPinSubmitting(true);
        const charge = await chargeWalletForExport('single_card', 1, authorizedPin);
        setPinSubmitting(false);
        if (!charge.ok) {
          if (charge.pinError) {
            setPinModalError(charge.pinError.message);
            setPinModalOpen(true);
          } else {
            setPinModalOpen(false);
            setPendingExportAction(null);
          }
          return;
        }
        setPinModalOpen(false);
        setPinModalError(null);
        setPendingExportAction(null);
        setPaidCardIds((prev) => ({ ...prev, [card.id]: true }));
      }

      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: [CR80_WIDTH_MM, CR80_HEIGHT_MM],
        compress: true,
      });

      const frontUrl = await renderSingleCr80SideToDataUrl(card.artwork.frontDataUrl, layout);
      pdf.addImage(frontUrl, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');

      const shouldFlip =
        card.flipBackOverride !== undefined ? card.flipBackOverride : layout.autoFlipBack180;
      const rawBack = shouldFlip ? card.artwork.backUprightDataUrl : card.artwork.backRawDataUrl;
      if (rawBack) {
        const backUrl = await renderSingleCr80SideToDataUrl(rawBack, layout);
        pdf.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'landscape');
        pdf.addImage(backUrl, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM, undefined, 'FAST');
      }

      const cleanCardTitle = card.fileName.replace(/\.[^/.]+$/, '') || 'PVC CARD';
      pdf.save(
        buildBrandedPdfFilename(
          cleanCardTitle,
          `PLASTIC ID CR80${layout.mirrorPrint ? ' MIRRORED' : ''}`
        )
      );
      setBanner({
        tone: 'success',
        message: alreadyPaid
          ? `Downloaded CR80 Single Card PDF for "${card.fileName}" (already paid).`
          : `Charged ₦${singleCardFee.toLocaleString()} and downloaded CR80 Single Card PDF for "${card.fileName}".`,
      });
    } catch {
      setBanner({ tone: 'error', message: 'Failed to generate single CR80 PDF.' });
    } finally {
      setPinSubmitting(false);
      setExportState({ busy: null, currentPage: 0, totalPages: 0 });
    }
  };

  const handleDownloadSingleCardPdf = async (card: UploadedPvcCard) => {
    const alreadyPaid = isCurrentA4BatchPaid || Boolean(paidCardIds[card.id]);
    if (alreadyPaid) {
      await executeDownloadSingleCardPdf(card);
      return;
    }
    setPinModalError(null);
    setPendingExportAction({
      kind: 'single',
      card,
      fee: singleCardFee,
      summary: `Single CR80 Card: ${card.fileName}`,
    });
    setPinModalOpen(true);
  };

  // Export A4 Print Sheet PDF (₦200 / A4 page)
  const executeDownloadAllA4Pdf = async (forceMirror?: boolean, authorizedPin = '') => {
    if (cards.length === 0) return;
    const isMirrored = forceMirror !== undefined ? forceMirror : layout.mirrorPrint;
    const exportLayout: A4LayoutSettings = { ...layout, mirrorPrint: isMirrored };
    setExportState({ busy: 'pdf', currentPage: 1, totalPages });
    try {
      if (!isCurrentA4BatchPaid) {
        setPinSubmitting(true);
        const charge = await chargeWalletForExport('a4_sheet', totalPages, authorizedPin);
        setPinSubmitting(false);
        if (!charge.ok) {
          if (charge.pinError) {
            setPinModalError(charge.pinError.message);
            setPinModalOpen(true);
          } else {
            setPinModalOpen(false);
            setPendingExportAction(null);
          }
          return;
        }
        setPinModalOpen(false);
        setPinModalError(null);
        setPendingExportAction(null);
        setPaidA4BatchKey(currentBatchKey);
      }

      const firstCardTitle = cards[0]?.fileName?.replace(/\.[^/.]+$/, '') || 'PVC CARDS';
      const batchTitle =
        cards.length > 1 ? `${firstCardTitle} +${cards.length - 1}` : firstCardTitle;
      const exportFilename = buildBrandedPdfFilename(
        batchTitle,
        `PLASTIC ID A4${isMirrored ? ' MIRRORED' : ''}`
      );
      const exportResult = await exportA4SheetPdfWithBlob(
        allRenderSlots,
        exportLayout,
        exportFilename,
        (cur, tot) => setExportState({ busy: 'pdf', currentPage: cur, totalPages: tot })
      );
      if (exportResult.renderedPages > 0) {
        if (exportResult.blob) {
          void uploadA4SheetPdfToFirebaseStorage({
            userId: userId || 'guest_user',
            pdfBlob: exportResult.blob,
            fileName: exportFilename,
            cardCount: cards.length,
            pageCount: exportResult.renderedPages,
          });
        }
        setBanner({
          tone: 'success',
          message: isCurrentA4BatchPaid
            ? `Downloaded ${exportResult.renderedPages} ${isMirrored ? 'MIRRORED ' : ''}A4 PDF page${exportResult.renderedPages > 1 ? 's' : ''} (already paid for this batch).`
            : `Charged ₦${a4TotalPrice.toLocaleString()} (${totalPages} A4 page${totalPages > 1 ? 's' : ''} × ₦${a4SheetFee}) and downloaded ${exportResult.renderedPages} ${isMirrored ? 'MIRRORED ' : ''}A4 PDF page${exportResult.renderedPages > 1 ? 's' : ''}.`,
        });
      }
    } catch {
      setBanner({ tone: 'error', message: 'Failed to export A4 PDF. Please try again.' });
    } finally {
      setPinSubmitting(false);
      setExportState({ busy: null, currentPage: 0, totalPages: 0 });
    }
  };

  const handleDownloadAllA4Pdf = async (forceMirror?: boolean) => {
    if (cards.length === 0) return;
    if (isCurrentA4BatchPaid) {
      await executeDownloadAllA4Pdf(forceMirror);
      return;
    }
    setPinModalError(null);
    setPendingExportAction({
      kind: 'a4_pdf',
      forceMirror,
      fee: a4TotalPrice,
      summary: `${totalPages} A4 Print Sheet${totalPages > 1 ? 's' : ''} (${cards.length} card${cards.length > 1 ? 's' : ''})`,
    });
    setPinModalOpen(true);
  };

  // Print A4 Sheet (₦200 / A4 page; free re-print if already paid for current batch)
  const executePrintAllA4 = async (authorizedPin = '') => {
    if (cards.length === 0) return;
    setExportState({ busy: 'print', currentPage: 1, totalPages });
    try {
      if (!isCurrentA4BatchPaid) {
        setPinSubmitting(true);
        const charge = await chargeWalletForExport('a4_sheet', totalPages, authorizedPin);
        setPinSubmitting(false);
        if (!charge.ok) {
          if (charge.pinError) {
            setPinModalError(charge.pinError.message);
            setPinModalOpen(true);
          } else {
            setPinModalOpen(false);
            setPendingExportAction(null);
          }
          return;
        }
        setPinModalOpen(false);
        setPinModalError(null);
        setPendingExportAction(null);
        setPaidA4BatchKey(currentBatchKey);
      }

      await printA4SheetPages(allRenderSlots, layout, (cur, tot) =>
        setExportState({ busy: 'print', currentPage: cur, totalPages: tot })
      );
    } catch {
      setBanner({ tone: 'error', message: 'Could not open print preview.' });
    } finally {
      setPinSubmitting(false);
      setExportState({ busy: null, currentPage: 0, totalPages: 0 });
    }
  };

  const handlePrintAllA4 = async () => {
    if (cards.length === 0) return;
    if (isCurrentA4BatchPaid) {
      await executePrintAllA4();
      return;
    }
    setPinModalError(null);
    setPendingExportAction({
      kind: 'a4_print',
      fee: a4TotalPrice,
      summary: `Print ${totalPages} A4 Sheet${totalPages > 1 ? 's' : ''} (${cards.length} card${cards.length > 1 ? 's' : ''})`,
    });
    setPinModalOpen(true);
  };

  return (
    <section className="bg-[#0D1629] rounded-3xl p-4 sm:p-6 shadow-[0_12px_36px_rgba(2,6,23,0.5)] border border-white/[0.08] space-y-5">
      {/* Hidden File Inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={backUploadInputRef}
        type="file"
        accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp"
        onChange={(e) => void handleAttachBackFile(e)}
        className="hidden"
      />

      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
            <IdCard className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-white">
              3X Hub PVC Studio · Upload Image / PDF → A4
            </h2>
            <p className="text-xs text-slate-400">
              Upload any number of PDF slips or card images (1, 5, 20, 100+) — ₦{singleCardFee}/ID Card · ₦{a4SheetFee}/A4 Sheet (5 cards/page · 300 DPI)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200 text-xs font-extrabold">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              ₦{singleCardFee} / ID Card · ₦{a4SheetFee} / A4
            </span>
          </span>
          <button
            type="button"
            onClick={() => onOpenFundWallet?.()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 hover:border-emerald-400/40 text-slate-200 text-xs font-bold cursor-pointer transition"
            title="Fund Wallet via Paystack"
          >
            <Wallet className="w-3.5 h-3.5 text-emerald-400" />
            <span>₦{walletBalance.toLocaleString()}</span>
          </button>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 text-slate-200 text-xs font-bold">
            <span>
              {cards.length} Card{cards.length === 1 ? '' : 's'} · {cards.length > 0 ? totalPages : 0} A4 Page
              {totalPages === 1 ? '' : 's'}
            </span>
          </span>
        </div>
      </div>

      {/* Status Banner */}
      {banner && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs font-bold ${
            banner.tone === 'success'
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
              : banner.tone === 'warning'
                ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                : banner.tone === 'error'
                  ? 'bg-rose-500/15 border-rose-400/35 text-rose-200'
                  : 'bg-sky-500/15 border-sky-400/35 text-sky-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.message}</span>
          </div>
          <div className="flex items-center gap-2">
            {banner.tone === 'warning' && /insufficient/i.test(banner.message) && onOpenFundWallet && (
              <button
                type="button"
                onClick={onOpenFundWallet}
                className="px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-[11px] cursor-pointer"
              >
                Fund Wallet
              </button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Transaction PIN authorization is handled via the 3XHUB TransactionPinModal */}

      {/* Upload Progress Bar */}
      {processingState.active && (
        <div className="p-3.5 rounded-2xl bg-[#070D1B] border border-sky-400/35 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="text-sky-300 inline-flex items-center gap-2 truncate">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="truncate">
                Processing file {processingState.current} of {processingState.total}: {processingState.fileName}
              </span>
            </span>
            <span className="text-slate-300 shrink-0 ml-2">
              {Math.round((processingState.current / Math.max(1, processingState.total)) * 100)}%
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all duration-200"
              style={{
                width: `${Math.min(100, Math.round((processingState.current / Math.max(1, processingState.total)) * 100))}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          EMPTY STATE: CLEAN DRAG & DROP / UPLOAD PDF OR IMAGE ZONE
         ===================================================================== */}
      {cards.length === 0 ? (
        <div className="max-w-2xl mx-auto space-y-4">
          {/* Import Mode Selector */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 p-1.5 rounded-2xl bg-[#070D1B] border border-white/10">
            {[
              { id: 'auto' as UploadImportMode, label: 'Auto-Detect Front & Back (PDF / Slip)' },
              { id: 'front_only' as UploadImportMode, label: '1 Image = 1 Card (Front Only)' },
              { id: 'pair_front_back' as UploadImportMode, label: 'Pair Images (Front + Back)' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setImportMode(m.id)}
                className={`px-3 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                  importMode === m.id
                    ? 'bg-sky-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void handleFilesSelected(e.dataTransfer.files);
              }
            }}
            className={`p-8 sm:p-10 rounded-3xl border-2 border-dashed transition text-center space-y-5 ${
              isDragging
                ? 'bg-emerald-500/10 border-emerald-400'
                : 'bg-[#070D1B] border-white/15 hover:border-sky-400/50'
            }`}
          >
            <div className="w-16 h-16 mx-auto rounded-2xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center">
              <Upload className="w-8 h-8" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base sm:text-lg font-extrabold text-white">
                Upload PDF Slips or Card Images
              </h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Select 1, 5, 20, or 100+ PDF / PNG / JPG / WEBP files at once. Preview, mirror, and adjust color free — pay only when exporting (₦{singleCardFee}/ID Card or ₦{a4SheetFee}/A4 Sheet).
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                disabled={processingState.active}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-black text-xs sm:text-sm cursor-pointer transition shadow-lg shadow-emerald-500/20"
              >
                <ImagePlus className="w-4 h-4" />
                <span>Upload PDF / Images (Unlimited)</span>
              </button>

              <button
                type="button"
                disabled={processingState.active}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-extrabold text-xs sm:text-sm cursor-pointer transition"
              >
                <Camera className="w-4 h-4" />
                <span>Live Camera</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 max-w-md mx-auto">
              <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                <p className="text-[10px] font-bold uppercase text-slate-400">Formats</p>
                <p className="text-xs font-extrabold text-white mt-0.5">PDF · PNG · JPG</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#0D1629] border border-sky-400/25">
                <p className="text-[10px] font-bold uppercase text-sky-300">Single ID Card</p>
                <p className="text-xs font-extrabold text-sky-200 mt-0.5">₦{singleCardFee} / Card</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#0D1629] border border-amber-400/25">
                <p className="text-[10px] font-bold uppercase text-amber-300">A4 Print Sheet</p>
                <p className="text-xs font-extrabold text-amber-200 mt-0.5">₦{a4SheetFee} / A4</p>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* =====================================================================
           A4 WORKSPACE: UPLOADED CARDS LIST + INTERACTIVE A4 LAYOUT & PREVIEW
           ===================================================================== */
        <div className="space-y-4">
          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-2xl bg-[#070D1B] border border-white/10">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={processingState.active}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs cursor-pointer transition"
              >
                <Plus className="w-4 h-4 stroke-[2.6]" />
                <span>Add More PDF / Images</span>
              </button>

              <button
                type="button"
                disabled={processingState.active}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 font-bold text-xs cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-sky-400" />
                <span>Camera</span>
              </button>

              {/* Import Mode Switcher for newly added files */}
              <select
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as UploadImportMode)}
                className="px-2.5 py-2 rounded-xl bg-[#0D1629] border border-white/15 text-slate-200 text-xs font-bold outline-none"
                title="Import mode for newly added files"
              >
                <option value="auto">Mode: Auto Front &amp; Back</option>
                <option value="front_only">Mode: 1 Image = Front Only</option>
                <option value="pair_front_back">Mode: Pair Front + Back</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Page Navigator */}
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0D1629] border border-white/10">
                <button
                  type="button"
                  disabled={activePage <= 0}
                  onClick={() => setActivePage((p) => Math.max(0, p - 1))}
                  className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-35 text-slate-200 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  value={activePage}
                  onChange={(e) => setActivePage(Number(e.target.value))}
                  className="bg-transparent text-xs font-extrabold text-white px-1.5 outline-none cursor-pointer"
                >
                  {Array.from({ length: totalPages }).map((_, idx) => {
                    const start = idx * CARDS_PER_A4_PAGE + 1;
                    const end = Math.min(cards.length, (idx + 1) * CARDS_PER_A4_PAGE);
                    return (
                      <option key={idx} value={idx} className="bg-[#0D1629] text-white">
                        A4 Page {idx + 1}/{totalPages} (Cards {start}–{end})
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  disabled={activePage >= totalPages - 1}
                  onClick={() => setActivePage((p) => Math.min(totalPages - 1, p + 1))}
                  className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-35 text-slate-200 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setLayout((l) => ({ ...l, mirrorPrint: !l.mirrorPrint }))}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border font-extrabold text-xs cursor-pointer transition ${
                  layout.mirrorPrint
                    ? 'bg-amber-400 hover:bg-amber-300 border-amber-300 text-slate-950 shadow-sm'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/35 text-amber-200'
                }`}
                title="Flip A4 sheet horizontally (Mirror) for PVC heat transfer / sublimation printing"
              >
                <FlipHorizontal2 className="w-3.5 h-3.5" />
                <span>Mirror A4: {layout.mirrorPrint ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                disabled={exportState.busy !== null}
                onClick={() => void handleDownloadAllA4Pdf()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 font-black text-xs cursor-pointer transition"
              >
                {exportState.busy === 'pdf' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {exportState.busy === 'pdf'
                    ? `Building Page ${exportState.currentPage}/${exportState.totalPages}…`
                    : `${layout.mirrorPrint ? 'Download Mirrored A4 PDF' : 'Download A4 PDF'} (${totalPages}p · ${isCurrentA4BatchPaid ? 'Paid ✓' : `₦${a4TotalPrice.toLocaleString()}`})`}
                </span>
              </button>

              <button
                type="button"
                disabled={exportState.busy !== null}
                onClick={() => void handlePrintAllA4()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white font-extrabold text-xs cursor-pointer transition"
              >
                {exportState.busy === 'print' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Printer className="w-3.5 h-3.5 text-emerald-400" />
                )}
                <span>
                  {layout.mirrorPrint ? 'Print Mirrored A4' : 'Print A4'}
                  {!isCurrentA4BatchPaid ? ` (₦${a4TotalPrice.toLocaleString()})` : ' ✓'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setCards([]);
                  setActivePage(0);
                  setPaidA4BatchKey(null);
                  setPaidCardIds({});
                  setBanner(null);
                }}
                className="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 cursor-pointer"
                title="Clear all uploaded cards"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Live Price Summary Strip */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/10 flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-400">Uploaded Cards</span>
              <span className="text-sm font-black text-white">{cards.length}</span>
            </div>
            <div className="px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-sky-400/25 flex items-center justify-between">
              <span className="text-[11px] font-bold text-sky-300">Single Cards (₦{singleCardFee}/ea)</span>
              <span className="text-sm font-black text-sky-200">₦{allSingleCardsPrice.toLocaleString()}</span>
            </div>
            <div className="px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-amber-400/25 flex items-center justify-between">
              <span className="text-[11px] font-bold text-amber-300">
                A4 Sheet ({totalPages}p × ₦{a4SheetFee})
              </span>
              <span className="text-sm font-black text-amber-200">
                {isCurrentA4BatchPaid ? 'Paid ✓' : `₦${a4TotalPrice.toLocaleString()}`}
              </span>
            </div>
          </div>

          {/* 2-Column Workspace: Left = Uploaded Cards on Current Page; Right = A4 Editor + Preview */}
          <div className="grid lg:grid-cols-12 gap-5 items-start">
            {/* Left Column: Current A4 Page Cards */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                  Page {activePage + 1} Cards ({currentPageCards.length} / {CARDS_PER_A4_PAGE})
                </h3>
                <span className="text-[11px] text-slate-400">Single CR80: ₦{singleCardFee}/card</span>
              </div>

              <div className="space-y-2.5">
                {currentPageCards.map((card, localIdx) => {
                  const globalIdx = activePage * CARDS_PER_A4_PAGE + localIdx;
                  const hasBack = Boolean(card.artwork.backUprightDataUrl || card.artwork.backRawDataUrl);
                  const shouldFlip =
                    card.flipBackOverride !== undefined
                      ? card.flipBackOverride
                      : layout.autoFlipBack180;
                  const backThumb = shouldFlip
                    ? card.artwork.backUprightDataUrl
                    : card.artwork.backRawDataUrl;
                  const isCardPaid = isCurrentA4BatchPaid || Boolean(paidCardIds[card.id]);
                  const isThisCardBusy =
                    exportState.busy === 'single' && exportState.busyCardId === card.id;

                  return (
                    <div
                      key={card.id}
                      className="p-3 rounded-2xl bg-[#070D1B] border border-white/10 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-6 h-6 rounded-lg bg-sky-500/20 border border-sky-400/30 text-sky-300 font-black text-xs flex items-center justify-center shrink-0">
                            {globalIdx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate" title={card.fileName}>
                              {card.fileName}
                            </p>
                            <p className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                              <FileText className="w-3 h-3 text-emerald-400" />
                              <span>
                                {card.fileType === 'pdf' ? 'PDF' : 'Image'} ·{' '}
                                {hasBack ? 'Front & Back' : 'Front Only'}
                              </span>
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={globalIdx === 0}
                            onClick={() => moveCard(globalIdx, -1)}
                            className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 text-slate-300 cursor-pointer"
                            title="Move Up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={globalIdx >= cards.length - 1}
                            onClick={() => moveCard(globalIdx, 1)}
                            className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] disabled:opacity-30 text-slate-300 cursor-pointer"
                            title="Move Down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeCard(card.id)}
                            className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 cursor-pointer"
                            title="Remove card"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Mini Front & Back Thumbnails */}
                      <div className="grid grid-cols-2 gap-2">
                        <div className="rounded-xl bg-[#0D1629] border border-white/10 p-1.5 space-y-1">
                          <p className="text-[9px] font-bold uppercase text-slate-400 text-center">Front</p>
                          <img
                            src={card.artwork.frontDataUrl}
                            alt="Front"
                            className="w-full aspect-[85.6/53.98] object-contain rounded bg-white"
                          />
                        </div>
                        <div className="rounded-xl bg-[#0D1629] border border-white/10 p-1.5 space-y-1">
                          <p className="text-[9px] font-bold uppercase text-slate-400 text-center">Back</p>
                          {hasBack && backThumb ? (
                            <img
                              src={backThumb}
                              alt="Back"
                              className="w-full aspect-[85.6/53.98] object-contain rounded bg-white"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setBackTargetCardId(card.id);
                                backUploadInputRef.current?.click();
                              }}
                              className="w-full aspect-[85.6/53.98] rounded border border-dashed border-white/20 hover:border-sky-400 flex flex-col items-center justify-center gap-1 text-[10px] font-bold text-slate-400 hover:text-sky-300 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Add Back</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Per-Card Controls */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={exportState.busy !== null}
                            onClick={() => void handleDownloadSingleCardPdf(card)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-50 text-slate-950 text-[10px] font-extrabold cursor-pointer"
                            title={`Download single CR80 PVC PDF (₦${singleCardFee})`}
                          >
                            {isThisCardBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Download className="w-3 h-3" />
                            )}
                            <span>{isCardPaid ? 'CR80 PDF ✓' : `CR80 PDF · ₦${singleCardFee}`}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setBackTargetCardId(card.id);
                              backUploadInputRef.current?.click();
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-slate-200 cursor-pointer"
                          >
                            <ImagePlus className="w-3 h-3 text-sky-400" />
                            <span>{hasBack ? 'Replace Back' : 'Attach Back'}</span>
                          </button>

                          {hasBack && (
                            <button
                              type="button"
                              onClick={() =>
                                updateCard(card.id, (prev) => ({
                                  ...prev,
                                  flipBackOverride:
                                    prev.flipBackOverride !== undefined
                                      ? !prev.flipBackOverride
                                      : !layout.autoFlipBack180,
                                }))
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[10px] font-bold text-slate-200 cursor-pointer"
                            >
                              <RotateCw className="w-3 h-3 text-emerald-400" />
                              <span>Flip 180°</span>
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                          <span>Zoom</span>
                          <input
                            type="range"
                            min={0.85}
                            max={1.25}
                            step={0.01}
                            value={card.frontZoomOverride ?? 1}
                            onChange={(e) => {
                              const z = Number(e.target.value);
                              updateCard(card.id, (prev) => ({
                                ...prev,
                                frontZoomOverride: z,
                                backZoomOverride: z,
                              }));
                            }}
                            className="w-16 accent-sky-400 cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Quick Drop More Box */}
              <button
                type="button"
                disabled={processingState.active}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-3 rounded-2xl border border-dashed border-sky-400/40 hover:border-sky-400 bg-sky-500/5 hover:bg-sky-500/10 text-sky-300 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Plus className="w-4 h-4" />
                <span>Upload More PDFs or Images (Auto-Creates Page {totalPages + 1} after 5/page)</span>
              </button>
            </div>

            {/* Right Column: In-Page A4 Layout Editor + Live A4 Print Sheet */}
            <div className="lg:col-span-7 space-y-4">
              {/* Layout Editor Box */}
              <div className="p-4 rounded-2xl bg-[#070D1B] border border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-extrabold text-white">
                    <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                    <span>In-Page A4 Layout Editor (210mm × 297mm · 5× CR80 85.6×53.98mm)</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowFullScaleModal(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 text-[11px] font-bold cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>100% Scale</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayout({ ...DEFAULT_A4_LAYOUT })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 text-[11px] font-bold cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowLayoutControls((v) => !v)}
                      className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 text-[11px] font-bold cursor-pointer"
                    >
                      {showLayoutControls ? 'Hide' : 'Show'}
                    </button>
                  </div>
                </div>

                {showLayoutControls && (
                  <div className="space-y-3 pt-1">
                    {/* Toggles */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setLayout((l) => ({ ...l, showCutMarks: !l.showCutMarks }))}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-extrabold cursor-pointer ${
                          layout.showCutMarks
                            ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                            : 'bg-white/[0.04] border-white/10 text-slate-400'
                        }`}
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Cut Marks: {layout.showCutMarks ? 'ON' : 'OFF'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setLayout((l) => ({ ...l, mirrorPrint: !l.mirrorPrint }))}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-extrabold cursor-pointer ${
                          layout.mirrorPrint
                            ? 'bg-amber-500/20 border-amber-400/40 text-amber-200'
                            : 'bg-white/[0.04] border-white/10 text-slate-400'
                        }`}
                      >
                        <FlipHorizontal2 className="w-3.5 h-3.5" />
                        <span>Mirror Print (PVC): {layout.mirrorPrint ? 'ON' : 'OFF'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setLayout((l) => ({ ...l, autoFlipBack180: !l.autoFlipBack180 }))
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-extrabold cursor-pointer ${
                          layout.autoFlipBack180
                            ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                            : 'bg-white/[0.04] border-white/10 text-slate-400'
                        }`}
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span>Auto-Flip Folded Back 180°: {layout.autoFlipBack180 ? 'ON' : 'OFF'}</span>
                      </button>
                    </div>

                    {/* Precision Sliders */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                        <div className="flex justify-between text-[10px] font-bold">
                          <span className="text-slate-300">X Nudge</span>
                          <span className="text-sky-300 font-mono">{layout.offsetXMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={-8}
                          max={8}
                          step={0.5}
                          value={layout.offsetXMm}
                          onChange={(e) =>
                            setLayout((l) => ({ ...l, offsetXMm: Number(e.target.value) }))
                          }
                          className="w-full mt-1.5 accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                        <div className="flex justify-between text-[10px] font-bold">
                          <span className="text-slate-300">Y Nudge</span>
                          <span className="text-sky-300 font-mono">{layout.offsetYMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={-8}
                          max={8}
                          step={0.5}
                          value={layout.offsetYMm}
                          onChange={(e) =>
                            setLayout((l) => ({ ...l, offsetYMm: Number(e.target.value) }))
                          }
                          className="w-full mt-1.5 accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                        <div className="flex justify-between text-[10px] font-bold">
                          <span className="text-slate-300">Col Gap</span>
                          <span className="text-sky-300 font-mono">{layout.horizontalGapMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={2}
                          max={16}
                          step={0.2}
                          value={layout.horizontalGapMm}
                          onChange={(e) =>
                            setLayout((l) => ({ ...l, horizontalGapMm: Number(e.target.value) }))
                          }
                          className="w-full mt-1.5 accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                        <div className="flex justify-between text-[10px] font-bold">
                          <span className="text-slate-300">Row Gap</span>
                          <span className="text-sky-300 font-mono">{layout.verticalGapMm.toFixed(1)}mm</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={6}
                          step={0.2}
                          value={layout.verticalGapMm}
                          onChange={(e) =>
                            setLayout((l) => ({ ...l, verticalGapMm: Number(e.target.value) }))
                          }
                          className="w-full mt-1.5 accent-sky-400 cursor-pointer"
                        />
                      </div>
                    </div>

                    {/* Print Color, Contrast & Brightness / Darkness Controls */}
                    <div className="pt-2 border-t border-white/10 space-y-2.5">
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
                                  setLayout((l) => ({
                                    ...l,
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

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                          <div className="flex justify-between text-[10px] font-bold">
                            <span className="text-slate-300">Contrast</span>
                            <span className="text-amber-300 font-mono">{layout.contrast}%</span>
                          </div>
                          <input
                            type="range"
                            min={50}
                            max={180}
                            step={2}
                            value={layout.contrast}
                            onChange={(e) =>
                              setLayout((l) => ({ ...l, contrast: Number(e.target.value) }))
                            }
                            className="w-full mt-1.5 accent-amber-400 cursor-pointer"
                          />
                        </div>

                        <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                          <div className="flex justify-between text-[10px] font-bold">
                            <span className="text-slate-300">Color / Saturation</span>
                            <span className="text-emerald-300 font-mono">{layout.saturation}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={200}
                            step={2}
                            value={layout.saturation}
                            onChange={(e) =>
                              setLayout((l) => ({ ...l, saturation: Number(e.target.value) }))
                            }
                            className="w-full mt-1.5 accent-emerald-400 cursor-pointer"
                          />
                        </div>

                        <div className="p-2.5 rounded-xl bg-[#0D1629] border border-white/10">
                          <div className="flex justify-between text-[10px] font-bold">
                            <span className="text-slate-300">Dark ← Bright</span>
                            <span className="text-sky-300 font-mono">{layout.brightness}%</span>
                          </div>
                          <input
                            type="range"
                            min={50}
                            max={150}
                            step={2}
                            value={layout.brightness}
                            onChange={(e) =>
                              setLayout((l) => ({ ...l, brightness: Number(e.target.value) }))
                            }
                            className="w-full mt-1.5 accent-sky-400 cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Live A4 Sheet Preview */}
              <div className="p-4 rounded-2xl bg-[#070D1B] border border-white/10 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold text-white">
                      A4 Print Sheet Preview · Page {activePage + 1} of {totalPages}
                    </span>
                    {layout.mirrorPrint && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-400/40 text-amber-300 text-[10px] font-black uppercase">
                        Mirrored A4 (PVC)
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400">
                    {layout.mirrorPrint
                      ? 'Mirrored horizontally · Ready for PVC heat transfer'
                      : 'Left = Front (85.6×53.98mm) · Right = Back'}
                  </span>
                </div>

                <div className="w-full flex justify-center">
                  <canvas
                    ref={previewCanvasRef}
                    className="w-full max-w-[620px] h-auto rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.65)] bg-white"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 100% Print Scale Preview Modal */}
      {showFullScaleModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[92vh] rounded-2xl bg-[#0D1629] border border-white/15 p-4 flex flex-col gap-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white">
                100% Print Scale Preview · A4 Page {activePage + 1} of {totalPages}
              </h3>
              <button
                type="button"
                onClick={() => setShowFullScaleModal(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto flex justify-center bg-[#070D1B] rounded-xl p-4">
              <canvas
                ref={fullScaleCanvasRef}
                className="w-full max-w-[780px] h-auto rounded-lg bg-white shadow-xl"
              />
            </div>
          </div>
        </div>
      )}
      <TransactionPinModal
        isOpen={pinModalOpen}
        onClose={() => {
          if (pinSubmitting) return;
          setPinModalOpen(false);
          setPinModalError(null);
          setPendingExportAction(null);
        }}
        mode="authorize"
        hasTransactionPin={localHasPin}
        onPinUpdated={() => {
          setLocalHasPin(true);
          onPinUpdated?.();
        }}
        serviceLabel="Plastic ID Card Studio Export"
        targetSummary={pendingExportAction?.summary}
        amountFee={pendingExportAction?.fee}
        submitting={pinSubmitting}
        externalError={pinModalError}
        onClearExternalError={() => setPinModalError(null)}
        onConfirmPin={(enteredPin) => {
          const action = pendingExportAction;
          if (!action) return;
          setPinModalError(null);
          if (action.kind === 'single') {
            void executeDownloadSingleCardPdf(action.card, enteredPin);
          } else if (action.kind === 'a4_pdf') {
            void executeDownloadAllA4Pdf(action.forceMirror, enteredPin);
          } else if (action.kind === 'a4_print') {
            void executePrintAllA4(enteredPin);
          }
        }}
      />
    </section>
  );
}
