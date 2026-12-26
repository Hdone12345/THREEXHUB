import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { jsPDF } from 'jspdf';
import {
  AlertCircle,
  ArrowLeft,
  Bold,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  FileDown,
  FileText,
  Highlighter,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  Loader2,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  Printer,
  Redo2,
  RotateCcw,
  RotateCw,
  ScanText,
  SlidersHorizontal,
  Sparkles,
  Square,
  Stamp,
  Trash2,
  Type,
  Undo2,
  Wallet,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import {
  detectVerifyPlatformTextBoxesOnPage,
  openPdfUrlOrBlobInNewTab,
  stripVerifyPlatformFromPdfBytes,
} from '../utils/pdfActions';

const OCR_PDF_EDIT_FEE = 50;

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type EditorTool =
  | 'ocr_edit'
  | 'replace_photo'
  | 'select'
  | 'text'
  | 'whiteout'
  | 'highlight'
  | 'draw'
  | 'rect'
  | 'stamp';

export interface PdfAnnotation {
  id: string;
  page: number;
  type: 'text' | 'whiteout' | 'highlight' | 'draw' | 'rect' | 'stamp' | 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  color: string;
  bgColor?: string;
  fontSize?: number;
  bold?: boolean;
  strokeWidth?: number;
  opacity?: number;
  points?: Array<{ x: number; y: number }>;
  imageDataUrl?: string;
}

export interface OcrTextBlock {
  id: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  originalText: string;
  text: string;
  fontSize: number;
  bold: boolean;
  color: string;
  bgColor: string;
  autoBgColor: string;
  edited: boolean;
  source: 'pdf' | 'ocr' | 'manual';
}

export interface OcrPhotoSlot {
  id: string;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  bgColor: string;
  replacementDataUrl?: string | null;
  fitMode: 'cover' | 'contain';
  imgZoom: number;
  offsetX: number; // -0.5 to 0.5 fraction of slot width
  offsetY: number; // -0.5 to 0.5 fraction of slot height
  autoEnhance: boolean;
  source: 'pdf' | 'manual';
}

interface StudioHistorySnapshot {
  annotations: PdfAnnotation[];
  ocrBlocks: OcrTextBlock[];
  photoSlots: OcrPhotoSlot[];
}

export interface PdfStudioWalletTransaction {
  id: string;
  reference: string;
  type: 'SERVICE_DEBIT';
  description: string;
  amount: number;
  status: 'COMPLETED';
  timestamp: string;
}

export interface FullScreenPdfStudioProps {
  pdfBase64: string;
  filename: string;
  title?: string;
  subtitle?: string;
  reference?: string;
  authSessionToken?: string | null;
  walletBalance?: number;
  onWalletUpdated?: (newBalance: number, transaction?: PdfStudioWalletTransaction | null) => void;
  onOpenFundWallet?: () => void;
  onClose: () => void;
  onDownloadOriginal?: () => void;
  onPrintOriginal?: () => void;
  extraHeaderTabs?: React.ReactNode;
  biodataSummary?: Array<{ label: string; value: string }>;
}

type PrintPreset = 'original' | 'hd' | 'bw' | 'high_contrast';

const COLOR_SWATCHES = [
  '#0f172a',
  '#dc2626',
  '#0284c7',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#ffffff',
];

const HIGHLIGHT_SWATCHES = ['#facc15', '#4ade80', '#38bdf8', '#f472b6'];

const STAMP_PRESETS = [
  { label: 'VERIFIED ✓', color: '#059669' },
  { label: '3X HUB CERTIFIED', color: '#0284c7' },
  { label: 'ORIGINAL COPY', color: '#1d4ed8' },
  { label: 'PAID', color: '#16a34a' },
  { label: 'APPROVED', color: '#0d9488' },
  { label: 'CONFIDENTIAL', color: '#dc2626' },
];

function decodeBase64ToUint8Array(pdfBase64: string): Uint8Array {
  const cleaned = pdfBase64
    .replace(/^data:application\/pdf;base64,/i, '')
    .replace(/\s+/g, '');
  const binary = window.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function makeId(prefix = 'ann'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildFilterCss(brightness: number, contrast: number, preset: PrintPreset): string {
  if (preset === 'bw') {
    return `grayscale(100%) brightness(${brightness}%) contrast(${Math.min(200, contrast + 22)}%)`;
  }
  if (preset === 'high_contrast') {
    return `brightness(${brightness}%) contrast(${Math.min(200, contrast + 30)}%) saturate(115%)`;
  }
  if (preset === 'hd') {
    return `brightness(${Math.min(140, brightness + 3)}%) contrast(${Math.min(180, contrast + 12)}%) saturate(112%)`;
  }
  return `brightness(${brightness}%) contrast(${contrast}%)`;
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Samples the real background color around a text bounding box and the real ink color
 * inside the box from the rendered high-DPI PDF canvas so direct text replacement blends seamlessly.
 */
function sampleBoxColorsFromCanvas(
  canvas: HTMLCanvasElement | null,
  x: number,
  y: number,
  width: number,
  height: number,
  pageWidth: number,
  pageHeight: number
): { bgColor: string; color: string } {
  const fallback = { bgColor: '#ffffff', color: '#111827' };
  if (!canvas || !pageWidth || !pageHeight) return fallback;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return fallback;

  try {
    const sx = canvas.width / pageWidth;
    const sy = canvas.height / pageHeight;
    const cx = Math.max(0, Math.floor(x * sx));
    const cy = Math.max(0, Math.floor(y * sy));
    const cw = Math.max(4, Math.ceil(width * sx));
    const ch = Math.max(4, Math.ceil(height * sy));

    const pad = 4;
    const rx = Math.max(0, cx - pad);
    const ry = Math.max(0, cy - pad);
    const rw = Math.min(canvas.width - rx, cw + pad * 2);
    const rh = Math.min(canvas.height - ry, ch + pad * 2);
    if (rw <= 2 || rh <= 2) return fallback;

    const img = ctx.getImageData(rx, ry, rw, rh).data;
    const borderPixels: Array<{ r: number; g: number; b: number; lum: number }> = [];

    const pushPixel = (px: number, py: number, target: typeof borderPixels) => {
      const clampedX = Math.max(0, Math.min(rw - 1, px));
      const clampedY = Math.max(0, Math.min(rh - 1, py));
      const idx = (clampedY * rw + clampedX) * 4;
      const r = img[idx];
      const g = img[idx + 1];
      const b = img[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      target.push({ r, g, b, lum });
    };

    const stepX = Math.max(1, Math.floor(rw / 12));
    for (let px = 0; px < rw; px += stepX) {
      pushPixel(px, 0, borderPixels);
      pushPixel(px, rh - 1, borderPixels);
    }
    const stepY = Math.max(1, Math.floor(rh / 6));
    for (let py = 0; py < rh; py += stepY) {
      pushPixel(0, py, borderPixels);
      pushPixel(rw - 1, py, borderPixels);
    }

    if (borderPixels.length === 0) return fallback;
    borderPixels.sort((a, b) => a.lum - b.lum);
    // Pick the 70th percentile brightest perimeter pixel to avoid picking nearby glyph pixels
    const bgPick = borderPixels[Math.min(borderPixels.length - 1, Math.floor(borderPixels.length * 0.72))];
    const bgColor = rgbToHex(bgPick.r, bgPick.g, bgPick.b);

    // Sample interior ink pixels (those that contrast most strongly with bgPick)
    const inkCandidates: Array<{ r: number; g: number; b: number; diff: number }> = [];
    const innerStepX = Math.max(1, Math.floor(rw / 18));
    const innerStepY = Math.max(1, Math.floor(rh / 8));
    for (let py = Math.min(pad, rh - 1); py < Math.max(1, rh - pad); py += innerStepY) {
      for (let px = Math.min(pad, rw - 1); px < Math.max(1, rw - pad); px += innerStepX) {
        const idx = (py * rw + px) * 4;
        const r = img[idx];
        const g = img[idx + 1];
        const b = img[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const diff = Math.abs(lum - bgPick.lum);
        if (diff > 45) {
          inkCandidates.push({ r, g, b, diff });
        }
      }
    }

    let color = bgPick.lum < 120 ? '#ffffff' : '#111827';
    if (inkCandidates.length > 0) {
      inkCandidates.sort((a, b) => b.diff - a.diff);
      const top = inkCandidates.slice(0, Math.max(3, Math.ceil(inkCandidates.length * 0.25)));
      const avgR = top.reduce((s, p) => s + p.r, 0) / top.length;
      const avgG = top.reduce((s, p) => s + p.g, 0) / top.length;
      const avgB = top.reduce((s, p) => s + p.b, 0) / top.length;
      color = rgbToHex(avgR, avgG, avgB);
    }

    return { bgColor, color };
  } catch {
    return fallback;
  }
}

/**
 * Classifies whether a detected PDF image bounding box is an actual human portrait/passport photo
 * rather than a QR code, barcode, wide card background, emblem, or faint watermark.
 * Returns a positive score (> 0) ONLY for real portrait photos, or -1 to reject.
 */
function scorePortraitCandidate(
  canvas: HTMLCanvasElement | null,
  x: number,
  y: number,
  width: number,
  height: number,
  pageWidth: number,
  pageHeight: number
): number {
  if (!canvas || !pageWidth || !pageHeight) return -1;

  // Hard geometric bounds for a person's passport/ID portrait photo
  if (width < 40 || height < 46) return -1;
  const aspect = width / height;
  if (aspect > 1.18 || aspect < 0.45) return -1; // Rejects landscape card backgrounds, banners, and thin strips
  if (width > pageWidth * 0.52 || height > pageHeight * 0.52) return -1;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return -1;

  try {
    const sx = canvas.width / pageWidth;
    const sy = canvas.height / pageHeight;
    const cx = Math.max(0, Math.floor(x * sx));
    const cy = Math.max(0, Math.floor(y * sy));
    const cw = Math.min(canvas.width - cx, Math.max(6, Math.ceil(width * sx)));
    const ch = Math.min(canvas.height - cy, Math.max(6, Math.ceil(height * sy)));
    if (cw < 8 || ch < 8) return -1;

    const data = ctx.getImageData(cx, cy, cw, ch).data;
    const stepX = Math.max(1, Math.floor(cw / 26));
    const stepY = Math.max(1, Math.floor(ch / 26));

    let total = 0;
    let extremeBW = 0;
    let midtones = 0;
    let skinOrWarmTone = 0;
    let greenWatermark = 0;
    let lumSum = 0;
    let lumSqSum = 0;
    let hardEdges = 0;

    for (let py = 0; py < ch; py += stepY) {
      let prevLum = -1;
      for (let px = 0; px < cw; px += stepX) {
        const idx = (py * cw + px) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const sat = maxC - minC;
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;

        total += 1;
        lumSum += lum;
        lumSqSum += lum * lum;

        if (prevLum >= 0 && Math.abs(lum - prevLum) > 135) {
          hardEdges += 1;
        }
        prevLum = lum;

        // Pure stark black or pure white pixels (classic QR code / barcode signature)
        if ((lum < 42 || lum > 218) && sat < 22) {
          extremeBW += 1;
        }
        // Continuous photographic midtones (face, hair, studio backdrop, clothing)
        if (lum >= 35 && lum <= 212) {
          midtones += 1;
        }
        // Broad warm human skin / portrait tone range (all skin tones from deep brown to fair)
        if (r >= g && g >= b && r - b >= 6 && lum >= 24 && lum <= 222) {
          skinOrWarmTone += 1;
        }
        // Faint green watermark/seal pixels typical of Nigerian ID templates
        if (g > r + 10 && g > b + 6 && lum > 150) {
          greenWatermark += 1;
        }
      }
    }

    if (total === 0) return -1;

    const extremeBWFrac = extremeBW / total;
    const midtoneFrac = midtones / total;
    const warmFrac = skinOrWarmTone / total;
    const greenFrac = greenWatermark / total;
    const hardEdgeFrac = hardEdges / total;
    const meanLum = lumSum / total;
    const lumStd = Math.sqrt(Math.max(0, lumSqSum / total - meanLum * meanLum));

    // Reject QR codes & barcodes immediately (high stark black/white + checkerboard transitions + almost no midtones)
    if (extremeBWFrac > 0.62) return -1;
    if (midtoneFrac < 0.28) return -1;
    if (hardEdgeFrac > 0.22 && extremeBWFrac > 0.45) return -1;

    // Reject blank white boxes or faint washed-out watermarks / green crests
    if (meanLum > 228 || lumStd < 14) return -1;
    if (greenFrac > 0.42) return -1;

    // Score real human portrait photos strongly
    let score = midtoneFrac * 55 + warmFrac * 45 + Math.min(35, lumStd * 0.6) - extremeBWFrac * 60 - greenFrac * 40;

    // Standard passport/ID portrait proportion bonus (taller than wide, ~0.62–0.96 width/height)
    if (aspect >= 0.62 && aspect <= 0.96) {
      score += 24;
    } else if (aspect > 0.96 && aspect <= 1.06) {
      // Strictly square boxes need very strong portrait evidence so square QR/logos never slip through
      score -= 8;
    }

    return score > 22 ? score : -1;
  } catch {
    return -1;
  }
}

export default function FullScreenPdfStudio({
  pdfBase64,
  filename,
  title,
  subtitle,
  reference,
  authSessionToken,
  walletBalance,
  onWalletUpdated,
  onOpenFundWallet,
  onClose,
  onDownloadOriginal,
  onPrintOriginal,
  extraHeaderTabs,
  biodataSummary,
}: FullScreenPdfStudioProps) {
  const [viewerTab, setViewerTab] = useState<'studio' | 'native'>('studio');
  const [nativePdfUrl, setNativePdfUrl] = useState<string | null>(null);
  const [paidEditFingerprint, setPaidEditFingerprint] = useState<string | null>(null);
  const [chargeError, setChargeError] = useState<string | null>(null);

  // PDF document state
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pdfLoading, setPdfLoading] = useState(true);
  const [pdfError, setPdfError] = useState('');
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({
    width: 794,
    height: 1123,
  });

  // Viewport transform
  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [brightness, setBrightness] = useState<number>(100);
  const [contrast, setContrast] = useState<number>(100);
  const [printPreset, setPrintPreset] = useState<PrintPreset>('original');

  // Editor tools & annotations — default to direct Click-to-Edit OCR on PDF
  const [activeTool, setActiveTool] = useState<EditorTool>('ocr_edit');
  const [activeColor, setActiveColor] = useState<string>('#0f172a');
  const [highlightColor, setHighlightColor] = useState<string>('#facc15');
  const [fontSize, setFontSize] = useState<number>(18);
  const [strokeWidth, setStrokeWidth] = useState<number>(3);
  const [activeStampText, setActiveStampText] = useState<string>('VERIFIED ✓');
  const [activeStampColor, setActiveStampColor] = useState<string>('#059669');

  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [historyPast, setHistoryPast] = useState<StudioHistorySnapshot[]>([]);
  const [historyFuture, setHistoryFuture] = useState<StudioHistorySnapshot[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Direct On-PDF Interactive OCR Text Blocks
  const [ocrBlocks, setOcrBlocks] = useState<OcrTextBlock[]>([]);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [showTextGuides, setShowTextGuides] = useState<boolean>(true);
  const [showHintPill, setShowHintPill] = useState<boolean>(true);
  const scannedPageKeysRef = useRef<Set<string>>(new Set());
  const activeOcrJobRef = useRef<number>(0);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);

  // Direct Click-to-Replace Embedded PDF Photo Slots
  const [photoSlots, setPhotoSlots] = useState<OcrPhotoSlot[]>([]);
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const targetPhotoSlotIdRef = useRef<string | null>(null);
  const textEditSnapshotKeyRef = useRef<string | null>(null);
  const annotationsRef = useRef<PdfAnnotation[]>([]);
  const ocrBlocksRef = useRef<OcrTextBlock[]>([]);
  const photoSlotsRef = useRef<OcrPhotoSlot[]>([]);
  annotationsRef.current = annotations;
  ocrBlocksRef.current = ocrBlocks;
  photoSlotsRef.current = photoSlots;
  const photoPanRef = useRef<{
    slotId: string;
    startClientX: number;
    startClientY: number;
    origOffsetX: number;
    origOffsetY: number;
    slotW: number;
    slotH: number;
    snapshotPushed: boolean;
  } | null>(null);

  // Interactive pointer drag / draw state
  const [draftAnnotation, setDraftAnnotation] = useState<PdfAnnotation | null>(null);
  const dragStateRef = useRef<{
    mode: 'move' | 'draw' | 'box' | 'ocr_region' | 'photo_region' | null;
    annotationId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ mode: null, startX: 0, startY: 0, origX: 0, origY: 0 });

  // Right inspector panel — collapsed by default so the PDF fills the full screen
  const [isInspectorOpen, setIsInspectorOpen] = useState<boolean>(false);
  const [inspectorTab, setInspectorTab] = useState<'ocr' | 'edit' | 'export'>('ocr');

  // OCR progress & extracted full text
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStatusText, setOcrStatusText] = useState('');
  const [ocrText, setOcrText] = useState('');
  const [ocrCopied, setOcrCopied] = useState(false);
  const [refCopied, setRefCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageScrollRef = useRef<HTMLDivElement | null>(null);
  const imageUploadInputRef = useRef<HTMLInputElement | null>(null);
  const replacePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const loadedImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  // Auto-focus inline editor input whenever user clicks a text block on the PDF
  useEffect(() => {
    if (editingBlockId && inlineInputRef.current) {
      inlineInputRef.current.focus();
      inlineInputRef.current.select();
    }
  }, [editingBlockId]);

  // Reset per-block typing snapshot guard whenever user switches active text block
  useEffect(() => {
    textEditSnapshotKeyRef.current = null;
  }, [editingBlockId]);

  const captureCurrentSnapshot = useCallback(
    (): StudioHistorySnapshot => ({
      annotations: annotationsRef.current.map((a) => ({
        ...a,
        points: a.points ? a.points.map((pt) => ({ ...pt })) : undefined,
      })),
      ocrBlocks: ocrBlocksRef.current.map((b) => ({ ...b })),
      photoSlots: photoSlotsRef.current.map((p) => ({ ...p })),
    }),
    []
  );

  const pushHistorySnapshot = useCallback(() => {
    const snap = captureCurrentSnapshot();
    setHistoryPast((past) => [...past.slice(-39), snap]);
    setHistoryFuture([]);
  }, [captureCurrentSnapshot]);

  const handleUndo = useCallback(() => {
    setHistoryPast((past) => {
      if (past.length === 0) return past;
      const previous = past[past.length - 1];
      const currentSnap = captureCurrentSnapshot();
      setHistoryFuture((fut) => [currentSnap, ...fut.slice(0, 39)]);
      setAnnotations(previous.annotations);
      setOcrBlocks(previous.ocrBlocks);
      setPhotoSlots(previous.photoSlots);
      setEditingBlockId(null);
      setEditingPhotoId(null);
      setSelectedId(null);
      textEditSnapshotKeyRef.current = null;
      return past.slice(0, -1);
    });
  }, [captureCurrentSnapshot]);

  const handleRedo = useCallback(() => {
    setHistoryFuture((fut) => {
      if (fut.length === 0) return fut;
      const next = fut[0];
      const currentSnap = captureCurrentSnapshot();
      setHistoryPast((past) => [...past.slice(-39), currentSnap]);
      setAnnotations(next.annotations);
      setOcrBlocks(next.ocrBlocks);
      setPhotoSlots(next.photoSlots);
      setEditingBlockId(null);
      setEditingPhotoId(null);
      setSelectedId(null);
      textEditSnapshotKeyRef.current = null;
      return fut.slice(1);
    });
  }, [captureCurrentSnapshot]);

  // Keyboard shortcuts: Escape closes inline editor or modal, Ctrl/Cmd+Z undo, Ctrl+Y / Ctrl+Shift+Z redo, Delete removes selected
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (editingBlockId) {
          setEditingBlockId(null);
        } else if (editingPhotoId) {
          setEditingPhotoId(null);
        } else if (selectedId) {
          setSelectedId(null);
        } else {
          onClose();
        }
        return;
      }
      if (isTyping) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        e.preventDefault();
        handleRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        pushHistorySnapshot();
        setAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingBlockId, editingPhotoId, handleRedo, handleUndo, onClose, pushHistorySnapshot, selectedId]);

  // Create sanitized native Blob URL for "Original PDF View" tab & New Tab opening (strips any Verifyplatform text)
  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    const buildUrl = async () => {
      try {
        const bytes = decodeBase64ToUint8Array(pdfBase64);
        const { blob } = await stripVerifyPlatformFromPdfBytes(bytes);
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setNativePdfUrl(createdUrl);
      } catch {
        if (!cancelled) setNativePdfUrl(null);
      }
    };
    void buildUrl();
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [pdfBase64]);

  // Load PDF document via pdfjs-dist
  useEffect(() => {
    let cancelled = false;
    setPdfLoading(true);
    setPdfError('');
    scannedPageKeysRef.current.clear();
    setOcrBlocks([]);
    setEditingBlockId(null);
    setPhotoSlots([]);
    setEditingPhotoId(null);
    setHistoryPast([]);
    setHistoryFuture([]);

    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    const loadDoc = async () => {
      try {
        const bytes = decodeBase64ToUint8Array(pdfBase64);
        const loadingTask = pdfjsLib.getDocument({ data: bytes });
        activeTask = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        if (pdfDocRef.current) {
          void pdfDocRef.current.cleanup();
        }
        pdfDocRef.current = doc;
        setNumPages(doc.numPages);
        setCurrentPage(1);
        setPdfLoading(false);
      } catch (err) {
        if (!cancelled) {
          console.error('PDF Studio load error:', err);
          setPdfError('Unable to decode PDF into editor canvas. Switching to Original PDF View.');
          setViewerTab('native');
          setPdfLoading(false);
        }
      }
    };

    void loadDoc();

    return () => {
      cancelled = true;
      if (activeTask) {
        void activeTask.destroy().catch(() => null);
      }
      if (pdfDocRef.current) {
        void pdfDocRef.current.cleanup();
        pdfDocRef.current = null;
      }
    };
  }, [pdfBase64]);

  // Extract native PDF text items with exact page coordinates and group nearby words into clickable phrases
  const extractNativePdfBlocks = useCallback(
    async (
      page: pdfjsLib.PDFPageProxy,
      baseViewport: pdfjsLib.PageViewport,
      canvas: HTMLCanvasElement,
      pageNum: number
    ): Promise<OcrTextBlock[]> => {
      try {
        const content = await page.getTextContent();
        const rawItems: Array<{
          str: string;
          x: number;
          y: number;
          width: number;
          height: number;
          fontSize: number;
          bold: boolean;
        }> = [];

        for (const item of content.items) {
          if (!('str' in item)) continue;
          const text = item.str;
          if (!text || !text.trim()) continue;
          const tx = pdfjsLib.Util.transform(baseViewport.transform, item.transform);
          const fontH = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || 12;
          const x = tx[4];
          const y = tx[5] - fontH * 0.86;
          const width = Math.max(8, (item.width || text.length * fontH * 0.52) * baseViewport.scale);
          const height = Math.max(10, fontH * 1.15);
          const fontName = ('fontName' in item && typeof item.fontName === 'string' ? item.fontName : '').toLowerCase();
          const bold = fontName.includes('bold') || fontName.includes('black') || fontName.includes('heavy');

          if (x < -20 || y < -20 || x > baseViewport.width + 20 || y > baseViewport.height + 20) {
            continue;
          }
          rawItems.push({ str: text, x, y, width, height, fontSize: Math.max(8, Math.round(fontH)), bold });
        }

        if (rawItems.length === 0) return [];

        // Sort top-to-bottom, then left-to-right, and merge adjacent tokens on the same visual line
        rawItems.sort((a, b) => {
          const lineDiff = a.y - b.y;
          if (Math.abs(lineDiff) > Math.min(a.height, b.height) * 0.45) {
            return lineDiff;
          }
          return a.x - b.x;
        });

        const merged: typeof rawItems = [];
        for (const cur of rawItems) {
          const prev = merged[merged.length - 1];
          if (
            prev &&
            Math.abs(prev.y - cur.y) <= Math.max(prev.height, cur.height) * 0.4 &&
            cur.x - (prev.x + prev.width) >= -4 &&
            cur.x - (prev.x + prev.width) <= Math.max(prev.fontSize * 1.15, 14)
          ) {
            const gap = cur.x - (prev.x + prev.width);
            const needsSpace =
              gap > prev.fontSize * 0.16 &&
              !prev.str.endsWith(' ') &&
              !cur.str.startsWith(' ');
            const rightEdge = Math.max(prev.x + prev.width, cur.x + cur.width);
            prev.str = `${prev.str}${needsSpace ? ' ' : ''}${cur.str}`;
            prev.width = rightEdge - prev.x;
            prev.height = Math.max(prev.height, cur.height);
            prev.fontSize = Math.max(prev.fontSize, cur.fontSize);
            prev.bold = prev.bold || cur.bold;
          } else {
            merged.push({ ...cur });
          }
        }

        const pageW = Math.round(baseViewport.width);
        const pageH = Math.round(baseViewport.height);

        return merged
          .map<OcrTextBlock | null>((m) => {
            const cleanText = m.str.replace(/\s+/g, ' ').trim();
            if (!cleanText) return null;
            const sampled = sampleBoxColorsFromCanvas(
              canvas,
              m.x,
              m.y,
              m.width,
              m.height,
              pageW,
              pageH
            );
            return {
              id: makeId('txt'),
              page: pageNum,
              x: m.x,
              y: m.y,
              width: m.width,
              height: m.height,
              originalText: cleanText,
              text: cleanText,
              fontSize: m.fontSize,
              bold: m.bold,
              color: sampled.color,
              bgColor: sampled.bgColor,
              autoBgColor: sampled.bgColor,
              edited: false,
              source: 'pdf',
            };
          })
          .filter((b): b is OcrTextBlock => b !== null);
      } catch {
        return [];
      }
    },
    []
  );

  // Detect embedded photos/portraits/images on the PDF page with exact bounding boxes using PDF operator transforms
  const extractPdfPhotoSlots = useCallback(
    async (
      page: pdfjsLib.PDFPageProxy,
      baseViewport: pdfjsLib.PageViewport,
      canvas: HTMLCanvasElement,
      pageNum: number
    ): Promise<OcrPhotoSlot[]> => {
      try {
        const opList = await page.getOperatorList();
        const OPS = pdfjsLib.OPS;
        const pageW = Math.round(baseViewport.width);
        const pageH = Math.round(baseViewport.height);
        const rawBoxes: Array<{ x: number; y: number; width: number; height: number }> = [];

        let ctm: number[] = [1, 0, 0, 1, 0, 0];
        const stack: number[][] = [];

        for (let i = 0; i < opList.fnArray.length; i += 1) {
          const fn = opList.fnArray[i];
          const args = opList.argsArray[i];

          if (fn === OPS.save) {
            stack.push([...ctm]);
          } else if (fn === OPS.restore) {
            const popped = stack.pop();
            if (popped) ctm = popped;
          } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
            ctm = pdfjsLib.Util.transform(ctm, args as number[]);
          } else if (fn === OPS.paintFormXObjectBegin) {
            stack.push([...ctm]);
            if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length >= 6) {
              ctm = pdfjsLib.Util.transform(ctm, args[0] as number[]);
            }
          } else if (fn === OPS.paintFormXObjectEnd) {
            const popped = stack.pop();
            if (popped) ctm = popped;
          } else if (
            fn === OPS.paintImageXObject ||
            fn === OPS.paintInlineImageXObject ||
            fn === OPS.paintImageXObjectRepeat
          ) {
            const full = pdfjsLib.Util.transform(baseViewport.transform, ctm);
            const pts = [
              [full[4], full[5]],
              [full[0] + full[4], full[1] + full[5]],
              [full[2] + full[4], full[3] + full[5]],
              [full[0] + full[2] + full[4], full[1] + full[3] + full[5]],
            ];
            const xs = pts.map((p) => p[0]);
            const ys = pts.map((p) => p[1]);
            const minX = Math.max(0, Math.min(...xs));
            const minY = Math.max(0, Math.min(...ys));
            const maxX = Math.min(pageW, Math.max(...xs));
            const maxY = Math.min(pageH, Math.max(...ys));
            const width = maxX - minX;
            const height = maxY - minY;

            // Filter out tiny glyphs/icons, landscape card backgrounds, and full-page templates
            if (width < 40 || height < 46) continue;
            const ratio = width / height;
            if (ratio > 1.18 || ratio < 0.45) continue;
            if (width > pageW * 0.52 || height > pageH * 0.52) continue;

            rawBoxes.push({ x: minX, y: minY, width, height });
          }
        }

        // Deduplicate near-identical overlapping image draws
        const uniqueBoxes: typeof rawBoxes = [];
        for (const box of rawBoxes) {
          const isDup = uniqueBoxes.some((u) => {
            const ox = Math.max(0, Math.min(u.x + u.width, box.x + box.width) - Math.max(u.x, box.x));
            const oy = Math.max(0, Math.min(u.y + u.height, box.y + box.height) - Math.max(u.y, box.y));
            const inter = ox * oy;
            const minArea = Math.min(u.width * u.height, box.width * box.height);
            return minArea > 0 && inter / minArea > 0.72;
          });
          if (!isDup) {
            uniqueBoxes.push(box);
          }
        }

        // Score every candidate on the rendered canvas and keep ONLY actual human portrait photos
        // (strictly excluding QR codes, barcodes, emblems, logos, and green card backgrounds)
        const scoredPortraits = uniqueBoxes
          .map((box) => ({
            box,
            score: scorePortraitCandidate(canvas, box.x, box.y, box.width, box.height, pageW, pageH),
          }))
          .filter((entry) => entry.score > 0)
          .sort((a, b) => b.score - a.score);

        // Keep only the strongest human portrait match(es) — drop weak secondary emblems if a clear portrait exists
        const topScore = scoredPortraits[0]?.score ?? 0;
        const portraitOnly = scoredPortraits.filter(
          (entry, idx) => idx === 0 || entry.score >= topScore * 0.72
        );

        return portraitOnly.map(({ box: b }, idx) => {
          const sampled = sampleBoxColorsFromCanvas(canvas, b.x, b.y, b.width, b.height, pageW, pageH);
          return {
            id: makeId('photo'),
            page: pageNum,
            x: b.x,
            y: b.y,
            width: b.width,
            height: b.height,
            label: portraitOnly.length === 1 ? 'Passport Photo' : `Person Photo ${idx + 1}`,
            bgColor: sampled.bgColor || '#ffffff',
            replacementDataUrl: null,
            fitMode: 'cover',
            imgZoom: 1,
            offsetX: 0,
            offsetY: 0,
            autoEnhance: true,
            source: 'pdf',
          };
        });
      } catch {
        return [];
      }
    },
    []
  );

  // Run real Tesseract.js OCR with bounding boxes directly on the active PDF page canvas
  const runTesseractDirectOcr = useCallback(
    async (pageNum: number, targetPageW: number, targetPageH: number, isAuto = false) => {
      const canvas = baseCanvasRef.current;
      if (!canvas) return;

      const jobId = Date.now();
      activeOcrJobRef.current = jobId;
      setOcrRunning(true);
      setOcrProgress(10);
      setOcrStatusText('Detecting clickable text on PDF...');

      try {
        const Tesseract = await import('tesseract.js');
        const worker = await Tesseract.createWorker('eng', 1, {
          logger: (m) => {
            if (activeOcrJobRef.current !== jobId) return;
            if (typeof m.progress === 'number') {
              setOcrProgress(Math.min(96, Math.max(12, Math.round(12 + m.progress * 84))));
            }
            if (m.status) {
              setOcrStatusText(
                m.status === 'recognizing text'
                  ? 'Reading PDF text positions...'
                  : m.status.replace(/_/g, ' ')
              );
            }
          },
        });

        const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
        await worker.terminate();

        if (activeOcrJobRef.current !== jobId) return;

        const toPageX = targetPageW / canvas.width;
        const toPageY = targetPageH / canvas.height;

        const detectedBlocks: OcrTextBlock[] = [];
        const blocks = result?.data?.blocks || [];

        for (const block of blocks) {
          for (const para of block.paragraphs || []) {
            for (const line of para.lines || []) {
              const validWords = (line.words || []).filter(
                (w) => w.text && w.text.trim().length > 0 && (w.confidence ?? 0) >= 28
              );
              if (validWords.length === 0) continue;

              // Split a visual line into separate clickable phrases whenever there is a wide column gap
              const lineH = Math.max(8, (line.bbox.y1 - line.bbox.y0) * toPageY);
              const groups: Array<typeof validWords> = [];
              let currentGroup: typeof validWords = [];

              for (const word of validWords) {
                if (currentGroup.length === 0) {
                  currentGroup.push(word);
                  continue;
                }
                const prevWord = currentGroup[currentGroup.length - 1];
                const gapPx = (word.bbox.x0 - prevWord.bbox.x1) * toPageX;
                if (gapPx > Math.max(lineH * 1.45, 22)) {
                  groups.push(currentGroup);
                  currentGroup = [word];
                } else {
                  currentGroup.push(word);
                }
              }
              if (currentGroup.length > 0) {
                groups.push(currentGroup);
              }

              for (const grp of groups) {
                const phrase = grp.map((w) => w.text.trim()).join(' ').trim();
                if (!phrase) continue;
                const x0 = Math.min(...grp.map((w) => w.bbox.x0)) * toPageX;
                const y0 = Math.min(...grp.map((w) => w.bbox.y0)) * toPageY;
                const x1 = Math.max(...grp.map((w) => w.bbox.x1)) * toPageX;
                const y1 = Math.max(...grp.map((w) => w.bbox.y1)) * toPageY;
                const w = Math.max(14, x1 - x0);
                const h = Math.max(10, y1 - y0);

                // Skip huge noise boxes that cover half the page
                if (h > targetPageH * 0.25 || w > targetPageW * 0.96) continue;

                const sampled = sampleBoxColorsFromCanvas(
                  canvas,
                  x0,
                  y0,
                  w,
                  h,
                  targetPageW,
                  targetPageH
                );

                detectedBlocks.push({
                  id: makeId('ocr'),
                  page: pageNum,
                  x: x0,
                  y: y0,
                  width: w,
                  height: h,
                  originalText: phrase,
                  text: phrase,
                  fontSize: Math.max(8, Math.round(h * 0.84)),
                  bold: h >= 13,
                  color: sampled.color,
                  bgColor: sampled.bgColor,
                  autoBgColor: sampled.bgColor,
                  edited: false,
                  source: 'ocr',
                });
              }
            }
          }
        }

        const fullText = (result?.data?.text || '').trim();
        if (fullText) {
          setOcrText(fullText);
        } else if (detectedBlocks.length > 0) {
          setOcrText(detectedBlocks.map((b) => b.text).join('\n'));
        }

        if (detectedBlocks.length > 0) {
          setOcrBlocks((prev) => {
            // Keep edits on other pages and keep any already-edited blocks on this page
            const otherPages = prev.filter((b) => b.page !== pageNum);
            const editedOnThisPage = prev.filter((b) => b.page === pageNum && b.edited);
            const filteredNew = detectedBlocks.filter((nb) => {
              // Avoid placing a fresh unedited box directly on top of an already-edited block
              return !editedOnThisPage.some(
                (eb) =>
                  Math.abs(eb.x - nb.x) < 12 &&
                  Math.abs(eb.y - nb.y) < 12
              );
            });
            return [...otherPages, ...editedOnThisPage, ...filteredNew];
          });
          setShowTextGuides(true);
          setActiveTool('ocr_edit');
          setOcrProgress(100);
          setOcrStatusText(`${detectedBlocks.length} editable text fields ready`);
          if (!isAuto) {
            showToast(`${detectedBlocks.length} text fields detected — click any text on the PDF to edit.`);
          }
        } else {
          setOcrProgress(100);
          setOcrStatusText('No text blocks detected — double-click any text on the PDF to edit.');
          if (!isAuto) {
            showToast('Double-click or drag over any text on the PDF to edit it directly.');
          }
        }
      } catch (err) {
        console.error('Direct OCR error:', err);
        if (activeOcrJobRef.current === jobId) {
          setOcrStatusText('OCR scan paused — double-click or drag on any text to edit.');
        }
      } finally {
        if (activeOcrJobRef.current === jobId) {
          setOcrRunning(false);
        }
      }
    },
    [showToast]
  );

  // Render active PDF page onto high-DPI canvas and auto-detect clickable text
  const renderCurrentPage = useCallback(async () => {
    const doc = pdfDocRef.current;
    const canvas = baseCanvasRef.current;
    if (!doc || !canvas || viewerTab !== 'studio') return;

    try {
      const page = await doc.getPage(currentPage);
      const renderScale = 2.0; // Crisp 2x DPI for sharp editing, OCR, and export
      const viewport = page.getViewport({ scale: renderScale, rotation });
      const baseViewport = page.getViewport({ scale: 1.35, rotation });

      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);

      const nextW = Math.round(baseViewport.width);
      const nextH = Math.round(baseViewport.height);
      setPageSize({ width: nextW, height: nextH });

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();

      const renderTask = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      });
      await renderTask.promise;

      // Automatically remove any Verifyplatform watermark/footer/header text inside the PDF page
      try {
        const brandBoxes = await detectVerifyPlatformTextBoxesOnPage(page, viewport);
        for (const box of brandBoxes) {
          let bg = '#ffffff';
          try {
            const sx = Math.max(0, Math.min(canvas.width - 1, Math.floor(box.x - 3)));
            const sy = Math.max(0, Math.min(canvas.height - 1, Math.floor(box.y - 3)));
            const px = ctx.getImageData(sx, sy, 1, 1).data;
            bg = `rgb(${px[0]}, ${px[1]}, ${px[2]})`;
          } catch {
            bg = '#ffffff';
          }
          ctx.save();
          ctx.fillStyle = bg;
          ctx.fillRect(box.x, box.y, box.width, box.height);
          ctx.restore();
        }
      } catch {
        // Non-fatal
      }

      // Auto-populate clickable text blocks & clickable embedded photos once per (page, rotation)
      const scanKey = `${currentPage}_${rotation}`;
      if (!scannedPageKeysRef.current.has(scanKey)) {
        scannedPageKeysRef.current.add(scanKey);

        const [rawNativeBlocks, detectedPhotos] = await Promise.all([
          extractNativePdfBlocks(page, baseViewport, canvas, currentPage),
          extractPdfPhotoSlots(page, baseViewport, canvas, currentPage),
        ]);
        const nativeBlocks = rawNativeBlocks.filter(
          (b) => !/verify\s*platform/i.test(b.text)
        );

        if (detectedPhotos.length > 0) {
          setPhotoSlots((prev) => {
            const otherPages = prev.filter((p) => p.page !== currentPage);
            const alreadyReplaced = prev.filter((p) => p.page === currentPage && p.replacementDataUrl);
            const fresh = detectedPhotos.filter(
              (dp) =>
                !alreadyReplaced.some(
                  (rp) => Math.abs(rp.x - dp.x) < 16 && Math.abs(rp.y - dp.y) < 16
                )
            );
            return [...otherPages, ...alreadyReplaced, ...fresh];
          });
        }

        if (nativeBlocks.length >= 4) {
          setOcrBlocks((prev) => [
            ...prev.filter((b) => b.page !== currentPage),
            ...nativeBlocks,
          ]);
          setOcrText(nativeBlocks.map((b) => b.text).join('\n'));
          setOcrStatusText(`${nativeBlocks.length} editable text fields ready`);
        } else {
          // Raster / scanned PDF (like NIN Premium Slip / BVN Card): automatically run OCR bounding boxes!
          if (nativeBlocks.length > 0) {
            setOcrBlocks((prev) => [
              ...prev.filter((b) => b.page !== currentPage),
              ...nativeBlocks,
            ]);
          }
          void runTesseractDirectOcr(currentPage, nextW, nextH, true);
        }
      }
    } catch (err) {
      console.error('PDF page render error:', err);
    }
  }, [currentPage, rotation, viewerTab, extractNativePdfBlocks, extractPdfPhotoSlots, runTesseractDirectOcr]);

  useEffect(() => {
    if (!pdfLoading && !pdfError && viewerTab === 'studio') {
      void renderCurrentPage();
    }
  }, [pdfLoading, pdfError, viewerTab, renderCurrentPage]);

  // Auto-fit zoom on initial load
  const handleFitWidth = useCallback(() => {
    const container = stageScrollRef.current;
    if (!container || !pageSize.width) return;
    const availW = Math.max(320, container.clientWidth - 40);
    const nextZoom = Math.min(1.6, Math.max(0.45, Number((availW / pageSize.width).toFixed(2))));
    setZoom(nextZoom);
  }, [pageSize.width]);

  const handleFitPage = useCallback(() => {
    const container = stageScrollRef.current;
    if (!container || !pageSize.width || !pageSize.height) return;
    const availW = Math.max(320, container.clientWidth - 40);
    const availH = Math.max(320, container.clientHeight - 40);
    const scaleW = availW / pageSize.width;
    const scaleH = availH / pageSize.height;
    const nextZoom = Math.min(1.5, Math.max(0.4, Number(Math.min(scaleW, scaleH).toFixed(2))));
    setZoom(nextZoom);
  }, [pageSize.width, pageSize.height]);

  useEffect(() => {
    if (!pdfLoading && pageSize.width > 0) {
      handleFitWidth();
    }
  }, [pdfLoading, pageSize.width, handleFitWidth]);

  // Paint edited OCR text replacements AND manual annotations onto overlay / export canvas
  const drawAnnotationsToContext = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      targetWidth: number,
      targetHeight: number,
      pageNum: number,
      includeSelectionBox: boolean,
      extraDraft?: PdfAnnotation | null
    ) => {
      const sx = targetWidth / pageSize.width;
      const sy = targetHeight / pageSize.height;

      // 1. Render all direct on-PDF OCR text edits first so they seamlessly replace the underlying PDF text
      const editedBlocks = ocrBlocks.filter((b) => b.page === pageNum && b.edited);
      for (const blk of editedBlocks) {
        // Skip painting the currently actively typed block on screen (the live HTML input is rendered above it)
        if (includeSelectionBox && blk.id === editingBlockId) continue;

        ctx.save();
        const scaledFont = Math.max(7, Math.round(blk.fontSize * sx));
        ctx.font = `${blk.bold ? 'bold ' : ''}${scaledFont}px Inter, Arial, Helvetica, sans-serif`;
        const measuredW = blk.text ? ctx.measureText(blk.text).width : 0;
        const coverW = Math.max(blk.width * sx, measuredW + 4 * sx);
        const padX = 2.5 * sx;
        const padY = 1.8 * sy;

        if (blk.bgColor && blk.bgColor !== 'transparent') {
          ctx.fillStyle = blk.bgColor;
          ctx.fillRect(
            blk.x * sx - padX,
            blk.y * sy - padY,
            coverW + padX * 2,
            blk.height * sy + padY * 2
          );
        }

        if (blk.text) {
          ctx.fillStyle = blk.color;
          ctx.textBaseline = 'middle';
          ctx.fillText(blk.text, blk.x * sx, (blk.y + blk.height / 2) * sy);
        }
        ctx.restore();
      }

      // 1.5. Render all direct on-PDF replaced photos with clean frame clipping, smart cover/contain fit & auto-clarity
      const replacedPhotos = photoSlots.filter((p) => p.page === pageNum && p.replacementDataUrl);
      for (const slot of replacedPhotos) {
        if (!slot.replacementDataUrl) continue;
        const img = loadedImagesRef.current.get(slot.replacementDataUrl);
        if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight) continue;

        const dx = slot.x * sx;
        const dy = slot.y * sy;
        const dw = slot.width * sx;
        const dh = slot.height * sy;

        ctx.save();
        // Cover the original PDF photo cleanly with sampled/white backing so zero original edge pixels leak
        ctx.fillStyle = slot.bgColor || '#ffffff';
        ctx.fillRect(dx - 0.5 * sx, dy - 0.5 * sy, dw + 1 * sx, dh + 1 * sy);

        ctx.beginPath();
        ctx.rect(dx, dy, dw, dh);
        ctx.clip();

        const baseScale =
          slot.fitMode === 'contain'
            ? Math.min(dw / img.naturalWidth, dh / img.naturalHeight)
            : Math.max(dw / img.naturalWidth, dh / img.naturalHeight);
        const finalScale = baseScale * Math.max(0.5, slot.imgZoom);
        const drawW = img.naturalWidth * finalScale;
        const drawH = img.naturalHeight * finalScale;

        // Bias tall portraits slightly toward the upper third so faces & heads stay framed nicely
        const portraitBiasY =
          slot.fitMode === 'cover' && drawH > dh * 1.08 ? -(drawH - dh) * 0.18 : 0;
        const drawX = dx + (dw - drawW) / 2 + slot.offsetX * dw;
        const drawY = dy + (dh - drawH) / 2 + portraitBiasY + slot.offsetY * dh;

        if (slot.autoEnhance) {
          ctx.filter = 'brightness(104%) contrast(107%) saturate(105%)';
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, drawX, drawY, drawW, drawH);
        ctx.restore();
      }

      // 2. Render drawing/stamp/image/whiteout/highlight annotations
      const list = [
        ...annotations.filter((a) => a.page === pageNum),
        ...(extraDraft && extraDraft.page === pageNum ? [extraDraft] : []),
      ];

      for (const ann of list) {
        ctx.save();
        ctx.globalAlpha = ann.opacity ?? 1;

        if (ann.type === 'whiteout') {
          ctx.fillStyle = ann.bgColor || '#ffffff';
          ctx.fillRect(ann.x * sx, ann.y * sy, ann.width * sx, ann.height * sy);
        } else if (ann.type === 'highlight') {
          ctx.fillStyle = ann.color;
          ctx.globalAlpha = ann.opacity ?? 0.34;
          ctx.fillRect(ann.x * sx, ann.y * sy, ann.width * sx, ann.height * sy);
        } else if (ann.type === 'rect') {
          ctx.strokeStyle = ann.color;
          ctx.lineWidth = (ann.strokeWidth || 3) * sx;
          ctx.strokeRect(ann.x * sx, ann.y * sy, ann.width * sx, ann.height * sy);
        } else if (ann.type === 'draw' && ann.points && ann.points.length > 1) {
          ctx.strokeStyle = ann.color;
          ctx.lineWidth = (ann.strokeWidth || 3) * sx;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(ann.points[0].x * sx, ann.points[0].y * sy);
          for (let i = 1; i < ann.points.length; i += 1) {
            ctx.lineTo(ann.points[i].x * sx, ann.points[i].y * sy);
          }
          ctx.stroke();
        } else if (ann.type === 'text') {
          const scaledFont = Math.round((ann.fontSize || 18) * sx);
          ctx.font = `${ann.bold ? 'bold ' : ''}${scaledFont}px Inter, system-ui, sans-serif`;
          const lines = (ann.text || '').split('\n');
          const lineHeight = scaledFont * 1.28;
          const maxLineW = Math.max(
            60 * sx,
            ...lines.map((ln) => ctx.measureText(ln || ' ').width)
          );
          const totalH = Math.max(lineHeight, lines.length * lineHeight);
          const padX = 6 * sx;
          const padY = 4 * sy;

          if (ann.bgColor && ann.bgColor !== 'transparent') {
            ctx.fillStyle = ann.bgColor;
            ctx.fillRect(ann.x * sx - padX, ann.y * sy - padY, maxLineW + padX * 2, totalH + padY * 2);
          }
          ctx.fillStyle = ann.color;
          ctx.textBaseline = 'top';
          lines.forEach((line, idx) => {
            ctx.fillText(line, ann.x * sx, ann.y * sy + idx * lineHeight);
          });
        } else if (ann.type === 'stamp') {
          const scaledFont = Math.round((ann.fontSize || 18) * sx);
          ctx.font = `800 ${scaledFont}px Inter, system-ui, sans-serif`;
          const label = ann.text || 'VERIFIED ✓';
          const textW = ctx.measureText(label).width;
          const boxW = textW + 24 * sx;
          const boxH = scaledFont + 16 * sy;

          ctx.translate((ann.x + ann.width / 2) * sx, (ann.y + ann.height / 2) * sy);
          ctx.rotate(-0.08);
          ctx.fillStyle = 'rgba(255,255,255,0.88)';
          ctx.fillRect(-boxW / 2, -boxH / 2, boxW, boxH);
          ctx.strokeStyle = ann.color;
          ctx.lineWidth = 2.5 * sx;
          ctx.strokeRect(-boxW / 2, -boxH / 2, boxW, boxH);
          ctx.fillStyle = ann.color;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, 0, 1 * sy);
        } else if (ann.type === 'image' && ann.imageDataUrl) {
          const cached = loadedImagesRef.current.get(ann.imageDataUrl);
          if (cached && cached.complete) {
            ctx.drawImage(cached, ann.x * sx, ann.y * sy, ann.width * sx, ann.height * sy);
          }
        }

        if (includeSelectionBox && ann.id === selectedId) {
          ctx.restore();
          ctx.save();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(
            ann.x * sx - 4,
            ann.y * sy - 4,
            Math.max(24, ann.width) * sx + 8,
            Math.max(24, ann.height) * sy + 8
          );
        }

        ctx.restore();
      }
    },
    [annotations, editingBlockId, ocrBlocks, pageSize.height, pageSize.width, photoSlots, selectedId]
  );

  // Redraw overlay canvas whenever annotations, OCR edits, replaced photos, selection, or draft changes
  useEffect(() => {
    const overlay = overlayCanvasRef.current;
    if (!overlay || viewerTab !== 'studio') return;
    overlay.width = pageSize.width;
    overlay.height = pageSize.height;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    drawAnnotationsToContext(ctx, overlay.width, overlay.height, currentPage, true, draftAnnotation);
  }, [
    annotations,
    currentPage,
    draftAnnotation,
    drawAnnotationsToContext,
    editingBlockId,
    editingPhotoId,
    ocrBlocks,
    pageSize.height,
    pageSize.width,
    photoSlots,
    selectedId,
    viewerTab,
  ]);

  const commitAnnotations = useCallback(
    (updater: (prev: PdfAnnotation[]) => PdfAnnotation[]) => {
      pushHistorySnapshot();
      setAnnotations((prev) => updater(prev));
    },
    [pushHistorySnapshot]
  );

  const updateOcrBlock = (
    id: string,
    patch: Partial<OcrTextBlock>,
    historyMode: 'typing' | 'discrete' = 'discrete'
  ) => {
    if (historyMode === 'typing') {
      if (textEditSnapshotKeyRef.current !== id) {
        pushHistorySnapshot();
        textEditSnapshotKeyRef.current = id;
      }
    } else {
      pushHistorySnapshot();
      textEditSnapshotKeyRef.current = null;
    }
    setOcrBlocks((prev) =>
      prev.map((b) => (b.id === id ? { ...b, ...patch } : b))
    );
  };

  const resetOcrBlock = (id: string) => {
    pushHistorySnapshot();
    textEditSnapshotKeyRef.current = null;
    setOcrBlocks((prev) =>
      prev.flatMap((b) => {
        if (b.id !== id) return [b];
        if (b.source === 'manual') return [];
        return [
          {
            ...b,
            text: b.originalText,
            bgColor: b.autoBgColor,
            edited: false,
          },
        ];
      })
    );
    setEditingBlockId(null);
  };

  const updatePhotoSlot = (
    id: string,
    patch: Partial<OcrPhotoSlot>,
    recordHistory = true
  ) => {
    if (recordHistory) {
      pushHistorySnapshot();
    }
    setPhotoSlots((prev) =>
      prev.map((slot) => (slot.id === id ? { ...slot, ...patch } : slot))
    );
  };

  const resetPhotoSlot = (id: string) => {
    pushHistorySnapshot();
    setPhotoSlots((prev) =>
      prev.flatMap((slot) => {
        if (slot.id !== id) return [slot];
        if (slot.source === 'manual') return [];
        return [
          {
            ...slot,
            replacementDataUrl: null,
            fitMode: 'cover',
            imgZoom: 1,
            offsetX: 0,
            offsetY: 0,
            autoEnhance: true,
          },
        ];
      })
    );
    setEditingPhotoId(null);
    showToast('Original PDF photo restored.');
  };

  const triggerGalleryForPhotoSlot = (slotId: string, useCamera = false) => {
    targetPhotoSlotIdRef.current = slotId;
    if (useCamera && cameraPhotoInputRef.current) {
      cameraPhotoInputRef.current.click();
    } else if (replacePhotoInputRef.current) {
      replacePhotoInputRef.current.click();
    }
  };

  const handleReplacePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const slotId = targetPhotoSlotIdRef.current;
    if (!file || !slotId) return;

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      const img = new window.Image();
      img.onload = () => {
        loadedImagesRef.current.set(dataUrl, img);
        updatePhotoSlot(
          slotId,
          {
            replacementDataUrl: dataUrl,
            fitMode: 'cover',
            imgZoom: 1,
            offsetX: 0,
            offsetY: 0,
            autoEnhance: true,
          },
          true
        );
        setEditingBlockId(null);
        setEditingPhotoId(slotId);
        showToast('Photo replaced & auto-fitted neatly! Drag inside photo to adjust position.');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const getPointerCoords = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * pageSize.width;
    const y = ((e.clientY - rect.top) / rect.height) * pageSize.height;
    return { x, y };
  };

  const findAnnotationAt = (x: number, y: number): PdfAnnotation | null => {
    const pageAnns = annotations.filter((a) => a.page === currentPage);
    for (let i = pageAnns.length - 1; i >= 0; i -= 1) {
      const a = pageAnns[i];
      const pad = 10;
      const w = Math.max(28, a.width);
      const h = Math.max(24, a.height);
      if (x >= a.x - pad && x <= a.x + w + pad && y >= a.y - pad && y <= a.y + h + pad) {
        return a;
      }
    }
    return null;
  };

  const createManualDirectBlockAt = (x: number, y: number, width: number, height: number) => {
    const w = Math.max(70, width);
    const h = Math.max(18, height);
    const sampled = sampleBoxColorsFromCanvas(
      baseCanvasRef.current,
      x,
      y,
      w,
      h,
      pageSize.width,
      pageSize.height
    );
    const id = makeId('man');
    const newBlock: OcrTextBlock = {
      id,
      page: currentPage,
      x,
      y,
      width: w,
      height: h,
      originalText: '',
      text: '',
      fontSize: Math.max(10, Math.min(28, Math.round(h * 0.78))),
      bold: true,
      color: sampled.color,
      bgColor: sampled.bgColor,
      autoBgColor: sampled.bgColor,
      edited: true,
      source: 'manual',
    };
    pushHistorySnapshot();
    setOcrBlocks((prev) => [...prev, newBlock]);
    setEditingBlockId(id);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = getPointerCoords(e);

    if (activeTool === 'ocr_edit') {
      // Clicking outside closes the active inline editor / photo toolbar; dragging draws a custom text-replace box anywhere
      if (editingBlockId) {
        setEditingBlockId(null);
      }
      if (editingPhotoId) {
        setEditingPhotoId(null);
      }
      const id = makeId('ocr_drag');
      dragStateRef.current = {
        mode: 'ocr_region',
        annotationId: id,
        startX: x,
        startY: y,
        origX: x,
        origY: y,
      };
      setDraftAnnotation({
        id,
        page: currentPage,
        type: 'rect',
        x,
        y,
        width: 2,
        height: 2,
        color: '#38bdf8',
        strokeWidth: 1.5,
      });
      return;
    }

    if (activeTool === 'replace_photo') {
      if (editingBlockId) setEditingBlockId(null);
      if (editingPhotoId) setEditingPhotoId(null);
      const id = makeId('photo_drag');
      dragStateRef.current = {
        mode: 'photo_region',
        annotationId: id,
        startX: x,
        startY: y,
        origX: x,
        origY: y,
      };
      setDraftAnnotation({
        id,
        page: currentPage,
        type: 'rect',
        x,
        y,
        width: 2,
        height: 2,
        color: '#10b981',
        strokeWidth: 2,
      });
      return;
    }

    if (activeTool === 'select') {
      const hit = findAnnotationAt(x, y);
      if (hit) {
        setSelectedId(hit.id);
        setInspectorTab('edit');
        dragStateRef.current = {
          mode: 'move',
          annotationId: hit.id,
          startX: x,
          startY: y,
          origX: hit.x,
          origY: hit.y,
        };
      } else {
        setSelectedId(null);
        dragStateRef.current.mode = null;
      }
      return;
    }

    if (activeTool === 'text') {
      createManualDirectBlockAt(x, Math.max(4, y - 10), 140, Math.max(20, Math.round(fontSize * 1.25)));
      setActiveTool('ocr_edit');
      return;
    }

    if (activeTool === 'stamp') {
      const id = makeId();
      const newAnn: PdfAnnotation = {
        id,
        page: currentPage,
        type: 'stamp',
        x: Math.max(12, x - 75),
        y: Math.max(12, y - 20),
        width: 150,
        height: 40,
        text: activeStampText,
        color: activeStampColor,
        fontSize: 16,
      };
      commitAnnotations((prev) => [...prev, newAnn]);
      setSelectedId(id);
      setActiveTool('select');
      setIsInspectorOpen(true);
      setInspectorTab('edit');
      return;
    }

    if (activeTool === 'draw') {
      const id = makeId();
      dragStateRef.current = { mode: 'draw', annotationId: id, startX: x, startY: y, origX: x, origY: y };
      setDraftAnnotation({
        id,
        page: currentPage,
        type: 'draw',
        x,
        y,
        width: 1,
        height: 1,
        color: activeColor,
        strokeWidth,
        points: [{ x, y }],
      });
      return;
    }

    if (activeTool === 'whiteout' || activeTool === 'highlight' || activeTool === 'rect') {
      const id = makeId();
      dragStateRef.current = { mode: 'box', annotationId: id, startX: x, startY: y, origX: x, origY: y };
      setDraftAnnotation({
        id,
        page: currentPage,
        type: activeTool,
        x,
        y,
        width: 4,
        height: 4,
        color: activeTool === 'highlight' ? highlightColor : activeColor,
        bgColor: activeTool === 'whiteout' ? '#ffffff' : undefined,
        strokeWidth,
        opacity: activeTool === 'highlight' ? 0.36 : 1,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStateRef.current;
    if (!drag.mode) return;
    const { x, y } = getPointerCoords(e);

    if (drag.mode === 'move' && drag.annotationId) {
      const dx = x - drag.startX;
      const dy = y - drag.startY;
      setAnnotations((prev) =>
        prev.map((ann) => {
          if (ann.id !== drag.annotationId) return ann;
          if (ann.type === 'draw' && ann.points) {
            const deltaX = drag.origX + dx - ann.x;
            const deltaY = drag.origY + dy - ann.y;
            return {
              ...ann,
              x: ann.x + deltaX,
              y: ann.y + deltaY,
              points: ann.points.map((pt) => ({ x: pt.x + deltaX, y: pt.y + deltaY })),
            };
          }
          return {
            ...ann,
            x: drag.origX + dx,
            y: drag.origY + dy,
          };
        })
      );
      return;
    }

    if (drag.mode === 'draw') {
      setDraftAnnotation((prev) => {
        if (!prev || !prev.points) return prev;
        const pts = [...prev.points, { x, y }];
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        return {
          ...prev,
          x: minX,
          y: minY,
          width: Math.max(8, Math.max(...xs) - minX),
          height: Math.max(8, Math.max(...ys) - minY),
          points: pts,
        };
      });
      return;
    }

    if (drag.mode === 'box' || drag.mode === 'ocr_region' || drag.mode === 'photo_region') {
      const left = Math.min(drag.startX, x);
      const top = Math.min(drag.startY, y);
      const width = Math.abs(x - drag.startX);
      const height = Math.abs(y - drag.startY);
      setDraftAnnotation((prev) => (prev ? { ...prev, x: left, y: top, width, height } : prev));
    }
  };

  const handlePointerUp = () => {
    const drag = dragStateRef.current;
    if (drag.mode === 'ocr_region') {
      if (draftAnnotation && draftAnnotation.width >= 16 && draftAnnotation.height >= 10) {
        createManualDirectBlockAt(
          draftAnnotation.x,
          draftAnnotation.y,
          draftAnnotation.width,
          draftAnnotation.height
        );
      }
      setDraftAnnotation(null);
      dragStateRef.current.mode = null;
      return;
    }

    if (drag.mode === 'photo_region') {
      if (draftAnnotation && draftAnnotation.width >= 28 && draftAnnotation.height >= 28) {
        const sampled = sampleBoxColorsFromCanvas(
          baseCanvasRef.current,
          draftAnnotation.x,
          draftAnnotation.y,
          draftAnnotation.width,
          draftAnnotation.height,
          pageSize.width,
          pageSize.height
        );
        const slotId = makeId('photo_man');
        const newSlot: OcrPhotoSlot = {
          id: slotId,
          page: currentPage,
          x: draftAnnotation.x,
          y: draftAnnotation.y,
          width: draftAnnotation.width,
          height: draftAnnotation.height,
          label: 'Custom Photo',
          bgColor: sampled.bgColor || '#ffffff',
          replacementDataUrl: null,
          fitMode: 'cover',
          imgZoom: 1,
          offsetX: 0,
          offsetY: 0,
          autoEnhance: true,
          source: 'manual',
        };
        setPhotoSlots((prev) => [...prev, newSlot]);
        setEditingPhotoId(slotId);
        // Immediately trigger gallery picker so user can upload right away
        triggerGalleryForPhotoSlot(slotId, false);
      }
      setDraftAnnotation(null);
      dragStateRef.current.mode = null;
      return;
    }

    if (drag.mode === 'draw' || drag.mode === 'box') {
      if (draftAnnotation) {
        const finalAnn =
          draftAnnotation.width < 6 && draftAnnotation.height < 6 && draftAnnotation.type !== 'draw'
            ? { ...draftAnnotation, width: 120, height: 28 }
            : draftAnnotation;
        commitAnnotations((prev) => [...prev, finalAnn]);
        setSelectedId(finalAnn.id);
      }
      setDraftAnnotation(null);
    }
    dragStateRef.current.mode = null;
  };

  const handleCanvasDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (activeTool !== 'ocr_edit') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * pageSize.width;
    const y = ((e.clientY - rect.top) / rect.height) * pageSize.height;
    createManualDirectBlockAt(Math.max(4, x - 12), Math.max(4, y - 10), 130, 22);
  };

  // Upload image/logo/signature onto PDF page
  const handleInsertImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      const img = new window.Image();
      img.onload = () => {
        loadedImagesRef.current.set(dataUrl, img);
        const maxW = 180;
        const ratio = img.width > 0 ? img.height / img.width : 1;
        const w = Math.min(maxW, img.width || 140);
        const h = Math.max(40, Math.round(w * ratio));
        const id = makeId();
        const newAnn: PdfAnnotation = {
          id,
          page: currentPage,
          type: 'image',
          x: Math.round((pageSize.width - w) / 2),
          y: Math.round((pageSize.height - h) / 2),
          width: w,
          height: h,
          color: '#000000',
          imageDataUrl: dataUrl,
        };
        commitAnnotations((prev) => [...prev, newAnn]);
        setSelectedId(id);
        setActiveTool('select');
        setIsInspectorOpen(true);
        setInspectorTab('edit');
        showToast('Image inserted onto PDF page.');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Manual trigger to re-scan current PDF page with Tesseract OCR directly on the PDF
  const handleRunOcr = async () => {
    if (ocrRunning) return;
    setViewerTab('studio');
    setActiveTool('ocr_edit');
    setShowHintPill(true);
    await runTesseractDirectOcr(currentPage, pageSize.width, pageSize.height, false);
  };

  // Build composite high-res canvas (PDF base + CSS filters + OCR text edits + annotations)
  const buildCompositeCanvas = (): HTMLCanvasElement | null => {
    const base = baseCanvasRef.current;
    if (!base) return null;
    const out = document.createElement('canvas');
    out.width = base.width;
    out.height = base.height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.save();
    ctx.filter = buildFilterCss(brightness, contrast, printPreset);
    ctx.drawImage(base, 0, 0);
    ctx.restore();

    drawAnnotationsToContext(ctx, out.width, out.height, currentPage, false, null);
    return out;
  };

  const editedTextCount = ocrBlocks.filter((b) => b.edited || b.text !== b.originalText).length;
  const pageOcrBlocks = ocrBlocks.filter((b) => b.page === currentPage);
  const activeEditingBlock = pageOcrBlocks.find((b) => b.id === editingBlockId) || null;
  const pagePhotoSlots = photoSlots.filter((p) => p.page === currentPage);
  const replacedPhotoCount = photoSlots.filter((p) => Boolean(p.replacementDataUrl)).length;

  const hasCustomEdits =
    editedTextCount > 0 ||
    replacedPhotoCount > 0 ||
    annotations.length > 0 ||
    rotation !== 0 ||
    brightness !== 100 ||
    contrast !== 100 ||
    printPreset !== 'original';

  // Unique fingerprint of EVERY edit (even a single comma "," or period ".")
  const editFingerprint = useMemo(() => {
    if (!hasCustomEdits) return '';
    const editedBlocksSig = ocrBlocks
      .filter((b) => b.edited || b.text !== b.originalText)
      .map((b) => `${b.id}:${b.text}:${b.fontSize}:${b.bold}:${b.color}:${b.bgColor}:${Math.round(b.x)}:${Math.round(b.y)}`)
      .join('|');
    const photoSig = photoSlots
      .filter((p) => Boolean(p.replacementDataUrl))
      .map(
        (p) =>
          `${p.id}:${p.replacementDataUrl?.length || 0}:${p.imgZoom}:${p.offsetX}:${p.offsetY}:${p.fitMode}:${p.autoEnhance}`
      )
      .join('|');
    const annSig = annotations
      .map(
        (a) =>
          `${a.id}:${a.type}:${a.text || ''}:${Math.round(a.x)}:${Math.round(a.y)}:${Math.round(a.width)}:${Math.round(a.height)}:${a.color}:${a.points?.length || 0}`
      )
      .join('|');
    return `${editedBlocksSig}#${photoSig}#${annSig}#r${rotation}#b${brightness}#c${contrast}#p${printPreset}`;
  }, [hasCustomEdits, ocrBlocks, photoSlots, annotations, rotation, brightness, contrast, printPreset]);

  const isCurrentEditPaid = Boolean(editFingerprint && paidEditFingerprint === editFingerprint);

  // Atomically charges ₦50 from user's Cloud Wallet whenever ANY edit is present before download/print
  const ensureOcrEditFeeCharged = async (
    exportKind: 'pdf' | 'png' | 'print' | 'txt'
  ): Promise<{ ok: boolean; chargedNow: boolean; chargedAmount: number }> => {
    setChargeError(null);
    if (!hasCustomEdits) {
      return { ok: true, chargedNow: false, chargedAmount: 0 };
    }
    if (isCurrentEditPaid) {
      return { ok: true, chargedNow: false, chargedAmount: 0 };
    }

    try {
      const res = await apiFetch('/api/pdf-studio/charge-edit', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          exportKind,
          fileName: filename,
          reference: reference || '',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        chargedAmount?: number;
        walletBalance?: number;
        transaction?: PdfStudioWalletTransaction | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setChargeError(
          data.error ||
            `Insufficient wallet balance. ₦${OCR_PDF_EDIT_FEE} is required to download an edited PDF/document.`
        );
        return { ok: false, chargedNow: false, chargedAmount: 0 };
      }

      if (typeof data.walletBalance === 'number') {
        onWalletUpdated?.(data.walletBalance, data.transaction ?? null);
      }
      setPaidEditFingerprint(editFingerprint);
      return {
        ok: true,
        chargedNow: true,
        chargedAmount: typeof data.chargedAmount === 'number' ? data.chargedAmount : OCR_PDF_EDIT_FEE,
      };
    } catch {
      setChargeError('Network error while charging ₦50 OCR edit fee. Please try again.');
      return { ok: false, chargedNow: false, chargedAmount: 0 };
    }
  };

  const handleDownloadEditedPdf = async () => {
    setEditingBlockId(null);
    setEditingPhotoId(null);
    if (!hasCustomEdits && onDownloadOriginal) {
      onDownloadOriginal();
      return;
    }

    setExporting(true);
    try {
      const charge = await ensureOcrEditFeeCharged('pdf');
      if (!charge.ok) return;

      const composite = buildCompositeCanvas();
      if (!composite) {
        onDownloadOriginal?.();
        return;
      }
      const isLandscape = composite.width > composite.height;
      const pdf = new jsPDF({
        orientation: isLandscape ? 'landscape' : 'portrait',
        unit: 'px',
        format: [composite.width, composite.height],
      });
      const imgData = composite.toDataURL('image/png', 1.0);
      pdf.addImage(imgData, 'PNG', 0, 0, composite.width, composite.height);
      const outName = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
      pdf.save(outName);
      showToast(
        charge.chargedNow
          ? `₦${charge.chargedAmount} deducted · Saved ${outName}`
          : `Saved ${outName}`
      );
    } catch (err) {
      console.error('Export edited PDF error:', err);
      setChargeError('Could not generate edited PDF. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadPng = async () => {
    setEditingBlockId(null);
    setEditingPhotoId(null);
    setExporting(true);
    try {
      const charge = await ensureOcrEditFeeCharged('png');
      if (!charge.ok) return;

      const composite = buildCompositeCanvas();
      if (!composite) return;
      const link = document.createElement('a');
      link.href = composite.toDataURL('image/png', 1.0);
      link.download = filename.replace(/\.pdf$/i, '') + `-page${currentPage}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      showToast(
        charge.chargedNow
          ? `₦${charge.chargedAmount} deducted · High-res PNG downloaded.`
          : 'High-resolution PNG image downloaded.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handlePrintEdited = async () => {
    setEditingBlockId(null);
    setEditingPhotoId(null);
    if (!hasCustomEdits && onPrintOriginal) {
      onPrintOriginal();
      return;
    }

    setExporting(true);
    try {
      const charge = await ensureOcrEditFeeCharged('print');
      if (!charge.ok) return;

      const composite = buildCompositeCanvas();
      if (!composite) {
        onPrintOriginal?.();
        return;
      }
      if (charge.chargedNow) {
        showToast(`₦${charge.chargedAmount} deducted · Opening print preview...`);
      }
      const imgUrl = composite.toDataURL('image/png', 1.0);
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.opacity = '0';
      document.body.appendChild(iframe);
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (doc) {
        doc.open();
        doc.write(
          `<!doctype html><html><head><style>@page{margin:6mm;}body{margin:0;display:flex;justify-content:center;align-items:center;}img{max-width:100%;max-height:100vh;object-fit:contain;}</style></head><body><img src="${imgUrl}" onload="window.focus();window.print();" /></body></html>`
        );
        doc.close();
        window.setTimeout(() => iframe.remove(), 45_000);
      }
    } finally {
      setExporting(false);
    }
  };

  const handleCopyOcrText = () => {
    const combined =
      pageOcrBlocks.length > 0
        ? pageOcrBlocks.map((b) => b.text).filter(Boolean).join('\n')
        : ocrText.trim();
    if (!combined) return;
    void copyTextToClipboard(combined);
    setOcrCopied(true);
    window.setTimeout(() => setOcrCopied(false), 1800);
  };

  const handleDownloadOcrTxt = async () => {
    const combined =
      pageOcrBlocks.length > 0
        ? pageOcrBlocks.map((b) => b.text).filter(Boolean).join('\n')
        : ocrText.trim();
    if (!combined) return;
    if (hasCustomEdits) {
      setExporting(true);
      try {
        const charge = await ensureOcrEditFeeCharged('txt');
        if (!charge.ok) return;
        if (charge.chargedNow) {
          showToast(`₦${charge.chargedAmount} deducted · Downloaded OCR text.`);
        }
      } finally {
        setExporting(false);
      }
    }
    const blob = new Blob([combined], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.replace(/\.pdf$/i, '') + '-ocr.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const selectedAnnotation = annotations.find((a) => a.id === selectedId) || null;

  const updateSelected = (patch: Partial<PdfAnnotation>) => {
    if (!selectedId) return;
    setAnnotations((prev) => prev.map((a) => (a.id === selectedId ? { ...a, ...patch } : a)));
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    commitAnnotations((prev) => prev.filter((a) => a.id !== selectedId));
    setSelectedId(null);
  };

  return (
    <div className="fixed inset-0 z-[70] w-screen h-[100dvh] flex flex-col bg-[#060B17] text-slate-100 overflow-hidden print:hidden">
      {/* Hidden File Inputs for Image / Logo / Signature insertion & Direct Photo Replacement */}
      <input
        ref={imageUploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleInsertImageFile}
        className="hidden"
      />
      <input
        ref={replacePhotoInputRef}
        type="file"
        accept="image/*"
        onChange={handleReplacePhotoFileChange}
        className="hidden"
      />
      <input
        ref={cameraPhotoInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handleReplacePhotoFileChange}
        className="hidden"
      />

      {/* Sticky Top Header Bar — Always visible Back & Close buttons */}
      <header className="shrink-0 bg-[#0B1222] border-b border-white/10 px-2.5 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-bold text-xs cursor-pointer transition shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>

          <div className="min-w-0 hidden sm:block">
            <div className="flex items-center gap-2">
              <span className="text-xs sm:text-sm font-extrabold text-white truncate max-w-[260px]">
                {title || filename}
              </span>
              {reference && (
                <button
                  type="button"
                  onClick={() => {
                    void copyTextToClipboard(reference);
                    setRefCopied(true);
                    window.setTimeout(() => setRefCopied(false), 1600);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[10px] font-mono text-cyan-300 cursor-pointer shrink-0"
                  title="Copy reference"
                >
                  {refCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>#{reference}</span>
                </button>
              )}
            </div>
            {subtitle && (
              <p className="text-[11px] text-slate-400 truncate max-w-[320px]">{subtitle}</p>
            )}
          </div>
        </div>

        {/* Center View Mode Switcher */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="inline-flex p-0.5 rounded-xl bg-[#060B17] border border-white/10">
            <button
              type="button"
              onClick={() => setViewerTab('studio')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                viewerTab === 'studio'
                  ? 'bg-emerald-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <ScanText className="w-3.5 h-3.5" />
              <span>OCR Edit PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setViewerTab('native')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                viewerTab === 'native'
                  ? 'bg-sky-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Original PDF</span>
            </button>
          </div>
          {extraHeaderTabs}
        </div>

        {/* Right Primary Actions + Close Button */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleRunOcr()}
            disabled={ocrRunning || viewerTab !== 'studio'}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-amber-200 font-bold text-xs cursor-pointer transition disabled:opacity-45"
            title="Scan PDF text with OCR so you can click directly on text to edit it"
          >
            {ocrRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ScanText className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">
              {ocrRunning ? `Scanning ${ocrProgress}%` : 'Scan Text (OCR)'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handlePrintEdited()}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-white font-bold text-xs cursor-pointer transition disabled:opacity-50"
            title="Print PDF"
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden md:inline">
              {hasCustomEdits && !isCurrentEditPaid ? `Print (₦${OCR_PDF_EDIT_FEE})` : 'Print'}
            </span>
          </button>

          {nativePdfUrl && (
            <button
              type="button"
              onClick={() => openPdfUrlOrBlobInNewTab(nativePdfUrl)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 font-bold text-xs cursor-pointer transition"
              title="Open / View PDF in a new tab"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Open PDF</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              hasCustomEdits ? void handleDownloadEditedPdf() : onDownloadOriginal?.()
            }
            disabled={exporting}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs cursor-pointer transition disabled:opacity-50"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>
              {hasCustomEdits
                ? isCurrentEditPaid
                  ? 'Save Edited PDF'
                  : `Save Edited PDF (₦${OCR_PDF_EDIT_FEE})`
                : 'Download PDF'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setIsInspectorOpen((v) => !v)}
            className="p-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-slate-200 cursor-pointer transition"
            title={isInspectorOpen ? 'Hide Tools Panel' : 'Open Tools Panel'}
          >
            {isInspectorOpen ? (
              <PanelRightClose className="w-4 h-4" />
            ) : (
              <PanelRightOpen className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF viewer"
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 font-bold text-xs cursor-pointer transition"
          >
            <X className="w-4 h-4" />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>
      </header>

      {/* Secondary Studio Editing Toolbar (shown in OCR Edit PDF mode) */}
      {viewerTab === 'studio' && (
        <div className="shrink-0 bg-[#080F1E] border-b border-white/[0.08] px-2.5 sm:px-4 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {/* Prominent Full Undo / Redo right at the front of the OCR Toolbar */}
          <div className="inline-flex items-center gap-1 pr-2 border-r border-white/10 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={historyPast.length === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-slate-100 text-[11px] font-bold disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition whitespace-nowrap"
              title="Undo last OCR text, photo, or drawing change (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5 text-sky-300" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={historyFuture.length === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-slate-100 text-[11px] font-bold disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition whitespace-nowrap"
              title="Redo change (Ctrl+Y)"
            >
              <Redo2 className="w-3.5 h-3.5 text-emerald-300" />
              <span>Redo</span>
            </button>
          </div>

          {/* Primary Click-to-Edit OCR + Drawing & Editing Tools */}
          <div className="inline-flex items-center gap-1 pr-2 border-r border-white/10 shrink-0">
            {[
              { id: 'ocr_edit' as EditorTool, label: 'Edit Text & Photo', icon: ScanText },
              { id: 'replace_photo' as EditorTool, label: 'Change Photo', icon: Camera },
              { id: 'select' as EditorTool, label: 'Move', icon: MousePointer2 },
              { id: 'text' as EditorTool, label: 'Add Text', icon: Type },
              { id: 'whiteout' as EditorTool, label: 'Whiteout', icon: Eraser },
              { id: 'highlight' as EditorTool, label: 'Highlight', icon: Highlighter },
              { id: 'draw' as EditorTool, label: 'Draw / Sign', icon: PenTool },
              { id: 'rect' as EditorTool, label: 'Box', icon: Square },
              { id: 'stamp' as EditorTool, label: 'Stamp', icon: Stamp },
            ].map((tool) => {
              const Icon = tool.icon;
              const active = activeTool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => {
                    setActiveTool(tool.id);
                    if (tool.id !== 'ocr_edit') setEditingBlockId(null);
                    if (tool.id === 'replace_photo') {
                      setShowHintPill(true);
                      if (pagePhotoSlots.length === 1) {
                        // Single portrait photo on page: clicking Change Photo goes straight to gallery!
                        triggerGalleryForPhotoSlot(pagePhotoSlots[0].id, false);
                      } else if (pagePhotoSlots.length > 1) {
                        showToast('Tap the person photo on the PDF to open your gallery and replace it.');
                      } else {
                        showToast('Drag a box over the person photo on the PDF to replace it from gallery.');
                      }
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer whitespace-nowrap ${
                    active
                      ? tool.id === 'ocr_edit' || tool.id === 'replace_photo'
                        ? 'bg-emerald-400 text-slate-950 shadow-xs'
                        : 'bg-sky-400 text-slate-950 shadow-xs'
                      : 'bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 hover:text-white border border-white/[0.06]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tool.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => imageUploadInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 hover:text-white border border-white/[0.06] transition cursor-pointer whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
              <span>Add Photo</span>
            </button>
          </div>

          {/* Toggle Text Boxes Guide Visibility */}
          {activeTool === 'ocr_edit' && pageOcrBlocks.length > 0 && (
            <div className="inline-flex items-center gap-1 pr-2 border-r border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => setShowTextGuides((v) => !v)}
                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition cursor-pointer whitespace-nowrap ${
                  showTextGuides
                    ? 'bg-sky-500/20 border-sky-400/40 text-sky-200'
                    : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {showTextGuides ? `Text Boxes (${pageOcrBlocks.length})` : 'Show Text Boxes'}
              </button>
              {editedTextCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    pushHistorySnapshot();
                    setOcrBlocks((prev) =>
                      prev
                        .filter((b) => b.source !== 'manual')
                        .map((b) => ({
                          ...b,
                          text: b.originalText,
                          bgColor: b.autoBgColor,
                          edited: false,
                        }))
                    );
                    setEditingBlockId(null);
                    showToast('Reset all PDF text edits to original.');
                  }}
                  className="px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[10px] font-bold cursor-pointer whitespace-nowrap"
                >
                  Reset Text ({editedTextCount})
                </button>
              )}
            </div>
          )}

          {/* Color Quick Picker */}
          <div className="inline-flex items-center gap-1.5 pr-2 border-r border-white/10 shrink-0">
            {(activeTool === 'highlight' ? HIGHLIGHT_SWATCHES : COLOR_SWATCHES).map((c) => {
              const isPicked = (activeTool === 'highlight' ? highlightColor : activeColor) === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() =>
                    activeTool === 'highlight' ? setHighlightColor(c) : setActiveColor(c)
                  }
                  className={`w-5 h-5 rounded-full border cursor-pointer transition ${
                    isPicked ? 'ring-2 ring-sky-400 scale-110 border-white' : 'border-white/30'
                  }`}
                  style={{ backgroundColor: c }}
                  title={`Color ${c}`}
                />
              );
            })}
          </div>

          {/* Clear Drawings Button */}
          {annotations.length > 0 && (
            <div className="inline-flex items-center gap-1 pr-2 border-r border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => {
                  commitAnnotations(() => []);
                  setSelectedId(null);
                  showToast('Cleared all drawings & overlays.');
                }}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[11px] font-bold cursor-pointer"
                title="Clear drawings"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            </div>
          )}

          {/* Zoom & Rotate */}
          <div className="inline-flex items-center gap-1 pr-2 border-r border-white/10 shrink-0">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
              title="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] font-mono font-bold text-sky-300 w-11 text-center tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.6, Number((z + 0.15).toFixed(2))))}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
              title="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitWidth}
              className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[10px] font-bold text-slate-300 cursor-pointer"
            >
              Fit Width
            </button>
            <button
              type="button"
              onClick={handleFitPage}
              className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-[10px] font-bold text-slate-300 cursor-pointer"
            >
              Fit Screen
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 270) % 360)}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
              title="Rotate Left 90°"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
              title="Rotate Right 90°"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Multi-Page Switcher */}
          {numPages > 1 && (
            <div className="inline-flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => {
                  setEditingBlockId(null);
                  setCurrentPage((p) => Math.max(1, p - 1));
                }}
                className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono text-slate-200 px-1.5 tabular-nums">
                {currentPage} / {numPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= numPages}
                onClick={() => {
                  setEditingBlockId(null);
                  setCurrentPage((p) => Math.min(numPages, p + 1));
                }}
                className="p-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Split Workspace — Fills Remaining 100% Viewport Height */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Main Full-Screen PDF Viewport */}
        <div
          ref={stageScrollRef}
          className="flex-1 min-w-0 h-full overflow-auto bg-[#0D1526] flex flex-col items-center p-3 sm:p-5 relative"
        >
          {/* Compact Floating Live OCR Status / Instruction Banner */}
          {viewerTab === 'studio' &&
            !pdfLoading &&
            !pdfError &&
            (ocrRunning ||
              (showHintPill && (activeTool === 'ocr_edit' || activeTool === 'replace_photo'))) && (
              <div className="sticky top-0 z-30 mb-3 max-w-full inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[#091224]/95 border border-sky-400/35 shadow-xl text-[11px] text-slate-100 backdrop-blur-md">
                {ocrRunning ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                    <span className="font-semibold text-amber-200 truncate">
                      {ocrStatusText || 'Scanning PDF text...'} ({ocrProgress}%)
                    </span>
                  </>
                ) : activeTool === 'replace_photo' ? (
                  <>
                    <Camera className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-medium text-slate-200">
                      {pagePhotoSlots.length > 0
                        ? `Tap directly on any photo on the PDF (${pagePhotoSlots.length} detected) — or drag a box over a photo to upload from gallery`
                        : 'Drag a box over any photo on the PDF to open your gallery and replace it neatly'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowHintPill(false)}
                      className="p-0.5 rounded-full hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                      aria-label="Hide hint"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </>
                ) : (
                  <>
                    <ScanText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-medium text-slate-200">
                      Click any text to edit or tap the photo directly to change it from gallery
                      {pagePhotoSlots.length > 0 ? ` (${pagePhotoSlots.length} photo ready)` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowHintPill(false)}
                      className="p-0.5 rounded-full hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                      aria-label="Hide hint"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </>
                )}
              </div>
            )}

          {chargeError && (
            <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 max-w-lg w-[92%] px-4 py-3 rounded-2xl bg-[#1A0D14] border border-rose-500/60 text-rose-200 text-xs font-bold shadow-2xl flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="leading-snug">{chargeError}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenFundWallet && /insufficient|fund/i.test(chargeError) && (
                  <button
                    type="button"
                    onClick={() => {
                      setChargeError(null);
                      onOpenFundWallet();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-[11px] cursor-pointer"
                  >
                    <Wallet className="w-3 h-3" />
                    <span>Fund Wallet</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setChargeError(null)}
                  className="p-1 rounded-lg hover:bg-white/10 text-rose-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {toastMsg && (
            <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-extrabold text-xs shadow-2xl inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4" />
              <span>{toastMsg}</span>
            </div>
          )}

          {viewerTab === 'native' && nativePdfUrl ? (
            <iframe
              src={nativePdfUrl}
              title={filename}
              className="w-full h-full min-h-[calc(100dvh-110px)] rounded-xl border border-white/15 bg-white shadow-2xl"
            />
          ) : pdfLoading ? (
            <div className="m-auto flex flex-col items-center gap-3 text-slate-300">
              <Loader2 className="w-8 h-8 animate-spin text-sky-400" />
              <p className="text-sm font-semibold">Loading high-resolution PDF canvas...</p>
            </div>
          ) : pdfError ? (
            <div className="m-auto max-w-md p-5 rounded-2xl bg-[#0B1222] border border-amber-400/35 text-center space-y-3">
              <p className="text-sm font-bold text-amber-200">{pdfError}</p>
              <button
                type="button"
                onClick={() => setViewerTab('native')}
                className="px-4 py-2 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Open Original PDF View
              </button>
            </div>
          ) : (
            <div
              className="relative shadow-[0_24px_70px_rgba(0,0,0,0.65)] rounded-lg bg-white shrink-0 select-none"
              style={{
                width: Math.round(pageSize.width * zoom),
                height: Math.round(pageSize.height * zoom),
              }}
            >
              {/* Rendered High-DPI PDF Page Canvas */}
              <canvas
                ref={baseCanvasRef}
                className="w-full h-full block rounded-lg"
                style={{
                  filter: buildFilterCss(brightness, contrast, printPreset),
                }}
              />

              {/* Interactive Annotation & Edited-Text Overlay Canvas */}
              <canvas
                ref={overlayCanvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={handleCanvasDoubleClick}
                className={`absolute inset-0 w-full h-full touch-none rounded-lg ${
                  activeTool === 'ocr_edit'
                    ? 'cursor-text'
                    : activeTool === 'select'
                      ? 'cursor-default'
                      : activeTool === 'text'
                        ? 'cursor-text'
                        : 'cursor-crosshair'
                }`}
              />

              {/* Direct Click-to-Replace Embedded Photo Slots Directly ON the PDF */}
              {(activeTool === 'ocr_edit' || activeTool === 'replace_photo') && pagePhotoSlots.length > 0 && (
                <div className="absolute inset-0 pointer-events-none z-20">
                  {pagePhotoSlots.map((slot) => {
                    const isSelected = slot.id === editingPhotoId;
                    const hasReplaced = Boolean(slot.replacementDataUrl);
                    const leftPct = (slot.x / pageSize.width) * 100;
                    const topPct = (slot.y / pageSize.height) * 100;
                    const widthPct = (slot.width / pageSize.width) * 100;
                    const heightPct = (slot.height / pageSize.height) * 100;

                    return (
                      <div
                        key={slot.id}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                        className="pointer-events-auto absolute group"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* Clickable / Draggable Photo Frame */}
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingBlockId(null);
                            if (!hasReplaced) {
                              // Direct 1-tap gallery upload right on the photo!
                              setEditingPhotoId(slot.id);
                              triggerGalleryForPhotoSlot(slot.id, false);
                            } else {
                              setEditingPhotoId(slot.id);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setEditingPhotoId(slot.id);
                              triggerGalleryForPhotoSlot(slot.id, false);
                            }
                          }}
                          onPointerDown={(e) => {
                            if (!hasReplaced || !isSelected) return;
                            e.stopPropagation();
                            e.currentTarget.setPointerCapture(e.pointerId);
                            photoPanRef.current = {
                              slotId: slot.id,
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              origOffsetX: slot.offsetX,
                              origOffsetY: slot.offsetY,
                              slotW: Math.max(24, slot.width * zoom),
                              slotH: Math.max(24, slot.height * zoom),
                              snapshotPushed: false,
                            };
                          }}
                          onPointerMove={(e) => {
                            const pan = photoPanRef.current;
                            if (!pan || pan.slotId !== slot.id) return;
                            e.stopPropagation();
                            if (!pan.snapshotPushed) {
                              pushHistorySnapshot();
                              pan.snapshotPushed = true;
                            }
                            const dx = (e.clientX - pan.startClientX) / pan.slotW;
                            const dy = (e.clientY - pan.startClientY) / pan.slotH;
                            updatePhotoSlot(
                              slot.id,
                              {
                                offsetX: Math.max(-0.5, Math.min(0.5, pan.origOffsetX + dx)),
                                offsetY: Math.max(-0.5, Math.min(0.5, pan.origOffsetY + dy)),
                              },
                              false
                            );
                          }}
                          onPointerUp={(e) => {
                            if (photoPanRef.current?.slotId === slot.id) {
                              e.stopPropagation();
                              photoPanRef.current = null;
                            }
                          }}
                          title={
                            hasReplaced
                              ? isSelected
                                ? 'Drag inside photo to adjust framing — or use toolbar to change photo'
                                : 'Click to adjust or change photo'
                              : 'Click directly on photo to upload a new photo from gallery'
                          }
                          className={`w-full h-full rounded-[4px] transition flex items-end justify-center overflow-hidden ${
                            isSelected
                              ? 'ring-2 ring-emerald-400 border border-white/80 cursor-move'
                              : hasReplaced
                                ? 'border-2 border-emerald-400/80 hover:ring-2 hover:ring-emerald-300 cursor-pointer'
                                : activeTool === 'replace_photo'
                                  ? 'border-2 border-dashed border-emerald-400 bg-emerald-400/15 hover:bg-emerald-400/25 cursor-pointer'
                                  : showTextGuides
                                    ? 'border-2 border-dashed border-emerald-400/75 bg-emerald-400/[0.04] hover:bg-emerald-400/20 cursor-pointer'
                                    : 'border border-transparent hover:border-emerald-400 hover:bg-emerald-400/15 cursor-pointer'
                          }`}
                        >
                          {!hasReplaced && (
                            <span className="mb-1 px-1.5 py-0.5 rounded-md bg-slate-950/85 border border-emerald-400/60 text-[9px] font-extrabold text-emerald-300 inline-flex items-center gap-1 shadow-md whitespace-nowrap opacity-90 group-hover:opacity-100">
                              <Camera className="w-2.5 h-2.5" />
                              <span>Change Photo</span>
                            </span>
                          )}
                        </div>

                        {/* Floating Photo Adjust & Replace Mini-Toolbar */}
                        {isSelected && (
                          <div
                            className={`absolute left-0 ${
                              slot.y < 60 ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
                            } z-50 flex items-center gap-1 px-2 py-1 rounded-xl bg-[#091224]/95 border border-emerald-400/50 shadow-2xl whitespace-nowrap`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => triggerGalleryForPhotoSlot(slot.id, false)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-[10px] font-extrabold text-slate-950 cursor-pointer"
                              title="Pick a new photo from your gallery or computer"
                            >
                              <ImagePlus className="w-3 h-3" />
                              <span>{hasReplaced ? 'Gallery' : 'Choose Photo'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => triggerGalleryForPhotoSlot(slot.id, true)}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-[10px] font-bold text-sky-200 cursor-pointer"
                              title="Take a live photo with camera"
                            >
                              <Camera className="w-3 h-3" />
                            </button>

                            {hasReplaced && (
                              <>
                                <span className="w-px h-3.5 bg-white/15 mx-0.5" />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePhotoSlot(slot.id, {
                                      imgZoom: Math.max(0.6, Number((slot.imgZoom - 0.1).toFixed(2))),
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white cursor-pointer"
                                  title="Zoom out photo inside frame"
                                >
                                  -
                                </button>
                                <span className="text-[10px] font-mono text-emerald-300 tabular-nums px-0.5">
                                  {Math.round(slot.imgZoom * 100)}%
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePhotoSlot(slot.id, {
                                      imgZoom: Math.min(2.4, Number((slot.imgZoom + 0.1).toFixed(2))),
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white cursor-pointer"
                                  title="Zoom in photo inside frame"
                                >
                                  +
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePhotoSlot(slot.id, {
                                      fitMode: slot.fitMode === 'cover' ? 'contain' : 'cover',
                                      offsetX: 0,
                                      offsetY: 0,
                                      imgZoom: 1,
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold text-slate-200 cursor-pointer"
                                  title="Switch between Auto-Fill (Cover) and Full Image (Fit)"
                                >
                                  {slot.fitMode === 'cover' ? 'Fill' : 'Fit'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    updatePhotoSlot(slot.id, { autoEnhance: !slot.autoEnhance })
                                  }
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer ${
                                    slot.autoEnhance
                                      ? 'bg-amber-400/25 border border-amber-400/50 text-amber-200'
                                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                                  }`}
                                  title="Auto-brighten & sharpen photo clarity"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  <span>Clean</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => resetPhotoSlot(slot.id)}
                                  className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-[10px] font-bold text-rose-200 cursor-pointer"
                                  title="Restore original PDF photo"
                                >
                                  Reset
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => setEditingPhotoId(null)}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-[10px] font-extrabold text-white cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>Done</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Direct Click-to-Edit Interactive OCR Text Hitboxes Directly ON the PDF */}
              {activeTool === 'ocr_edit' && (
                <div className="absolute inset-0 pointer-events-none z-10">
                  {pageOcrBlocks.map((blk) => {
                    const isEditing = blk.id === editingBlockId;
                    if (isEditing) return null;
                    // Skip unedited stray OCR noise boxes whose center falls inside a detected photo frame
                    if (!blk.edited && pagePhotoSlots.length > 0) {
                      const cx = blk.x + blk.width / 2;
                      const cy = blk.y + blk.height / 2;
                      const insidePhoto = pagePhotoSlots.some(
                        (p) => cx >= p.x && cx <= p.x + p.width && cy >= p.y && cy <= p.y + p.height
                      );
                      if (insidePhoto) return null;
                    }
                    const leftPct = (blk.x / pageSize.width) * 100;
                    const topPct = (blk.y / pageSize.height) * 100;
                    const widthPct = (Math.max(18, blk.width) / pageSize.width) * 100;
                    const heightPct = (Math.max(12, blk.height) / pageSize.height) * 100;

                    return (
                      <button
                        key={blk.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingPhotoId(null);
                          setEditingBlockId(blk.id);
                        }}
                        title={`Click to edit: "${blk.text || blk.originalText}"`}
                        className={`pointer-events-auto absolute rounded-[3px] transition-colors cursor-text ${
                          blk.edited
                            ? 'border border-emerald-500/80 bg-emerald-400/10 hover:bg-emerald-400/20'
                            : showTextGuides
                              ? 'border border-dashed border-sky-500/45 bg-sky-400/[0.04] hover:border-sky-400 hover:bg-sky-400/20'
                              : 'border border-transparent hover:border-sky-400 hover:bg-sky-400/15'
                        }`}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`,
                        }}
                      />
                    );
                  })}

                  {/* Active Inline Text Editor Input + Floating Mini Toolbar Directly Over the Clicked PDF Text */}
                  {activeEditingBlock && (
                    <div
                      className="pointer-events-auto absolute z-40"
                      style={{
                        left: `${(activeEditingBlock.x / pageSize.width) * 100}%`,
                        top: `${(activeEditingBlock.y / pageSize.height) * 100}%`,
                        minWidth: `${(Math.max(60, activeEditingBlock.width) / pageSize.width) * 100}%`,
                        height: `${(Math.max(16, activeEditingBlock.height) / pageSize.height) * 100}%`,
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {/* Mini Floating Style Toolbar Right Above (or Below if near top) */}
                      <div
                        className={`absolute left-0 ${
                          activeEditingBlock.y < 52 ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
                        } z-50 flex items-center gap-1 px-2 py-1 rounded-xl bg-[#091224]/95 border border-sky-400/45 shadow-2xl whitespace-nowrap`}
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            updateOcrBlock(activeEditingBlock.id, {
                              fontSize: Math.max(7, activeEditingBlock.fontSize - 1),
                              edited: true,
                            })
                          }
                          className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white cursor-pointer"
                          title="Smaller text"
                        >
                          A-
                        </button>
                        <span className="text-[10px] font-mono text-sky-300 px-0.5 tabular-nums">
                          {activeEditingBlock.fontSize}
                        </span>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            updateOcrBlock(activeEditingBlock.id, {
                              fontSize: Math.min(56, activeEditingBlock.fontSize + 1),
                              edited: true,
                            })
                          }
                          className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white cursor-pointer"
                          title="Larger text"
                        >
                          A+
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            updateOcrBlock(activeEditingBlock.id, {
                              bold: !activeEditingBlock.bold,
                              edited: true,
                            })
                          }
                          className={`p-1 rounded cursor-pointer ${
                            activeEditingBlock.bold
                              ? 'bg-sky-400 text-slate-950'
                              : 'bg-white/10 text-slate-200 hover:bg-white/20'
                          }`}
                          title="Toggle Bold"
                        >
                          <Bold className="w-3 h-3" />
                        </button>

                        <span className="w-px h-3.5 bg-white/15 mx-0.5" />

                        {['#111827', '#dc2626', '#0369a1', '#047857'].map((ink) => (
                          <button
                            key={ink}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              updateOcrBlock(activeEditingBlock.id, { color: ink, edited: true })
                            }
                            className={`w-4 h-4 rounded-full border cursor-pointer ${
                              activeEditingBlock.color.toLowerCase() === ink
                                ? 'ring-2 ring-sky-400 border-white'
                                : 'border-white/30'
                            }`}
                            style={{ backgroundColor: ink }}
                            title="Text color"
                          />
                        ))}

                        <span className="w-px h-3.5 bg-white/15 mx-0.5" />

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            updateOcrBlock(activeEditingBlock.id, {
                              bgColor:
                                activeEditingBlock.bgColor === activeEditingBlock.autoBgColor
                                  ? '#ffffff'
                                  : activeEditingBlock.autoBgColor,
                              edited: true,
                            })
                          }
                          className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold text-slate-200 cursor-pointer"
                          title="Switch between auto-matched PDF background and pure white"
                        >
                          {activeEditingBlock.bgColor === activeEditingBlock.autoBgColor
                            ? 'BG: Auto'
                            : 'BG: White'}
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => resetOcrBlock(activeEditingBlock.id)}
                          className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-[10px] font-bold text-rose-200 cursor-pointer"
                          title="Restore original PDF text"
                        >
                          Reset
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setEditingBlockId(null)}
                          className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-emerald-400 hover:bg-emerald-300 text-[10px] font-extrabold text-slate-950 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>Done</span>
                        </button>
                      </div>

                      {/* Live Inline Text Input Matched to PDF Position, Font Size, Ink & Background */}
                      <input
                        ref={inlineInputRef}
                        type="text"
                        value={activeEditingBlock.text}
                        onChange={(e) =>
                          updateOcrBlock(
                            activeEditingBlock.id,
                            {
                              text: e.target.value,
                              edited: true,
                            },
                            'typing'
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            setEditingBlockId(null);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditingBlockId(null);
                          }
                        }}
                        style={{
                          backgroundColor:
                            activeEditingBlock.bgColor === 'transparent'
                              ? 'rgba(255,255,255,0.92)'
                              : activeEditingBlock.bgColor,
                          color: activeEditingBlock.color,
                          fontSize: `${Math.max(9, Math.round(activeEditingBlock.fontSize * zoom))}px`,
                          fontWeight: activeEditingBlock.bold ? 700 : 400,
                          minWidth: '100%',
                          width: `${Math.max(
                            Math.round(activeEditingBlock.width * zoom) + 18,
                            Math.round((activeEditingBlock.text.length + 2) * activeEditingBlock.fontSize * zoom * 0.62)
                          )}px`,
                          height: '100%',
                          lineHeight: 1.1,
                        }}
                        className="px-1 rounded-[3px] border-2 border-sky-400 shadow-lg outline-none font-sans"
                        placeholder="Type new text..."
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Collapsible OCR Field List + Edit Properties + Export Drawer */}
        {isInspectorOpen && (
          <aside className="w-[310px] sm:w-[350px] max-w-[92vw] shrink-0 h-full bg-[#0B1222] border-l border-white/10 flex flex-col z-30 max-lg:absolute max-lg:right-0 max-lg:top-0 max-lg:bottom-0 max-lg:shadow-2xl">
            {/* Drawer Tabs */}
            <div className="p-2 border-b border-white/10 grid grid-cols-3 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setInspectorTab('ocr')}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition ${
                  inspectorTab === 'ocr'
                    ? 'bg-amber-400 text-slate-950'
                    : 'bg-white/[0.04] text-slate-300 hover:text-white'
                }`}
              >
                <ScanText className="w-3.5 h-3.5" />
                <span>OCR Fields</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('edit')}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition ${
                  inspectorTab === 'edit'
                    ? 'bg-sky-400 text-slate-950'
                    : 'bg-white/[0.04] text-slate-300 hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Edit &amp; Enhance</span>
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('export')}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition ${
                  inspectorTab === 'export'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'bg-white/[0.04] text-slate-300 hover:text-white'
                }`}
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Export</span>
              </button>
            </div>

            {/* Drawer Scroll Body */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
              {inspectorTab === 'ocr' && (
                <>
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/30 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-amber-200 inline-flex items-center gap-1.5">
                        <ScanText className="w-4 h-4" />
                        <span>Direct On-PDF OCR</span>
                      </span>
                      <span className="text-[10px] font-mono text-amber-300">Page {currentPage}</span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      Click directly on any text on the PDF to edit it in place — or pick any detected field below to jump straight to it.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleRunOcr()}
                      disabled={ocrRunning}
                      className="w-full py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                    >
                      {ocrRunning ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Scanning... {ocrProgress}%</span>
                        </>
                      ) : (
                        <>
                          <ScanText className="w-4 h-4" />
                          <span>Re-Scan PDF Text (OCR)</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Direct Detected PDF Photos Quick-Replace Section */}
                  <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-400/30 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-emerald-200 inline-flex items-center gap-1.5">
                        <Camera className="w-4 h-4" />
                        <span>Replace Photo on PDF ({pagePhotoSlots.length})</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTool('replace_photo');
                          setIsInspectorOpen(false);
                          showToast('Drag over any photo on the PDF to replace it from gallery.');
                        }}
                        className="text-[10px] font-bold text-sky-300 hover:underline cursor-pointer"
                      >
                        + Draw Area
                      </button>
                    </div>
                    {pagePhotoSlots.length === 0 ? (
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        Click <strong className="text-emerald-300">Change Photo</strong> in the toolbar and drag over any photo on the PDF to upload a new photo directly from your gallery.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {pagePhotoSlots.map((slot) => (
                          <div
                            key={slot.id}
                            className={`flex items-center justify-between gap-2 p-2 rounded-xl border ${
                              slot.replacementDataUrl
                                ? 'bg-emerald-500/15 border-emerald-400/45'
                                : 'bg-[#070D1B] border-white/10'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {slot.replacementDataUrl ? (
                                <img
                                  src={slot.replacementDataUrl}
                                  alt={slot.label}
                                  className="w-8 h-8 rounded-lg object-cover border border-emerald-400/60 shrink-0"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center text-emerald-300 shrink-0">
                                  <ImageIcon className="w-4 h-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-[11px] font-bold text-white truncate">{slot.label}</p>
                                <p className="text-[10px] text-slate-400">
                                  {slot.replacementDataUrl ? 'Replaced · Auto-fitted' : 'Original PDF Photo'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => triggerGalleryForPhotoSlot(slot.id, false)}
                                className="px-2 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-[10px] cursor-pointer"
                              >
                                {slot.replacementDataUrl ? 'Change' : 'Upload'}
                              </button>
                              {slot.replacementDataUrl && (
                                <button
                                  type="button"
                                  onClick={() => resetPhotoSlot(slot.id)}
                                  className="px-1.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 font-bold text-[10px] cursor-pointer"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Clickable Detected PDF Text Fields List */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-200">
                        Detected Text on PDF ({pageOcrBlocks.length})
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCopyOcrText}
                          className="text-[10px] font-semibold text-sky-300 hover:underline cursor-pointer inline-flex items-center gap-1"
                        >
                          {ocrCopied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>{ocrCopied ? 'Copied' : 'Copy All'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadOcrTxt}
                          className="text-[10px] font-semibold text-emerald-300 hover:underline cursor-pointer"
                        >
                          .TXT
                        </button>
                      </div>
                    </div>

                    {pageOcrBlocks.length === 0 ? (
                      <div className="p-3 rounded-xl bg-[#070D1B] border border-white/10 text-[11px] text-slate-400">
                        {ocrRunning
                          ? 'Detecting text fields on this PDF...'
                          : 'Tap "Re-Scan PDF Text (OCR)" above or double-click anywhere on the PDF to edit text directly.'}
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
                        {pageOcrBlocks.map((blk) => (
                          <div
                            key={blk.id}
                            className={`p-2 rounded-xl border transition ${
                              blk.id === editingBlockId
                                ? 'bg-sky-500/15 border-sky-400'
                                : blk.edited
                                  ? 'bg-emerald-500/10 border-emerald-400/35'
                                  : 'bg-[#070D1B] border-white/10 hover:border-sky-400/40'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveTool('ocr_edit');
                                  setEditingBlockId(blk.id);
                                }}
                                className="text-[10px] font-bold text-sky-300 hover:underline cursor-pointer"
                              >
                                {blk.edited ? 'Edited on PDF' : 'Click to highlight on PDF'}
                              </button>
                              {blk.edited && (
                                <button
                                  type="button"
                                  onClick={() => resetOcrBlock(blk.id)}
                                  className="text-[10px] font-semibold text-rose-300 hover:underline cursor-pointer"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                            <input
                              type="text"
                              value={blk.text}
                              onFocus={() => {
                                setActiveTool('ocr_edit');
                                setEditingBlockId(blk.id);
                              }}
                              onChange={(e) =>
                                updateOcrBlock(
                                  blk.id,
                                  { text: e.target.value, edited: true },
                                  'typing'
                                )
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B1427] border border-white/10 text-xs text-white outline-none focus:border-sky-400"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Verified Biodata Reference Strip */}
                  {biodataSummary && biodataSummary.length > 0 && (
                    <div className="p-3 rounded-xl bg-[#070D1B] border border-emerald-400/25 space-y-2">
                      <p className="text-[11px] font-bold text-emerald-300">Verified Record Fields</p>
                      <div className="space-y-1.5">
                        {biodataSummary.map((item) => (
                          <div
                            key={item.label}
                            className="flex items-start justify-between gap-2 text-[11px] border-b border-white/[0.06] pb-1 last:border-b-0 last:pb-0"
                          >
                            <span className="text-slate-400 shrink-0">{item.label}</span>
                            <span className="font-bold text-slate-100 text-right break-words">
                              {item.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {inspectorTab === 'edit' && (
                <>
                  {/* Selected Element Editor */}
                  {selectedAnnotation ? (
                    <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-400/35 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sky-200 uppercase text-[11px]">
                          Edit Selected {selectedAnnotation.type}
                        </span>
                        <button
                          type="button"
                          onClick={deleteSelected}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-[10px] font-bold cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      </div>

                      {(selectedAnnotation.type === 'text' || selectedAnnotation.type === 'stamp') && (
                        <>
                          <div>
                            <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                              Text Content
                            </label>
                            <textarea
                              rows={2}
                              value={selectedAnnotation.text || ''}
                              onChange={(e) => updateSelected({ text: e.target.value })}
                              className="w-full p-2 rounded-lg bg-[#070D1B] border border-white/15 text-white text-xs outline-none focus:border-sky-400"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                                Font Size ({selectedAnnotation.fontSize || 18}px)
                              </label>
                              <input
                                type="range"
                                min={10}
                                max={56}
                                value={selectedAnnotation.fontSize || 18}
                                onChange={(e) => updateSelected({ fontSize: Number(e.target.value) })}
                                className="w-full accent-sky-400"
                              />
                            </div>
                            {selectedAnnotation.type === 'text' && (
                              <div>
                                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                                  Background Fill
                                </label>
                                <div className="flex gap-1">
                                  {['transparent', '#ffffff', '#fef08a', '#0f172a'].map((bg) => (
                                    <button
                                      key={bg}
                                      type="button"
                                      onClick={() => updateSelected({ bgColor: bg })}
                                      className={`w-6 h-6 rounded-md border text-[9px] font-bold cursor-pointer ${
                                        selectedAnnotation.bgColor === bg
                                          ? 'ring-2 ring-sky-400 border-white'
                                          : 'border-white/25'
                                      }`}
                                      style={{
                                        backgroundColor: bg === 'transparent' ? '#1e293b' : bg,
                                      }}
                                      title={bg}
                                    >
                                      {bg === 'transparent' ? '×' : ''}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </>
                      )}

                      {selectedAnnotation.type === 'image' && (
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                            Image Scale Width ({Math.round(selectedAnnotation.width)}px)
                          </label>
                          <input
                            type="range"
                            min={40}
                            max={500}
                            value={Math.round(selectedAnnotation.width)}
                            onChange={(e) => {
                              const newW = Number(e.target.value);
                              const ratio =
                                selectedAnnotation.width > 0
                                  ? selectedAnnotation.height / selectedAnnotation.width
                                  : 1;
                              updateSelected({ width: newW, height: Math.round(newW * ratio) });
                            }}
                            className="w-full accent-sky-400"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                          Color
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {COLOR_SWATCHES.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => updateSelected({ color: c })}
                              className={`w-6 h-6 rounded-full border cursor-pointer ${
                                selectedAnnotation.color === c
                                  ? 'ring-2 ring-sky-400 border-white'
                                  : 'border-white/25'
                              }`}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10 text-[11px] text-slate-300 space-y-1">
                      <p className="font-bold text-white">Direct Click-to-Edit PDF</p>
                      <p className="text-slate-400">
                        Use <strong className="text-emerald-300">Click Text to Edit</strong> to tap any word on the PDF and change it directly — or use Whiteout, Draw, and Stamps.
                      </p>
                    </div>
                  )}

                  {/* Tool Default Settings */}
                  <div className="p-3 rounded-xl bg-[#070D1B] border border-white/10 space-y-3">
                    <p className="text-[11px] font-bold text-slate-200">Tool Settings</p>
                    <div>
                      <label className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Text Size</span>
                        <span className="font-mono text-sky-300">{fontSize}px</span>
                      </label>
                      <input
                        type="range"
                        min={10}
                        max={48}
                        value={fontSize}
                        onChange={(e) => setFontSize(Number(e.target.value))}
                        className="w-full accent-sky-400"
                      />
                    </div>
                    <div>
                      <label className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Pen / Box Thickness</span>
                        <span className="font-mono text-sky-300">{strokeWidth}px</span>
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={12}
                        value={strokeWidth}
                        onChange={(e) => setStrokeWidth(Number(e.target.value))}
                        className="w-full accent-sky-400"
                      />
                    </div>
                  </div>

                  {/* Quick Official Stamps */}
                  <div className="p-3 rounded-xl bg-[#070D1B] border border-white/10 space-y-2">
                    <p className="text-[11px] font-bold text-slate-200">Quick Stamps (Click to Select)</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {STAMP_PRESETS.map((st) => (
                        <button
                          key={st.label}
                          type="button"
                          onClick={() => {
                            setActiveStampText(st.label);
                            setActiveStampColor(st.color);
                            setActiveTool('stamp');
                            showToast(`Stamp "${st.label}" selected — click on PDF to place.`);
                          }}
                          className={`px-2 py-1.5 rounded-lg border text-[10px] font-extrabold cursor-pointer transition ${
                            activeTool === 'stamp' && activeStampText === st.label
                              ? 'bg-sky-400/20 border-sky-400 text-white'
                              : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/10 text-slate-200'
                          }`}
                        >
                          {st.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Print Enhancement & Image Filters */}
                  <div className="p-3 rounded-xl bg-[#070D1B] border border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-bold text-slate-200">
                        Slip Clarity &amp; Print Enhance
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setBrightness(100);
                          setContrast(100);
                          setPrintPreset('original');
                          setRotation(0);
                        }}
                        className="text-[10px] font-semibold text-sky-300 hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[
                        { id: 'original' as PrintPreset, label: 'Original' },
                        { id: 'hd' as PrintPreset, label: 'Crisp HD' },
                        { id: 'high_contrast' as PrintPreset, label: 'High Contrast' },
                        { id: 'bw' as PrintPreset, label: 'B&W Print' },
                      ].map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setPrintPreset(preset.id)}
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                            printPreset === preset.id
                              ? 'bg-emerald-400 text-slate-950 border-emerald-400'
                              : 'bg-white/[0.03] text-slate-300 border-white/10 hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <div>
                      <label className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Brightness</span>
                        <span className="font-mono text-emerald-300">{brightness}%</span>
                      </label>
                      <input
                        type="range"
                        min={70}
                        max={140}
                        value={brightness}
                        onChange={(e) => setBrightness(Number(e.target.value))}
                        className="w-full accent-emerald-400"
                      />
                    </div>
                    <div>
                      <label className="flex justify-between text-[10px] text-slate-400 mb-1">
                        <span>Contrast</span>
                        <span className="font-mono text-emerald-300">{contrast}%</span>
                      </label>
                      <input
                        type="range"
                        min={70}
                        max={160}
                        value={contrast}
                        onChange={(e) => setContrast(Number(e.target.value))}
                        className="w-full accent-emerald-400"
                      />
                    </div>
                  </div>

                  {/* Active Edits Count */}
                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-slate-300">
                      <Layers className="w-3.5 h-3.5 text-sky-400" />
                      <span>Edits on Page {currentPage}</span>
                    </span>
                    <span className="font-mono font-bold text-sky-300">
                      {annotations.filter((a) => a.page === currentPage).length +
                        pageOcrBlocks.filter((b) => b.edited).length +
                        pagePhotoSlots.filter((p) => Boolean(p.replacementDataUrl)).length}
                    </span>
                  </div>
                </>
              )}

              {inspectorTab === 'export' && (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-400/30 space-y-2.5">
                    <p className="font-extrabold text-emerald-200">Save &amp; Print Center</p>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      Download your edited PDF with all direct text changes, stamps, signatures, and print enhancements applied — or export the original untouched PDF.
                    </p>
                    {hasCustomEdits && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] font-bold flex items-center justify-between gap-2">
                        <span>
                          {isCurrentEditPaid
                            ? 'Current edit paid (₦50)'
                            : `Edited document fee: ₦${OCR_PDF_EDIT_FEE}`}
                        </span>
                        {typeof walletBalance === 'number' && (
                          <span className="text-emerald-300 font-mono">
                            Bal: ₦{walletBalance.toLocaleString()}
                          </span>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleDownloadEditedPdf()}
                      className="w-full py-2.5 px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" />
                      <span>
                        {hasCustomEdits && !isCurrentEditPaid
                          ? `Download Edited PDF (₦${OCR_PDF_EDIT_FEE})`
                          : 'Download Edited PDF'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handleDownloadPng()}
                      className="w-full py-2.5 px-3 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                    >
                      <ImageIcon className="w-4 h-4" />
                      <span>
                        {hasCustomEdits && !isCurrentEditPaid
                          ? `Download High-Res PNG (₦${OCR_PDF_EDIT_FEE})`
                          : 'Download High-Res PNG Image'}
                      </span>
                    </button>

                    {onDownloadOriginal && (
                      <button
                        type="button"
                        onClick={onDownloadOriginal}
                        className="w-full py-2.5 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition"
                      >
                        <FileText className="w-4 h-4" />
                        <span>Download Original Official PDF (₦0)</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={exporting}
                      onClick={() => void handlePrintEdited()}
                      className="w-full py-2.5 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                    >
                      <Printer className="w-4 h-4" />
                      <span>
                        {hasCustomEdits
                          ? isCurrentEditPaid
                            ? 'Print Edited Slip'
                            : `Print Edited Slip (₦${OCR_PDF_EDIT_FEE})`
                          : 'Print Official PDF'}
                      </span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full py-2.5 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer transition"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Close PDF &amp; Return to Workspace</span>
                  </button>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
