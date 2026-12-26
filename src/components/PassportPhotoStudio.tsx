import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  CloudUpload,
  Columns2,
  Download,
  ExternalLink,
  FileImage,
  FileText,
  FlipHorizontal2,
  Grid,
  Loader2,
  Palette,
  Printer,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  SwitchCamera,
  Upload,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { apiFetch } from '../services/apiClient';
import { uploadPassportPhotoToFirebaseStorage } from '../services/cloudStorage';
import {
  applyStudioEnhance,
  buildPrintablePassportSheetCanvas,
  canvasToBlob,
  compositePassportWithBackground,
  downloadPrintablePassportSheet,
  downloadSinglePassport,
  PASSPORT_ASPECT_PRESETS,
  PASSPORT_BG_PRESETS,
  PASSPORT_PRINT_SHEET_LAYOUTS,
  removePassportBackground,
  renderCroppedPortraitCanvas,
  type PassportAspectPresetId,
  type PassportCropTransform,
  type PassportPaperSizeId,
  type PassportPrintSheetLayoutId,
  type PassportStudioAiAnalysis,
} from '../utils/passportStudioEngine';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

interface PassportPhotoStudioProps {
  userId: string;
  authSessionToken?: string | null;
  onBack: () => void;
  onSavedToCloud?: () => void;
}

const DEFAULT_TRANSFORM: PassportCropTransform = {
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  rotationDeg: 0,
  flipX: false,
  freeAspectRatio: 35 / 45,
};

function isValidHexColor(value: string): boolean {
  return /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(value.trim());
}

function normalizeHexInput(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '#FFFFFF';
  return trimmed.startsWith('#') ? trimmed.toUpperCase() : `#${trimmed.toUpperCase()}`;
}

export default function PassportPhotoStudio({
  userId,
  authSessionToken,
  onBack,
  onSavedToCloud,
}: PassportPhotoStudioProps) {
  // Source image/canvas state (supports Image upload, PDF rendered page, or Live Camera snapshot)
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [isLoadingFile, setIsLoadingFile] = useState<boolean>(false);

  // PDF multi-page state
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState<number>(0);
  const [pdfCurrentPage, setPdfCurrentPage] = useState<number>(1);
  const [isRenderingPdfPage, setIsRenderingPdfPage] = useState<boolean>(false);

  // Live Camera modal/capture state
  const [isCameraOpen, setIsCameraOpen] = useState<boolean>(false);
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  // Crop & framing controls
  const [aspectPreset, setAspectPreset] = useState<PassportAspectPresetId>('nigeria_intl');
  const [transform, setTransform] = useState<PassportCropTransform>(DEFAULT_TRANSFORM);
  const [showFaceGuide, setShowFaceGuide] = useState<boolean>(true);
  const [isDraggingCrop, setIsDraggingCrop] = useState<boolean>(false);
  const dragOriginRef = useRef<{
    clientX: number;
    clientY: number;
    startOffsetX: number;
    startOffsetY: number;
    boxWidth: number;
    boxHeight: number;
  } | null>(null);

  // AI Processing & Enhancement state
  const [aiAnalysis, setAiAnalysis] = useState<PassportStudioAiAnalysis | null>(null);
  const [bgRemoved, setBgRemoved] = useState<boolean>(false);
  const [aiEnhanced, setAiEnhanced] = useState<boolean>(false);
  const [edgeTolerance, setEdgeTolerance] = useState<number>(36);
  const [edgeFeather, setEdgeFeather] = useState<number>(3);
  const [isProcessingAi, setIsProcessingAi] = useState<boolean>(false);
  const [aiBusyLabel, setAiBusyLabel] = useState<string>('');
  const [showBeforeOriginal, setShowBeforeOriginal] = useState<boolean>(false);

  // Background color & studio vignette
  const [bgColorHex, setBgColorHex] = useState<string>('#FFFFFF');
  const [customHexDraft, setCustomHexDraft] = useState<string>('#FFFFFF');
  const [subtleStudioVignette, setSubtleStudioVignette] = useState<boolean>(false);

  // Printable sheet & Cloud Save state
  const [printSheetLayout, setPrintSheetLayout] = useState<PassportPrintSheetLayoutId>('single_row');
  const [singleRowCount, setSingleRowCount] = useState<number>(4);
  const [singleRowPaper, setSingleRowPaper] = useState<PassportPaperSizeId>('a4_landscape');
  const [pinnedRowSlots, setPinnedRowSlots] = useState<
    Array<{ canvas: HTMLCanvasElement; thumbUrl: string } | null>
  >(() => Array(7).fill(null));
  const [sheetPreviewUrl, setSheetPreviewUrl] = useState<string>('');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isSavingCloud, setIsSavingCloud] = useState<boolean>(false);
  const [cloudProgress, setCloudProgress] = useState<number>(0);
  const [savedCloudUrl, setSavedCloudUrl] = useState<string | null>(null);

  // Feedback alerts
  const [studioError, setStudioError] = useState<string | null>(null);
  const [studioNotice, setStudioNotice] = useState<string | null>(null);

  // Canvas refs for interactive preview and final processed output
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Memoized intermediate cropped portrait canvas
  const croppedCanvas = useMemo(() => {
    if (!sourceCanvas) return null;
    return renderCroppedPortraitCanvas(sourceCanvas, aspectPreset, transform);
  }, [sourceCanvas, aspectPreset, transform]);

  // Memoized processed foreground canvas (applies background removal + AI enhance cleanly)
  const processedForegroundCanvas = useMemo(() => {
    if (!croppedCanvas) return null;
    let working = croppedCanvas;
    if (bgRemoved) {
      working = removePassportBackground(working, {
        analysis: aiAnalysis,
        tolerance: edgeTolerance,
        feather: edgeFeather,
      });
    }
    if (aiEnhanced) {
      working = applyStudioEnhance(working, aiAnalysis);
    }
    return working;
  }, [croppedCanvas, bgRemoved, aiEnhanced, aiAnalysis, edgeTolerance, edgeFeather]);

  // Memoized final composited passport photo canvas
  const finalPassportCanvas = useMemo(() => {
    if (!processedForegroundCanvas) return null;
    if (!bgRemoved) {
      return processedForegroundCanvas;
    }
    return compositePassportWithBackground(processedForegroundCanvas, bgColorHex, {
      subtleStudioVignette,
    });
  }, [processedForegroundCanvas, bgRemoved, bgColorHex, subtleStudioVignette]);

  const activePresetMeta = useMemo(
    () =>
      PASSPORT_ASPECT_PRESETS.find((p) => p.id === aspectPreset) || PASSPORT_ASPECT_PRESETS[0],
    [aspectPreset]
  );

  // Paint active preview canvas (either Before original or After studio output)
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    const displaySource = showBeforeOriginal ? croppedCanvas : finalPassportCanvas;
    if (!canvas || !displaySource) return;

    if (canvas.width !== displaySource.width || canvas.height !== displaySource.height) {
      canvas.width = displaySource.width;
      canvas.height = displaySource.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(displaySource, 0, 0);
  }, [croppedCanvas, finalPassportCanvas, showBeforeOriginal]);

  // Keep a lightweight live preview of the printable passport sheet synced (debounced)
  useEffect(() => {
    if (!finalPassportCanvas) {
      setSheetPreviewUrl('');
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        const { canvas } = buildPrintablePassportSheetCanvas(
          finalPassportCanvas,
          printSheetLayout,
          aspectPreset,
          printSheetLayout === 'single_row'
            ? {
                photosInRow: singleRowCount,
                paperSize: singleRowPaper,
                rows: 1,
                slotCanvases: pinnedRowSlots.map((s) => s?.canvas ?? null),
              }
            : undefined
        );
        // Downscale preview thumbnail for fast smooth UI
        const thumb = document.createElement('canvas');
        const maxThumbDim = 560;
        const scale = Math.min(1, maxThumbDim / Math.max(canvas.width, canvas.height));
        thumb.width = Math.max(120, Math.round(canvas.width * scale));
        thumb.height = Math.max(90, Math.round(canvas.height * scale));
        const tCtx = thumb.getContext('2d');
        if (tCtx) {
          tCtx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
          setSheetPreviewUrl(thumb.toDataURL('image/jpeg', 0.85));
        }
      } catch {
        setSheetPreviewUrl('');
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    finalPassportCanvas,
    printSheetLayout,
    aspectPreset,
    singleRowCount,
    singleRowPaper,
    pinnedRowSlots,
  ]);

  // Stop live camera stream safely
  const stopCameraStream = useCallback(() => {
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);

  const startCamera = useCallback(
    async (facing: 'user' | 'environment') => {
      stopCameraStream();
      setCameraError(null);
      setIsStartingCamera(true);
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('Camera access is not supported in this browser. Please upload a photo instead.');
        }
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facing },
              width: { ideal: 1280 },
              height: { ideal: 1280 },
            },
            audio: false,
          });
        } catch {
          // Fallback to any available camera if facingMode constraint is rejected
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
        cameraStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        if (raw.toLowerCase().includes('denied') || raw.toLowerCase().includes('permission')) {
          setCameraError(
            'Camera permission was denied. Please allow camera access in your browser settings or upload a photo file.'
          );
        } else {
          setCameraError(
            'Could not open camera on this device. Please ensure no other app is using it or upload a photo.'
          );
        }
      } finally {
        setIsStartingCamera(false);
      }
    },
    [stopCameraStream]
  );

  useEffect(() => {
    if (isCameraOpen) {
      void startCamera(cameraFacing);
    } else {
      stopCameraStream();
    }
  }, [isCameraOpen, cameraFacing, startCamera, stopCameraStream]);

  const resetProcessingForNewImage = useCallback(() => {
    setTransform(DEFAULT_TRANSFORM);
    setAiAnalysis(null);
    setBgRemoved(false);
    setAiEnhanced(false);
    setShowBeforeOriginal(false);
    setSavedCloudUrl(null);
    setStudioError(null);
    setStudioNotice(null);
  }, []);

  const handleCaptureCameraPhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Camera preview is still warming up. Please try capturing again.');
      return;
    }
    const snap = document.createElement('canvas');
    snap.width = video.videoWidth;
    snap.height = video.videoHeight;
    const ctx = snap.getContext('2d');
    if (!ctx) return;

    // Mirror snapshot cleanly when using front selfie camera so output matches preview
    if (cameraFacing === 'user') {
      ctx.translate(snap.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, snap.width, snap.height);

    setPdfDoc(null);
    setPdfPageCount(0);
    setPdfCurrentPage(1);
    setSourceCanvas(snap);
    setSourceLabel('Live Camera Capture');
    resetProcessingForNewImage();
    setIsCameraOpen(false);
    stopCameraStream();
  };

  // Render a specific PDF page onto a high-res canvas
  const renderPdfPageToSource = useCallback(
    async (doc: pdfjsLib.PDFDocumentProxy, pageNum: number, fileName: string) => {
      setIsRenderingPdfPage(true);
      setStudioError(null);
      try {
        const clampedPage = Math.max(1, Math.min(doc.numPages, pageNum));
        const page = await doc.getPage(clampedPage);
        const viewport = page.getViewport({ scale: 2.2 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not initialize canvas for PDF rendering.');

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        }).promise;

        setPdfCurrentPage(clampedPage);
        setSourceCanvas(canvas);
        setSourceLabel(`${fileName} (Page ${clampedPage}/${doc.numPages})`);
        resetProcessingForNewImage();
      } catch (err) {
        console.error('PDF render error:', err);
        setStudioError('Could not render that PDF page. Please try another PDF or an image file.');
      } finally {
        setIsRenderingPdfPage(false);
      }
    },
    [resetProcessingForNewImage]
  );

  // Handle JPG / PNG / WEBP / PDF file upload
  const handleFileUpload = async (file: File | null | undefined) => {
    if (!file) return;
    setStudioError(null);
    setStudioNotice(null);
    setIsLoadingFile(true);

    try {
      const lowerName = file.name.toLowerCase();
      const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');

      if (isPdf) {
        const buffer = await file.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        const loadedPdf = await loadingTask.promise;
        setPdfDoc(loadedPdf);
        setPdfPageCount(loadedPdf.numPages);
        await renderPdfPageToSource(loadedPdf, 1, file.name);
        setStudioNotice(
          loadedPdf.numPages > 1
            ? `PDF loaded (${loadedPdf.numPages} pages). Zoom and drag to crop the passport face cleanly.`
            : 'PDF rendered cleanly. Zoom and drag to frame the passport photo.'
        );
        return;
      }

      if (
        !['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type.toLowerCase()) &&
        !/\.(jpe?g|png|webp)$/i.test(lowerName)
      ) {
        setStudioError('Unsupported file format. Please upload a JPG, PNG, WEBP, or PDF file.');
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Could not decode image file.'));
          el.src = objectUrl;
        });

        // Cap working canvas at 2200px max side for fast, ultra-crisp performance on mobile & desktop
        const maxSide = 2200;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
        canvas.height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable.');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        setPdfDoc(null);
        setPdfPageCount(0);
        setPdfCurrentPage(1);
        setSourceCanvas(canvas);
        setSourceLabel(file.name);
        resetProcessingForNewImage();
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    } catch (err) {
      console.error('Passport file load error:', err);
      setStudioError('Could not load this file. Please try a standard JPG, PNG, WEBP, or PDF document.');
    } finally {
      setIsLoadingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  // Drag-to-pan handlers on preview stage
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!sourceCanvas) return;
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingCrop(true);
    dragOriginRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startOffsetX: transform.offsetX,
      startOffsetY: transform.offsetY,
      boxWidth: Math.max(1, rect.width),
      boxHeight: Math.max(1, rect.height),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCrop || !dragOriginRef.current) return;
    const origin = dragOriginRef.current;
    const dx = (e.clientX - origin.clientX) / origin.boxWidth;
    const dy = (e.clientY - origin.clientY) / origin.boxHeight;
    setTransform((prev) => ({
      ...prev,
      offsetX: Math.max(-1.2, Math.min(1.2, Number((origin.startOffsetX + dx).toFixed(4)))),
      offsetY: Math.max(-1.2, Math.min(1.2, Number((origin.startOffsetY + dy).toFixed(4)))),
    }));
  };

  const handlePointerUp = () => {
    setIsDraggingCrop(false);
    dragOriginRef.current = null;
  };

  // Call stateless backend route POST /api/passport/enhance powered by server-side Gemini API
  const runGeminiPassportAction = async (mode: 'remove_bg' | 'enhance' | 'both') => {
    if (!croppedCanvas) {
      setStudioError('Upload a photo/PDF or capture with your camera first.');
      return;
    }

    setStudioError(null);
    setStudioNotice(null);
    setIsProcessingAi(true);
    setAiBusyLabel(
      mode === 'remove_bg'
        ? 'Gemini AI is detecting hair & subject edges...'
        : mode === 'enhance'
          ? 'Gemini AI is balancing studio lighting & facial clarity...'
          : 'Gemini AI is removing background & enhancing portrait...'
    );

    try {
      // Send a compact high-clarity JPEG (max 768px) to /api/passport/enhance for fast Gemini analysis
      const sendCanvas = document.createElement('canvas');
      const maxDim = 768;
      const scale = Math.min(1, maxDim / Math.max(croppedCanvas.width, croppedCanvas.height));
      sendCanvas.width = Math.max(160, Math.round(croppedCanvas.width * scale));
      sendCanvas.height = Math.max(160, Math.round(croppedCanvas.height * scale));
      const sCtx = sendCanvas.getContext('2d');
      if (sCtx) {
        sCtx.drawImage(croppedCanvas, 0, 0, sendCanvas.width, sendCanvas.height);
      }
      const dataUrl = sendCanvas.toDataURL('image/jpeg', 0.88);
      const imageBase64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;

      const resp = await apiFetch('/api/passport/enhance', {
        method: 'POST',
        tokenOverride: authSessionToken ?? undefined,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType: 'image/jpeg',
          mode,
          aspectPreset: activePresetMeta.dimensionsLabel,
        }),
      });

      const json = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        analysis?: PassportStudioAiAnalysis;
      } | null;

      if (!resp.ok || !json?.ok || !json.analysis) {
        throw new Error(
          json?.error || 'Could not reach the AI Passport enhancement service. Please try again.'
        );
      }

      const analysis = json.analysis;
      setAiAnalysis(analysis);
      setEdgeTolerance(analysis.recommendedTolerance);
      setEdgeFeather(analysis.edgeSoftness);

      if (mode === 'remove_bg' || mode === 'both') {
        setBgRemoved(true);
      }
      if (mode === 'enhance' || mode === 'both') {
        setAiEnhanced(true);
      }
      setShowBeforeOriginal(false);
      setSavedCloudUrl(null);
      setStudioNotice(analysis.qualitySummary);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not complete AI processing right now. Please try again.';
      setStudioError(msg);
    } finally {
      setIsProcessingAi(false);
      setAiBusyLabel('');
    }
  };

  // Background color selection handlers
  const handleSelectBgHex = (hex: string) => {
    const normalized = normalizeHexInput(hex);
    setBgColorHex(normalized);
    setCustomHexDraft(normalized);
    setSavedCloudUrl(null);
    if (!bgRemoved && croppedCanvas) {
      // Automatically engage clean background cutout if user picks a studio backdrop color
      setBgRemoved(true);
    }
  };

  const handleCustomHexChange = (raw: string) => {
    setCustomHexDraft(raw);
    const normalized = normalizeHexInput(raw);
    if (isValidHexColor(normalized)) {
      setBgColorHex(normalized);
      setSavedCloudUrl(null);
      if (!bgRemoved && croppedCanvas) {
        setBgRemoved(true);
      }
    }
  };

  // Exports (100% client-side, zero Vercel storage)
  const handleDownloadSingle = async (format: 'png' | 'jpeg') => {
    if (!finalPassportCanvas) return;
    setIsExporting(true);
    setStudioError(null);
    try {
      await downloadSinglePassport(finalPassportCanvas, format, activePresetMeta.id);
      setStudioNotice(`Downloaded high-res ${format.toUpperCase()} passport photo.`);
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Download failed. Please try again.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleTogglePinRowSlot = (slotIndex: number) => {
    if (!finalPassportCanvas || slotIndex < 0 || slotIndex >= 7) return;
    setPinnedRowSlots((prev) => {
      const next = [...prev];
      if (next[slotIndex]) {
        next[slotIndex] = null;
        return next;
      }
      // Clone current final passport canvas into this Row 1 slot so user can mix different portraits
      const clone = document.createElement('canvas');
      clone.width = finalPassportCanvas.width;
      clone.height = finalPassportCanvas.height;
      const ctx = clone.getContext('2d');
      if (ctx) {
        ctx.drawImage(finalPassportCanvas, 0, 0);
      }
      const thumb = document.createElement('canvas');
      thumb.width = 96;
      thumb.height = Math.max(96, Math.round((96 * clone.height) / Math.max(1, clone.width)));
      const tCtx = thumb.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(clone, 0, 0, thumb.width, thumb.height);
      }
      next[slotIndex] = {
        canvas: clone,
        thumbUrl: thumb.toDataURL('image/jpeg', 0.82),
      };
      return next;
    });
  };

  const handleDownloadSheet = async (format: 'pdf' | 'jpeg') => {
    if (!finalPassportCanvas) return;
    setIsExporting(true);
    setStudioError(null);
    try {
      await downloadPrintablePassportSheet(
        finalPassportCanvas,
        printSheetLayout,
        aspectPreset,
        format,
        printSheetLayout === 'single_row'
          ? {
              photosInRow: singleRowCount,
              paperSize: singleRowPaper,
              rows: 1,
              slotCanvases: pinnedRowSlots.map((s) => s?.canvas ?? null),
            }
          : undefined
      );
      setStudioNotice(
        printSheetLayout === 'single_row'
          ? `Downloaded Row 1 passport sheet (${singleRowCount} photo${singleRowCount > 1 ? 's' : ''} · ${format.toUpperCase()}).`
          : `Downloaded printable passport sheet (${format.toUpperCase()}).`
      );
    } catch (err) {
      setStudioError(err instanceof Error ? err.message : 'Sheet export failed. Please try again.');
    } finally {
      setIsExporting(false);
    }
  };

  // Optional direct browser -> Firebase Storage save
  const handleSaveToFirebaseCloud = async () => {
    if (!finalPassportCanvas) return;
    setIsSavingCloud(true);
    setCloudProgress(5);
    setStudioError(null);
    setStudioNotice(null);

    try {
      const blob = await canvasToBlob(finalPassportCanvas, 'image/png', 0.98);
      const res = await uploadPassportPhotoToFirebaseStorage({
        userId,
        blob,
        aspectLabel: activePresetMeta.shortLabel,
        bgHex: bgRemoved ? bgColorHex : 'Original',
        onProgress: (pct) => setCloudProgress(pct),
      });

      if (!res.ok || !res.record?.downloadURL) {
        throw new Error(res.error || 'Could not upload passport photo to Firebase Storage.');
      }

      setSavedCloudUrl(res.record.downloadURL);
      setStudioNotice('Passport photo saved permanently to your 3X Hub Firebase Cloud & History.');
      onSavedToCloud?.();
    } catch (err) {
      setStudioError(
        err instanceof Error
          ? err.message
          : 'Could not save to cloud right now. You can still download locally.'
      );
    } finally {
      setIsSavingCloud(false);
    }
  };

  const previewAspectCss = useMemo(() => {
    if (aspectPreset === 'us_visa') return '1 / 1';
    if (aspectPreset === 'free') {
      const ratio = transform.freeAspectRatio || 35 / 45;
      return `${ratio.toFixed(3)} / 1`;
    }
    return '35 / 45';
  }, [aspectPreset, transform.freeAspectRatio]);

  return (
    <section className="space-y-4">
      {/* Top Studio Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0D1629] border border-white/10 text-slate-100 hover:bg-[#13203C] hover:border-sky-400/30 font-semibold text-sm transition cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-sky-400" />
          <span>Back to Services</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsCameraOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs sm:text-sm shadow-sm shadow-emerald-500/25 transition cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            <span>Live Camera</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs sm:text-sm shadow-sm shadow-sky-500/25 transition cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Image / PDF</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
            onChange={(e) => void handleFileUpload(e.target.files?.[0])}
            className="hidden"
          />
        </div>
      </div>

      {/* Main Studio Shell */}
      <div className="bg-[#0D1629]/95 rounded-3xl p-4 sm:p-6 border border-white/[0.08] shadow-[0_12px_36px_rgba(2,6,23,0.5)] space-y-5">
        {/* Title Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                AI Passport Photo Studio
              </h2>
              <p className="text-xs text-slate-400">
                Live camera, Image/PDF crop, AI background removal & studio enhancement, 20 backdrop colors & printable sheets.
              </p>
            </div>
          </div>

          {sourceLabel && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#070D1B] border border-white/10 text-xs text-slate-300 max-w-full">
              {pdfPageCount > 0 ? (
                <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <FileImage className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              )}
              <span className="truncate max-w-[200px] sm:max-w-[260px]">{sourceLabel}</span>
            </div>
          )}
        </div>

        {/* Alerts */}
        {studioError && (
          <div className="flex items-start justify-between gap-3 px-4 py-3 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs sm:text-sm">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{studioError}</span>
            </div>
            <button
              type="button"
              onClick={() => setStudioError(null)}
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {studioNotice && (
          <div className="flex items-start justify-between gap-3 px-4 py-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-100 text-xs sm:text-sm">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{studioNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setStudioNotice(null)}
              className="text-emerald-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Empty Upload / Capture State */}
        {!sourceCanvas ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleFileUpload(e.dataTransfer.files?.[0]);
            }}
            className="rounded-2xl border-2 border-dashed border-white/15 bg-[#070D1B]/80 p-6 sm:p-10 text-center space-y-5"
          >
            {isLoadingFile ? (
              <div className="py-8 flex flex-col items-center gap-3 text-slate-300">
                <Loader2 className="w-9 h-9 animate-spin text-sky-400" />
                <p className="text-sm font-semibold">Loading your photo or PDF document...</p>
              </div>
            ) : (
              <>
                <div className="w-16 h-16 mx-auto rounded-2xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300">
                  <Camera className="w-8 h-8" />
                </div>
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h3 className="text-base sm:text-lg font-bold text-white">
                    Capture a Live Passport Photo or Upload Image / PDF
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-400">
                    Supports <strong className="text-slate-200">JPG, PNG, WEBP &amp; PDF</strong> (extract &amp; crop passport portraits directly from any PDF slip or form).
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsCameraOpen(true)}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-sm shadow-md shadow-emerald-500/20 transition cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Take Live Passport Photo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-sm shadow-md shadow-sky-500/20 transition cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload Photo or PDF</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-w-2xl mx-auto pt-2 text-left">
                  <div className="rounded-xl bg-[#0D1629] border border-white/[0.07] p-3">
                    <p className="text-xs font-bold text-sky-300">1. Crop &amp; Align</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Nigeria 35×45mm, US 2×2 in, or Free Crop with biometric head guide.
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#0D1629] border border-white/[0.07] p-3">
                    <p className="text-xs font-bold text-emerald-300">2. AI Background &amp; Enhance</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      One-click background removal, Gemini lighting cleanup &amp; 20 studio colors.
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#0D1629] border border-white/[0.07] p-3">
                    <p className="text-xs font-bold text-amber-300">3. Instant Print Sheets</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Download single PNG/JPG or 4, 8, 12-copy 4×6 &amp; A4 printable PDF/JPG.
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          /* Active Studio Workspace: Left Preview/Cropper + Right Controls */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT COLUMN (5 cols): Interactive Passport Frame Preview + Framing Controls */}
            <div className="lg:col-span-5 space-y-4">
              {/* Multi-Page PDF Switcher (only shown if uploaded PDF has >1 pages) */}
              {pdfDoc && pdfPageCount > 1 && (
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-amber-400/25">
                  <span className="text-xs font-semibold text-amber-200">
                    PDF Page {pdfCurrentPage} of {pdfPageCount}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={pdfCurrentPage <= 1 || isRenderingPdfPage}
                      onClick={() =>
                        void renderPdfPageToSource(pdfDoc, pdfCurrentPage - 1, sourceLabel.split(' (Page')[0])
                      }
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={pdfCurrentPage >= pdfPageCount || isRenderingPdfPage}
                      onClick={() =>
                        void renderPdfPageToSource(pdfDoc, pdfCurrentPage + 1, sourceLabel.split(' (Page')[0])
                      }
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}

              {/* Aspect Ratio Presets */}
              <div className="grid grid-cols-3 gap-1.5 bg-[#070D1B] p-1.5 rounded-xl border border-white/10">
                {PASSPORT_ASPECT_PRESETS.map((preset) => {
                  const active = aspectPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setAspectPreset(preset.id);
                        setSavedCloudUrl(null);
                      }}
                      className={`px-2 py-2 rounded-lg text-center transition cursor-pointer ${
                        active
                          ? 'bg-sky-400 text-slate-950 font-extrabold shadow-sm'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.05] font-semibold'
                      }`}
                    >
                      <div className="text-[11px] sm:text-xs leading-tight">{preset.shortLabel}</div>
                      <div
                        className={`text-[10px] leading-tight mt-0.5 truncate ${
                          active ? 'text-slate-900/80' : 'text-slate-400'
                        }`}
                      >
                        {preset.id === 'nigeria_intl'
                          ? 'Nigeria / Intl'
                          : preset.id === 'us_visa'
                            ? 'US / Visa'
                            : 'Custom'}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Interactive Passport Preview Stage */}
              <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 flex flex-col items-center space-y-3">
                {/* Preview Top Bar: Before/After Toggle & Oval Guide Toggle */}
                <div className="w-full flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBeforeOriginal((v) => !v)}
                    disabled={!bgRemoved && !aiEnhanced}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer disabled:opacity-40 ${
                      showBeforeOriginal
                        ? 'bg-amber-400 text-slate-950 border-amber-300'
                        : 'bg-white/[0.06] text-slate-200 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                    <span>{showBeforeOriginal ? 'Viewing: Original (Before)' : 'Compare Before / After'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowFaceGuide((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                      showFaceGuide
                        ? 'bg-sky-500/20 text-sky-300 border-sky-400/30'
                        : 'bg-white/[0.04] text-slate-400 border-white/10 hover:text-white'
                    }`}
                  >
                    <Grid className="w-3.5 h-3.5" />
                    <span>Face Guide</span>
                  </button>
                </div>

                {/* Draggable Passport Viewport */}
                <div
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  style={{ aspectRatio: previewAspectCss }}
                  className={`relative w-full max-w-[310px] rounded-xl overflow-hidden border-2 border-sky-400/50 shadow-[0_12px_32px_rgba(2,6,23,0.65)] select-none touch-none ${
                    isDraggingCrop ? 'cursor-grabbing' : 'cursor-grab'
                  }`}
                >
                  <canvas
                    ref={previewCanvasRef}
                    className="w-full h-full block object-cover"
                  />

                  {/* Biometric Head & Eye Alignment Oval Guide */}
                  {showFaceGuide && (
                    <svg
                      viewBox="0 0 350 450"
                      preserveAspectRatio="none"
                      className="pointer-events-none absolute inset-0 w-full h-full"
                    >
                      <ellipse
                        cx="175"
                        cy="185"
                        rx="94"
                        ry="124"
                        fill="none"
                        stroke="rgba(56, 189, 248, 0.75)"
                        strokeWidth="2.5"
                        strokeDasharray="8 6"
                      />
                      <line
                        x1="88"
                        y1="178"
                        x2="262"
                        y2="178"
                        stroke="rgba(52, 211, 153, 0.65)"
                        strokeWidth="1.5"
                        strokeDasharray="5 5"
                      />
                      <line
                        x1="175"
                        y1="45"
                        x2="175"
                        y2="410"
                        stroke="rgba(255, 255, 255, 0.25)"
                        strokeWidth="1"
                      />
                    </svg>
                  )}

                  {/* Processing Overlay */}
                  {isProcessingAi && (
                    <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2.5 p-4 text-center">
                      <Loader2 className="w-8 h-8 animate-spin text-sky-400" />
                      <p className="text-xs font-bold text-white leading-snug">{aiBusyLabel}</p>
                    </div>
                  )}

                  {/* Status Corner Tag */}
                  <div className="pointer-events-none absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-slate-950/75 border border-white/15 text-[10px] font-bold text-slate-200">
                    {showBeforeOriginal
                      ? 'BEFORE · ORIGINAL'
                      : bgRemoved && aiEnhanced
                        ? 'AFTER · AI STUDIO'
                        : bgRemoved
                          ? 'AFTER · BG REPLACED'
                          : aiEnhanced
                            ? 'AFTER · ENHANCED'
                            : 'DRAG TO ALIGN'}
                  </div>
                </div>

                <p className="text-[11px] text-slate-400 text-center">
                  Drag image to center face inside the oval · {activePresetMeta.dimensionsLabel}
                </p>

                {/* Gemini Biometric Quality Badges */}
                {aiAnalysis && (
                  <div className="w-full pt-2 border-t border-white/[0.08] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          aiAnalysis.passportChecks.eyesClear
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        <Check className="w-3 h-3" />
                        Eyes Clear
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          aiAnalysis.passportChecks.centered
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        <Check className="w-3 h-3" />
                        Centered
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          aiAnalysis.passportChecks.evenLighting
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        <Check className="w-3 h-3" />
                        Studio Lighting
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 text-center">
                      {aiAnalysis.passportChecks.recommendation}
                    </p>
                  </div>
                )}
              </div>

              {/* Crop, Zoom, Rotate & Alignment Sliders */}
              <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400" />
                    Crop, Zoom &amp; Alignment
                  </span>
                  <button
                    type="button"
                    onClick={() => setTransform(DEFAULT_TRANSFORM)}
                    className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Reset
                  </button>
                </div>

                {/* Zoom */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <ZoomIn className="w-3.5 h-3.5 text-slate-300" /> Zoom
                    </span>
                    <span className="font-mono text-slate-200">{transform.zoom.toFixed(2)}×</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setTransform((p) => ({ ...p, zoom: Math.max(0.7, Number((p.zoom - 0.1).toFixed(2))) }))
                      }
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/10 text-slate-200 cursor-pointer"
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="range"
                      min={0.7}
                      max={3.5}
                      step={0.02}
                      value={transform.zoom}
                      onChange={(e) =>
                        setTransform((p) => ({ ...p, zoom: Number(e.target.value) }))
                      }
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setTransform((p) => ({ ...p, zoom: Math.min(3.5, Number((p.zoom + 0.1).toFixed(2))) }))
                      }
                      className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/10 text-slate-200 cursor-pointer"
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Rotation + Quick 90° / Flip */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>Fine Tilt &amp; Rotate</span>
                    <span className="font-mono text-slate-200">{transform.rotationDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={transform.rotationDeg}
                    onChange={(e) =>
                      setTransform((p) => ({ ...p, rotationDeg: Number(e.target.value) }))
                    }
                    className="w-full accent-sky-400 cursor-pointer"
                  />
                  <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setTransform((p) => ({
                          ...p,
                          rotationDeg: ((p.rotationDeg - 90 + 180) % 360) - 180,
                        }))
                      }
                      className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/10 text-[11px] font-semibold text-slate-200 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> -90°
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTransform((p) => ({
                          ...p,
                          rotationDeg: ((p.rotationDeg + 90 + 180) % 360) - 180,
                        }))
                      }
                      className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/10 text-[11px] font-semibold text-slate-200 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" /> +90°
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransform((p) => ({ ...p, flipX: !p.flipX }))}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        transform.flipX
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-white/[0.06] hover:bg-white/10 text-slate-200'
                      }`}
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" /> Flip
                    </button>
                  </div>
                </div>

                {/* Free Crop Custom Ratio Slider */}
                {aspectPreset === 'free' && (
                  <div className="space-y-1 pt-1 border-t border-white/[0.08]">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Free Crop Aspect Ratio</span>
                      <span className="font-mono text-slate-200">
                        {(transform.freeAspectRatio || 0.78).toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.55}
                      max={1.45}
                      step={0.02}
                      value={transform.freeAspectRatio || 35 / 45}
                      onChange={(e) =>
                        setTransform((p) => ({ ...p, freeAspectRatio: Number(e.target.value) }))
                      }
                      className="w-full accent-sky-400 cursor-pointer"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN (7 cols): AI Actions, 20 Background Colors + Picker, Export & Cloud Save */}
            <div className="lg:col-span-7 space-y-4">
              {/* 1. AI Background Removal & Gemini Clean Up / Enhance */}
              <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-sky-400" />
                    <span>Gemini AI Studio Actions</span>
                  </h3>
                  {(bgRemoved || aiEnhanced) && (
                    <button
                      type="button"
                      onClick={() => {
                        setBgRemoved(false);
                        setAiEnhanced(false);
                        setAiAnalysis(null);
                        setShowBeforeOriginal(false);
                        setStudioNotice(null);
                      }}
                      className="text-[11px] font-semibold text-slate-400 hover:text-white cursor-pointer"
                    >
                      Reset AI Effects
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={isProcessingAi}
                    onClick={() => void runGeminiPassportAction('remove_bg')}
                    className={`flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-extrabold text-xs sm:text-sm transition cursor-pointer disabled:opacity-50 ${
                      bgRemoved
                        ? 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-sm shadow-emerald-500/25'
                    }`}
                  >
                    <Scissors className="w-4 h-4 shrink-0" />
                    <span>{bgRemoved ? 'Re-Run Remove Background' : 'Remove Background'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isProcessingAi}
                    onClick={() => void runGeminiPassportAction('enhance')}
                    className={`flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-extrabold text-xs sm:text-sm transition cursor-pointer disabled:opacity-50 ${
                      aiEnhanced
                        ? 'bg-sky-500/20 border border-sky-400/50 text-sky-200 hover:bg-sky-500/25'
                        : 'bg-sky-400 hover:bg-sky-300 text-slate-950 shadow-sm shadow-sky-500/25'
                    }`}
                  >
                    <Wand2 className="w-4 h-4 shrink-0" />
                    <span>{aiEnhanced ? 'Re-Run AI Clean Up' : 'AI Clean Up & Enhance'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isProcessingAi}
                  onClick={() => void runGeminiPassportAction('both')}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/15 text-white font-bold text-xs transition cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                  <span>One-Click Full Studio Mode (Remove BG + AI Clean Up)</span>
                </button>

                {/* Fine-tune cutout edge tolerance & hair feather sliders when BG is removed */}
                {bgRemoved && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t border-white/[0.08]">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Cutout Edge Sensitivity</span>
                        <span className="font-mono text-slate-200">{edgeTolerance}</span>
                      </div>
                      <input
                        type="range"
                        min={16}
                        max={72}
                        step={1}
                        value={edgeTolerance}
                        onChange={(e) => {
                          setEdgeTolerance(Number(e.target.value));
                          setSavedCloudUrl(null);
                        }}
                        className="w-full accent-emerald-400 cursor-pointer"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Hair / Edge Softness</span>
                        <span className="font-mono text-slate-200">{edgeFeather}</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={6}
                        step={1}
                        value={edgeFeather}
                        onChange={(e) => {
                          setEdgeFeather(Number(e.target.value));
                          setSavedCloudUrl(null);
                        }}
                        className="w-full accent-emerald-400 cursor-pointer"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 2. 20 Background Color Presets + Custom Color Picker */}
              <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-2">
                    <Palette className="w-4 h-4 text-emerald-400" />
                    <span>Background Colors (20 Presets + Custom)</span>
                  </h3>
                  <span className="text-[11px] font-mono text-slate-300 bg-white/[0.06] px-2 py-0.5 rounded-md border border-white/10">
                    {bgRemoved ? bgColorHex : 'Original BG'}
                  </span>
                </div>

                {/* 20 Preset Swatches Grid */}
                <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
                  {PASSPORT_BG_PRESETS.map((preset) => {
                    const isActive = bgRemoved && bgColorHex.toUpperCase() === preset.hex.toUpperCase();
                    const isLight = ['#FFFFFF', '#F8F9FA', '#E5E7EB', '#FEF3C7', '#E5D3B3', '#FBCFE8'].includes(
                      preset.hex
                    );
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={`${preset.name} (${preset.hex})`}
                        onClick={() => handleSelectBgHex(preset.hex)}
                        style={{ backgroundColor: preset.hex }}
                        className={`relative h-9 rounded-xl border-2 transition cursor-pointer flex items-center justify-center active:scale-95 ${
                          isActive
                            ? 'border-sky-400 ring-2 ring-sky-400/50 scale-105'
                            : 'border-white/20 hover:border-white/60'
                        }`}
                      >
                        {isActive && (
                          <Check
                            className={`w-4 h-4 ${isLight ? 'text-slate-950' : 'text-white'}`}
                            strokeWidth={3}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Custom Color Picker + Hex Input + Studio Vignette */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
                  <div className="flex items-center gap-2.5">
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.06] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer hover:bg-white/10">
                      <input
                        type="color"
                        value={isValidHexColor(bgColorHex) ? bgColorHex : '#FFFFFF'}
                        onChange={(e) => handleSelectBgHex(e.target.value)}
                        className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer p-0"
                      />
                      <span>Custom Picker</span>
                    </label>

                    <input
                      type="text"
                      value={customHexDraft}
                      onChange={(e) => handleCustomHexChange(e.target.value)}
                      maxLength={7}
                      placeholder="#2563EB"
                      aria-label="Custom background hex color"
                      className="w-24 px-2.5 py-1.5 rounded-xl bg-[#0D1629] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={subtleStudioVignette}
                      onChange={(e) => setSubtleStudioVignette(e.target.checked)}
                      className="rounded accent-sky-400"
                    />
                    <span>Subtle Studio Soft-Box Light</span>
                  </label>
                </div>
              </div>

              {/* 3. Export Single High-Res, Printable Sheet & Firebase Cloud Save */}
              <div className="rounded-2xl bg-[#070D1B] border border-white/10 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs sm:text-sm font-extrabold text-white flex items-center gap-2">
                    <Printer className="w-4 h-4 text-amber-400" />
                    <span>Download &amp; Printable Passport Sheets</span>
                  </h3>
                  <span className="text-[11px] text-slate-400">300 DPI Ready</span>
                </div>

                {/* Single High-Res Downloads */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => void handleDownloadSingle('png')}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs sm:text-sm transition cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download PNG</span>
                  </button>
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => void handleDownloadSingle('jpeg')}
                    className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white font-bold text-xs sm:text-sm transition cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-4 h-4 text-sky-300" />
                    <span>Download JPG</span>
                  </button>
                </div>

                {/* Printable Sheet Options + Live Sheet Preview */}
                <div className="rounded-xl bg-[#0D1629] border border-white/[0.08] p-3.5 space-y-3.5">
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPrintSheetLayout('single_row')}
                      className={`px-2 py-2 rounded-lg text-center transition cursor-pointer border ${
                        printSheetLayout === 'single_row'
                          ? 'bg-sky-400/20 border-sky-400/70 text-sky-200 font-extrabold'
                          : 'bg-white/[0.03] border-white/10 text-slate-300 hover:text-white'
                      }`}
                    >
                      <div className="text-[11px] leading-tight">1 Row (1–7)</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">Row 1 Strip</div>
                    </button>

                    {PASSPORT_PRINT_SHEET_LAYOUTS.map((layout) => {
                      const active = printSheetLayout === layout.id;
                      return (
                        <button
                          key={layout.id}
                          type="button"
                          onClick={() => setPrintSheetLayout(layout.id)}
                          className={`px-2 py-2 rounded-lg text-center transition cursor-pointer border ${
                            active
                              ? 'bg-amber-400/20 border-amber-400/60 text-amber-200 font-bold'
                              : 'bg-white/[0.03] border-white/10 text-slate-300 hover:text-white'
                          }`}
                        >
                          <div className="text-[11px] leading-tight">{layout.copies} Copies</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {layout.id.startsWith('4x6') ? '4×6 Photo' : 'A4 Sheet'}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Single Row (Row 1) 1–7 Photos Builder */}
                  {printSheetLayout === 'single_row' && (
                    <div className="rounded-xl bg-[#070D1B] border border-sky-400/25 p-3 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-sky-200">
                          Photos in Row 1 (1 – 7)
                        </span>
                        <span className="text-[11px] font-semibold text-emerald-300">
                          {singleRowCount} Photo{singleRowCount > 1 ? 's' : ''} in 1 Row
                        </span>
                      </div>

                      {/* 1 2 3 4 5 6 7 Direct Tap Selector */}
                      <div className="grid grid-cols-7 gap-1.5">
                        {[1, 2, 3, 4, 5, 6, 7].map((num) => {
                          const active = singleRowCount === num;
                          return (
                            <button
                              key={num}
                              type="button"
                              onClick={() => setSingleRowCount(num)}
                              className={`h-10 rounded-xl font-extrabold text-sm transition cursor-pointer border active:scale-95 ${
                                active
                                  ? 'bg-sky-400 text-slate-950 border-sky-300 shadow-sm shadow-sky-400/30'
                                  : 'bg-white/[0.05] text-slate-200 border-white/10 hover:bg-white/10 hover:text-white'
                              }`}
                            >
                              {num}
                            </button>
                          );
                        })}
                      </div>

                      {/* Paper Orientation / Size */}
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'a4_landscape', label: 'A4 Landscape', sub: 'Full 35×45mm (1–7)' },
                            { id: 'a4_portrait', label: 'A4 Portrait', sub: 'Top Row Strip' },
                            { id: '4x6', label: '4×6 Photo', sub: '152×102mm' },
                          ] as Array<{ id: PassportPaperSizeId; label: string; sub: string }>
                        ).map((paper) => {
                          const active = singleRowPaper === paper.id;
                          return (
                            <button
                              key={paper.id}
                              type="button"
                              onClick={() => setSingleRowPaper(paper.id)}
                              className={`px-2 py-1.5 rounded-lg text-center border transition cursor-pointer ${
                                active
                                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 font-bold'
                                  : 'bg-white/[0.03] border-white/10 text-slate-300 hover:text-white'
                              }`}
                            >
                              <div className="text-[11px] leading-tight">{paper.label}</div>
                              <div className="text-[9.5px] text-slate-400 mt-0.5 truncate">
                                {paper.sub}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Optional Multi-Photo Slot Pinning for Row 1 (Slots 1..N) */}
                      <div className="pt-2 border-t border-white/[0.08] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-300">
                            Row 1 Slots (tap any slot to pin a different photo, or leave auto-repeat):
                          </span>
                          {pinnedRowSlots.some(Boolean) && (
                            <button
                              type="button"
                              onClick={() => setPinnedRowSlots(Array(7).fill(null))}
                              className="text-[10.5px] font-bold text-amber-300 hover:text-amber-200 shrink-0 cursor-pointer"
                            >
                              Clear Pins
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-7 gap-1.5">
                          {Array.from({ length: singleRowCount }).map((_, idx) => {
                            const pinned = pinnedRowSlots[idx];
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => handleTogglePinRowSlot(idx)}
                                title={
                                  pinned
                                    ? `Slot ${idx + 1} pinned — click to unpin`
                                    : `Pin current passport photo into Slot ${idx + 1}`
                                }
                                className={`relative h-12 rounded-lg border overflow-hidden flex flex-col items-center justify-center transition cursor-pointer ${
                                  pinned
                                    ? 'border-emerald-400 ring-1 ring-emerald-400/40 bg-slate-900'
                                    : 'border-dashed border-white/20 bg-white/[0.04] hover:border-sky-400/60 text-slate-300'
                                }`}
                              >
                                {pinned ? (
                                  <>
                                    <img
                                      src={pinned.thumbUrl}
                                      alt={`Row 1 Slot ${idx + 1}`}
                                      className="w-full h-full object-cover"
                                    />
                                    <span className="absolute bottom-0 inset-x-0 bg-emerald-500/90 text-[9px] font-extrabold text-slate-950 leading-tight py-0.5">
                                      #{idx + 1}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="text-[10px] font-extrabold text-sky-300">
                                      #{idx + 1}
                                    </span>
                                    <span className="text-[8.5px] text-slate-400">Pin</span>
                                  </>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row items-center gap-3">
                    {sheetPreviewUrl && (
                      <div className="w-full sm:w-44 shrink-0 rounded-lg overflow-hidden border border-white/15 bg-white p-1">
                        <img
                          src={sheetPreviewUrl}
                          alt="Printable passport sheet preview"
                          className="w-full h-auto block rounded"
                        />
                      </div>
                    )}

                    <div className="flex-1 w-full space-y-2">
                      <p className="text-xs text-slate-300">
                        {printSheetLayout === 'single_row'
                          ? `Row 1 strip with ${singleRowCount} passport photo${singleRowCount > 1 ? 's' : ''} aligned cleanly with dashed cutting lines so you can trim just one strip without wasting paper.`
                          : 'Includes clean white cutting margins and dashed crop guides for instant studio printing.'}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => void handleDownloadSheet('pdf')}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs transition cursor-pointer disabled:opacity-50"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Sheet PDF</span>
                        </button>
                        <button
                          type="button"
                          disabled={isExporting}
                          onClick={() => void handleDownloadSheet('jpeg')}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white font-bold text-xs transition cursor-pointer disabled:opacity-50"
                        >
                          <FileImage className="w-3.5 h-3.5 text-emerald-300" />
                          <span>Sheet JPG</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Optional Firebase Cloud Save */}
                <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
                  <button
                    type="button"
                    disabled={isSavingCloud}
                    onClick={() => void handleSaveToFirebaseCloud()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-sky-400/30 text-sky-200 font-bold text-xs transition cursor-pointer disabled:opacity-50"
                  >
                    {isSavingCloud ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                        <span>Saving to Firebase Cloud ({cloudProgress}%)...</span>
                      </>
                    ) : (
                      <>
                        <CloudUpload className="w-4 h-4 text-sky-400" />
                        <span>Save to My 3X Hub Cloud &amp; History</span>
                      </>
                    )}
                  </button>

                  {savedCloudUrl && (
                    <a
                      href={savedCloudUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300 hover:text-emerald-200"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Open Cloud Copy</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Live Camera Capture Modal with Biometric Face/Head Oval Guide */}
      {isCameraOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Live Passport Camera Capture"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#0D1629] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Camera className="w-4 h-4 text-emerald-400" />
                <span className="text-sm font-extrabold text-white">Live Passport Camera</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCameraFacing((f) => (f === 'user' ? 'environment' : 'user'))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                >
                  <SwitchCamera className="w-3.5 h-3.5" />
                  <span>Flip</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCameraOpen(false)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500/30 text-slate-200 hover:text-white cursor-pointer"
                  aria-label="Close camera"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative bg-black aspect-[3/4] w-full max-h-[62vh] overflow-hidden flex items-center justify-center">
              {cameraError ? (
                <div className="p-6 text-center space-y-3">
                  <AlertCircle className="w-10 h-10 text-rose-400 mx-auto" />
                  <p className="text-xs sm:text-sm text-rose-200">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => void startCamera(cameraFacing)}
                    className="px-4 py-2 rounded-xl bg-sky-400 text-slate-950 font-bold text-xs cursor-pointer"
                  >
                    Retry Camera
                  </button>
                </div>
              ) : (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${cameraFacing === 'user' ? '-scale-x-100' : ''}`}
                  />
                  {isStartingCamera && (
                    <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-2 text-slate-200">
                      <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
                      <span className="text-xs font-semibold">Starting camera...</span>
                    </div>
                  )}

                  {/* Centered Face / Head Alignment Oval Overlay */}
                  <svg
                    viewBox="0 0 360 480"
                    preserveAspectRatio="xMidYMid slice"
                    className="pointer-events-none absolute inset-0 w-full h-full"
                  >
                    <defs>
                      <mask id="passport-camera-mask">
                        <rect width="360" height="480" fill="white" />
                        <ellipse cx="180" cy="205" rx="102" ry="134" fill="black" />
                      </mask>
                    </defs>
                    <rect
                      width="360"
                      height="480"
                      fill="rgba(2, 6, 23, 0.45)"
                      mask="url(#passport-camera-mask)"
                    />
                    <ellipse
                      cx="180"
                      cy="205"
                      rx="102"
                      ry="134"
                      fill="none"
                      stroke="#34D399"
                      strokeWidth="3"
                      strokeDasharray="10 6"
                    />
                    <line
                      x1="92"
                      y1="196"
                      x2="268"
                      y2="196"
                      stroke="rgba(56, 189, 248, 0.75)"
                      strokeWidth="1.5"
                      strokeDasharray="6 6"
                    />
                  </svg>
                  <div className="pointer-events-none absolute bottom-3 inset-x-4 text-center">
                    <span className="inline-block px-3 py-1 rounded-full bg-slate-950/75 border border-white/15 text-[11px] font-semibold text-white">
                      Align your face &amp; shoulders inside the green oval
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="p-4 flex items-center justify-between gap-3 bg-[#070D1B]">
              <button
                type="button"
                onClick={() => setIsCameraOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-white/[0.07] hover:bg-white/15 text-xs font-bold text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(cameraError) || isStartingCamera}
                onClick={handleCaptureCameraPhoto}
                className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-sm shadow-md shadow-emerald-500/25 transition cursor-pointer disabled:opacity-40"
              >
                <Camera className="w-4 h-4" />
                <span>Capture Passport Photo</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
