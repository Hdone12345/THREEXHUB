import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { jsPDF } from 'jspdf';

if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const CR80_WIDTH_MM = 85.6;
export const CR80_HEIGHT_MM = 53.98;
export const CARDS_PER_A4_PAGE = 5;

// Authentic 300 DPI scale factor for PDF.js (PDF base resolution is 72 DPI: 300 / 72 = 4.1667)
const PDF_EXTRACT_300_DPI_SCALE = 300 / 72;
const CR80_TARGET_ASPECT = CR80_WIDTH_MM / CR80_HEIGHT_MM; // ~1.5858

export interface A4LayoutSettings {
  offsetXMm: number;
  offsetYMm: number;
  horizontalGapMm: number;
  verticalGapMm: number;
  frontZoom: number;
  frontCropX: number;
  frontCropY: number;
  backZoom: number;
  backCropX: number;
  backCropY: number;
  autoFlipBack180: boolean;
  showCutMarks: boolean;
  mirrorPrint: boolean;
  brightness: number; // 50..150 (100 = original, <100 darker, >100 brighter)
  contrast: number; // 50..180 (100 = original)
  saturation: number; // 0..200 (100 = original, >100 richer color)
}

export const DEFAULT_A4_LAYOUT: A4LayoutSettings = {
  offsetXMm: 0,
  offsetYMm: 0,
  horizontalGapMm: 9.8, // (210 - 2 * 85.6 - 9.8) / 2 = 14.5mm left & right margins
  verticalGapMm: 2.8, // (297 - 5 * 53.98 - 4 * 2.8) / 2 = 7.95mm top & bottom margins
  frontZoom: 1.0,
  frontCropX: 0,
  frontCropY: 0,
  backZoom: 1.0,
  backCropX: 0,
  backCropY: 0,
  autoFlipBack180: true,
  showCutMarks: true,
  mirrorPrint: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
};

export interface ExtractedCardArtwork {
  frontDataUrl: string;
  backUprightDataUrl: string;
  backRawDataUrl: string;
  backWasInverted: boolean;
  layoutDetected: 'stacked' | 'stacked_separated' | 'side_by_side' | 'two_page' | 'single_card';
  dpiExtracted: number;
}

export interface A4CardRenderSlot {
  slotIndex: number; // 0-based global slot index
  label?: string;
  nin?: string;
  artwork?: ExtractedCardArtwork | null;
  frontZoomOverride?: number;
  backZoomOverride?: number;
  flipBackOverride?: boolean;
}

export interface ComputedSlotRectMm {
  rowIndex: number;
  front: { x: number; y: number; w: number; h: number };
  back: { x: number; y: number; w: number; h: number };
}

export function computeA4SlotRectsMm(layout: A4LayoutSettings): ComputedSlotRectMm[] {
  const totalWidth = CR80_WIDTH_MM * 2 + layout.horizontalGapMm;
  const startX = (A4_WIDTH_MM - totalWidth) / 2 + layout.offsetXMm;

  const totalHeight = CR80_HEIGHT_MM * CARDS_PER_A4_PAGE + layout.verticalGapMm * (CARDS_PER_A4_PAGE - 1);
  const startY = (A4_HEIGHT_MM - totalHeight) / 2 + layout.offsetYMm;

  const rects: ComputedSlotRectMm[] = [];
  for (let row = 0; row < CARDS_PER_A4_PAGE; row += 1) {
    const y = startY + row * (CR80_HEIGHT_MM + layout.verticalGapMm);
    rects.push({
      rowIndex: row,
      front: { x: startX, y, w: CR80_WIDTH_MM, h: CR80_HEIGHT_MM },
      back: {
        x: startX + CR80_WIDTH_MM + layout.horizontalGapMm,
        y,
        w: CR80_WIDTH_MM,
        h: CR80_HEIGHT_MM,
      },
    });
  }
  return rects;
}

function decodeBase64ToUint8Array(base64Input: string): Uint8Array {
  const cleaned = base64Input.replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function cropCanvasRegion(
  source: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  rotate180 = false
): HTMLCanvasElement {
  const safeSx = Math.max(0, Math.min(source.width - 1, Math.round(sx)));
  const safeSy = Math.max(0, Math.min(source.height - 1, Math.round(sy)));
  const outW = Math.max(1, Math.min(source.width - safeSx, Math.round(sw)));
  const outH = Math.max(1, Math.min(source.height - safeSy, Math.round(sh)));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  if (!ctx) return out;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (rotate180) {
    ctx.translate(outW, outH);
    ctx.rotate(Math.PI);
  }
  ctx.drawImage(source, safeSx, safeSy, outW, outH, 0, 0, outW, outH);
  return out;
}

/**
 * Trims surrounding whitespace cleanly while preserving every pixel of authentic card artwork,
 * borders, text, portrait photo, and 2D barcode.
 */
function trimCanvasWhitespace(source: HTMLCanvasElement, padPx = 2): HTMLCanvasElement {
  const w = source.width;
  const h = source.height;
  const ctx = source.getContext('2d');
  if (!ctx || w < 12 || h < 12) return source;
  const data = ctx.getImageData(0, 0, w, h).data;

  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;

  const step = 2;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a > 20 && (r < 244 || g < 244 || b < 244)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX + 16 || maxY <= minY + 16) return source;

  const sx = Math.max(0, minX - padPx);
  const sy = Math.max(0, minY - padPx);
  const sw = Math.min(w - sx, maxX - minX + padPx * 2 + step);
  const sh = Math.min(h - sy, maxY - minY + padPx * 2 + step);
  return cropCanvasRegion(source, sx, sy, sw, sh, false);
}

/**
 * Measures tight horizontal bounding box [minX, maxX] for inked content inside a vertical slice [y0, y1].
 */
function measureHorizontalBounds(
  imageData: Uint8ClampedArray,
  canvasW: number,
  y0: number,
  y1: number
): { minX: number; maxX: number; colInkCounts: Uint32Array } {
  const colInkCounts = new Uint32Array(canvasW);
  const bandHeight = Math.max(1, y1 - y0 + 1);
  const minColInk = Math.max(3, Math.floor((bandHeight / 2) * 0.014));

  for (let x = 0; x < canvasW; x += 1) {
    let count = 0;
    for (let y = y0; y <= y1; y += 2) {
      const idx = (y * canvasW + x) * 4;
      if (imageData[idx] < 242 || imageData[idx + 1] < 242 || imageData[idx + 2] < 242) {
        count += 1;
      }
    }
    colInkCounts[x] = count;
  }

  let minX = 0;
  while (minX < canvasW - 1 && colInkCounts[minX] < minColInk) minX += 1;
  let maxX = canvasW - 1;
  while (maxX > minX + 10 && colInkCounts[maxX] < minColInk) maxX -= 1;

  if (maxX - minX < canvasW * 0.22) {
    minX = Math.round(canvasW * 0.1);
    maxX = Math.round(canvasW * 0.9);
  }

  return { minX, maxX, colInkCounts };
}

/**
 * Analyzes a rendered PDF page canvas to locate all significant card-shaped vertical bands
 * (automatically skipping top header text/instructions and bottom footer disclaimers).
 */
function detectVerticalBands(
  imageData: Uint8ClampedArray,
  w: number,
  h: number,
  gapRatio = 0.022
): {
  rowInkCounts: Uint32Array;
  bands: Array<{ y0: number; y1: number; minX: number; maxX: number; width: number; height: number; inkSum: number }>;
} {
  const rowInkCounts = new Uint32Array(h);
  const minRowInk = Math.max(6, Math.floor((w / 2) * 0.014));

  for (let y = 0; y < h; y += 1) {
    let count = 0;
    for (let x = 0; x < w; x += 2) {
      const idx = (y * w + x) * 4;
      if (imageData[idx] < 242 || imageData[idx + 1] < 242 || imageData[idx + 2] < 242) {
        count += 1;
      }
    }
    rowInkCounts[y] = count;
  }

  const maxInternalGap = Math.max(10, Math.round(h * gapRatio));
  const rawBands: Array<{ y0: number; y1: number; inkSum: number }> = [];
  let inBand = false;
  let bandStart = 0;
  let lastInkedRow = 0;
  let bandInk = 0;

  for (let y = 0; y < h; y += 1) {
    const hasInk = rowInkCounts[y] >= minRowInk;
    if (hasInk) {
      if (!inBand) {
        inBand = true;
        bandStart = y;
        bandInk = 0;
      }
      lastInkedRow = y;
      bandInk += rowInkCounts[y];
    } else if (inBand && y - lastInkedRow > maxInternalGap) {
      rawBands.push({ y0: bandStart, y1: lastInkedRow, inkSum: bandInk });
      inBand = false;
    }
  }
  if (inBand) {
    rawBands.push({ y0: bandStart, y1: lastInkedRow, inkSum: bandInk });
  }

  const bands = rawBands.map((b) => {
    const { minX, maxX } = measureHorizontalBounds(imageData, w, b.y0, b.y1);
    return {
      ...b,
      minX,
      maxX,
      width: maxX - minX + 1,
      height: b.y1 - b.y0 + 1,
    };
  });

  return { rowInkCounts, bands };
}

function createStandardNimcDisclaimerBack(): string {
  const w = 1011; // 85.6mm @ 300 DPI
  const h = 638; // 53.98mm @ 300 DPI
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#15803D';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, w - 36, h - 36);

  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'center';
  ctx.font = '700 34px "Inter", Arial, sans-serif';
  ctx.fillText('DISCLAIMER', w / 2, 108);

  ctx.fillStyle = '#334155';
  ctx.font = 'italic 22px "Inter", Arial, sans-serif';
  ctx.fillText(
    'Trust, but verify — ensure all details are verified using official NIMC tools.',
    w / 2,
    162
  );

  ctx.fillStyle = '#1E293B';
  ctx.font = '500 20px "Inter", Arial, sans-serif';
  const lines = [
    '• Kindly ensure each time this ID is presented, that you verify the',
    '  credentials using a Verification App or Authorized NIN Portal.',
    '• The National Identity Management Commission bears no responsibility',
    '  for anyone\'s reliance on the information without verification.',
  ];
  lines.forEach((line, idx) => {
    ctx.fillText(line, w / 2, 232 + idx * 36);
  });

  ctx.fillStyle = '#15803D';
  ctx.font = '800 30px "Inter", Arial, sans-serif';
  ctx.fillText('CAUTION!', w / 2, 422);

  ctx.fillStyle = '#334155';
  ctx.font = '500 19px "Inter", Arial, sans-serif';
  ctx.fillText('If found, kindly return to the nearest NIMC Enrollment Center', w / 2, 468);
  ctx.fillText('or Police Station. For inquiries: www.nimc.gov.ng', w / 2, 502);

  ctx.fillStyle = '#64748B';
  ctx.font = '600 16px "Inter", Arial, sans-serif';
  ctx.fillText('NATIONAL IDENTITY MANAGEMENT COMMISSION · FEDERAL REPUBLIC OF NIGERIA', w / 2, 578);

  return canvas.toDataURL('image/png');
}

async function renderPdfPageAt300Dpi(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNum: number
): Promise<HTMLCanvasElement> {
  const page = await pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: PDF_EXTRACT_300_DPI_SCALE });

  const pageCanvas = document.createElement('canvas');
  pageCanvas.width = Math.ceil(viewport.width);
  pageCanvas.height = Math.ceil(viewport.height);
  const ctx = pageCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);

  await page.render({
    canvasContext: ctx,
    viewport,
    canvas: pageCanvas,
  }).promise;

  return pageCanvas;
}

/**
 * Extracts authentic Front and Back CR80 Plastic ID card artwork directly from a
 * Verifyplatform Premium API `pdf_base64` slip at true 300 DPI without recreating
 * or modifying any verified identity data, photo, text, or 2D QR barcode.
 */
export async function extractFrontBackFromVerifyPlatformPdf(
  pdfBase64: string
): Promise<ExtractedCardArtwork> {
  const bytes = decodeBase64ToUint8Array(pdfBase64);
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdfDoc = await loadingTask.promise;

  try {
    const page1Canvas = await renderPdfPageAt300Dpi(pdfDoc, 1);
    const w = page1Canvas.width;
    const h = page1Canvas.height;
    const ctx1 = page1Canvas.getContext('2d');
    if (!ctx1) throw new Error('Canvas 2D context unavailable.');
    const imgData1 = ctx1.getImageData(0, 0, w, h).data;

    // 1. First pass with tighter gap ratio (0.020) so two separate CR80 cards stacked vertically
    //    with a clean gap between them are detected as two exact individual bounding boxes.
    const { bands: tightBands } = detectVerticalBands(imgData1, w, h, 0.02);
    const cr80CandidateBands = tightBands.filter((b) => {
      const aspect = b.width / Math.max(1, b.height);
      return b.height >= h * 0.14 && b.width >= w * 0.34 && aspect >= 1.25 && aspect <= 1.98;
    });

    // Case 1: Two distinct CR80 card rectangles detected vertically on Page 1 (Front on top, Back below)
    if (cr80CandidateBands.length >= 2) {
      const topTwo = [...cr80CandidateBands]
        .sort((a, b) => b.inkSum - a.inkSum)
        .slice(0, 2)
        .sort((a, b) => a.y0 - b.y0);

      const frontBand = topTwo[0];
      const backBand = topTwo[1];

      const frontClean = trimCanvasWhitespace(
        cropCanvasRegion(
          page1Canvas,
          frontBand.minX,
          frontBand.y0,
          Math.max(20, frontBand.width),
          Math.max(20, frontBand.height),
          false
        ),
        0
      );
      const backRawClean = trimCanvasWhitespace(
        cropCanvasRegion(
          page1Canvas,
          backBand.minX,
          backBand.y0,
          Math.max(20, backBand.width),
          Math.max(20, backBand.height),
          false
        ),
        0
      );
      const backFlippedClean = trimCanvasWhitespace(
        cropCanvasRegion(
          page1Canvas,
          backBand.minX,
          backBand.y0,
          Math.max(20, backBand.width),
          Math.max(20, backBand.height),
          true
        ),
        0
      );

      // Separated Premium template cards are normally upright; keep flipped variant available via per-card toggle
      return {
        frontDataUrl: frontClean.toDataURL('image/png'),
        backUprightDataUrl: backRawClean.toDataURL('image/png'),
        backRawDataUrl: backFlippedClean.toDataURL('image/png'),
        backWasInverted: false,
        layoutDetected: 'stacked_separated',
        dpiExtracted: 300,
      };
    }

    // 2. Second pass with standard fold-card gap ratio (0.032) to capture unified Front+Back fold blocks
    const { rowInkCounts, bands } = detectVerticalBands(imgData1, w, h, 0.032);

    let cardBand = bands
      .filter((b) => b.height >= h * 0.14)
      .sort((a, b) => b.height - a.height)[0];

    if (!cardBand) {
      const fallbackBand = bands
        .filter((b) => b.y0 > h * 0.08)
        .sort((a, b) => b.inkSum - a.inkSum)[0];
      cardBand = fallbackBand || {
        y0: Math.round(h * 0.14),
        y1: Math.round(h * 0.85),
        minX: Math.round(w * 0.12),
        maxX: Math.round(w * 0.88),
        width: Math.round(w * 0.76),
        height: Math.round(h * 0.71),
        inkSum: 1,
      };
    }

    const { minX, maxX, colInkCounts } = measureHorizontalBounds(imgData1, w, cardBand.y0, cardBand.y1);
    const blockW = maxX - minX + 1;
    const blockH = cardBand.y1 - cardBand.y0 + 1;
    const aspectHOverW = blockH / Math.max(1, blockW);
    const aspectWOverH = blockW / Math.max(1, blockH);

    // Case 2: Classic Verifyplatform / NIMC Premium Stacked Fold Slip
    // (Top = Front Card, Bottom = Back Card inverted 180° for folding along middle crease)
    if (aspectHOverW >= 0.96 && aspectHOverW <= 1.68) {
      const midTarget = cardBand.y0 + Math.round(blockH * 0.5);
      const searchRadius = Math.max(5, Math.round(blockH * 0.032));
      let splitY = midTarget;
      let lowestScore = Number.POSITIVE_INFINITY;

      for (let y = midTarget - searchRadius; y <= midTarget + searchRadius; y += 1) {
        if (y > cardBand.y0 + 24 && y < cardBand.y1 - 24) {
          const score = rowInkCounts[y] + Math.abs(y - midTarget) * 0.55;
          if (score < lowestScore) {
            lowestScore = score;
            splitY = y;
          }
        }
      }

      const creaseGap = 1;
      const frontRaw = cropCanvasRegion(
        page1Canvas,
        minX,
        cardBand.y0,
        Math.max(20, blockW),
        Math.max(20, splitY - cardBand.y0 - creaseGap),
        false
      );
      const backRaw = cropCanvasRegion(
        page1Canvas,
        minX,
        splitY + creaseGap,
        Math.max(20, blockW),
        Math.max(20, cardBand.y1 - splitY - creaseGap),
        false
      );
      const backUpright = cropCanvasRegion(
        page1Canvas,
        minX,
        splitY + creaseGap,
        Math.max(20, blockW),
        Math.max(20, cardBand.y1 - splitY - creaseGap),
        true
      );

      const frontClean = trimCanvasWhitespace(frontRaw, 0);
      const backUprightClean = trimCanvasWhitespace(backUpright, 0);
      const backRawClean = trimCanvasWhitespace(backRaw, 0);

      return {
        frontDataUrl: frontClean.toDataURL('image/png'),
        backUprightDataUrl: backUprightClean.toDataURL('image/png'),
        backRawDataUrl: backRawClean.toDataURL('image/png'),
        backWasInverted: true,
        layoutDetected: 'stacked',
        dpiExtracted: 300,
      };
    }

    // Case 3: Side-by-Side Front (left) + Back (right) on Page 1
    if (aspectWOverH >= 2.2) {
      // Find lowest-ink vertical gutter near horizontal midpoint (45%..55%)
      const midXTarget = minX + Math.round(blockW / 2);
      const xSearchRadius = Math.max(6, Math.round(blockW * 0.05));
      let splitX = midXTarget;
      let lowestColScore = Number.POSITIVE_INFINITY;
      for (let x = midXTarget - xSearchRadius; x <= midXTarget + xSearchRadius; x += 1) {
        if (x > minX + 20 && x < maxX - 20) {
          const score = colInkCounts[x] + Math.abs(x - midXTarget) * 0.4;
          if (score < lowestColScore) {
            lowestColScore = score;
            splitX = x;
          }
        }
      }

      const inset = Math.max(2, Math.round(blockW * 0.0025));
      const frontClean = trimCanvasWhitespace(
        cropCanvasRegion(page1Canvas, minX + inset, cardBand.y0 + inset, splitX - minX - inset * 2, blockH - inset * 2, false),
        1
      );
      const backClean = trimCanvasWhitespace(
        cropCanvasRegion(page1Canvas, splitX + inset, cardBand.y0 + inset, maxX - splitX - inset * 2, blockH - inset * 2, false),
        1
      );
      const backFlipped = trimCanvasWhitespace(
        cropCanvasRegion(page1Canvas, splitX + inset, cardBand.y0 + inset, maxX - splitX - inset * 2, blockH - inset * 2, true),
        1
      );
      return {
        frontDataUrl: frontClean.toDataURL('image/png'),
        backUprightDataUrl: backClean.toDataURL('image/png'),
        backRawDataUrl: backFlipped.toDataURL('image/png'),
        backWasInverted: false,
        layoutDetected: 'side_by_side',
        dpiExtracted: 300,
      };
    }

    // Case 4: Multi-page PDF where Page 1 = Front Card and Page 2 = Back Card
    if (pdfDoc.numPages >= 2) {
      const page2Canvas = await renderPdfPageAt300Dpi(pdfDoc, 2);
      const ctx2 = page2Canvas.getContext('2d');
      const frontClean = trimCanvasWhitespace(
        cropCanvasRegion(page1Canvas, minX, cardBand.y0, blockW, blockH, false),
        1
      );
      if (ctx2) {
        const imgData2 = ctx2.getImageData(0, 0, page2Canvas.width, page2Canvas.height).data;
        const { bands: p2Bands } = detectVerticalBands(imgData2, page2Canvas.width, page2Canvas.height, 0.03);
        const p2Card =
          p2Bands.filter((b) => b.height >= page2Canvas.height * 0.14).sort((a, b) => b.inkSum - a.inkSum)[0] ||
          null;
        if (p2Card) {
          const backClean = trimCanvasWhitespace(
            cropCanvasRegion(page2Canvas, p2Card.minX, p2Card.y0, p2Card.width, p2Card.height, false),
            1
          );
          const backFlipped = trimCanvasWhitespace(
            cropCanvasRegion(page2Canvas, p2Card.minX, p2Card.y0, p2Card.width, p2Card.height, true),
            1
          );
          return {
            frontDataUrl: frontClean.toDataURL('image/png'),
            backUprightDataUrl: backClean.toDataURL('image/png'),
            backRawDataUrl: backFlipped.toDataURL('image/png'),
            backWasInverted: false,
            layoutDetected: 'two_page',
            dpiExtracted: 300,
          };
        }
      }
    }

    // Case 5: Single-card fallback -> crop authentic Front card + standard NIMC Disclaimer Back
    const singleClean = trimCanvasWhitespace(
      cropCanvasRegion(page1Canvas, minX, cardBand.y0, blockW, blockH, false),
      1
    );
    const backUrl = createStandardNimcDisclaimerBack();
    return {
      frontDataUrl: singleClean.toDataURL('image/png'),
      backUprightDataUrl: backUrl,
      backRawDataUrl: backUrl,
      backWasInverted: false,
      layoutDetected: 'single_card',
      dpiExtracted: 300,
    };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Extracts untouched Front & Back (or single Front) card artwork from an uploaded
 * PNG / JPG / WEBP image file without altering colors, text, or image content.
 */
export async function extractFrontBackFromImageDataUrl(
  imageDataUrl: string,
  mode: 'auto' | 'front_only' = 'auto'
): Promise<ExtractedCardArtwork> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = (err) => reject(err);
    el.src = imageDataUrl;
  });

  // Cap canvas dimensions safely while keeping crisp 300+ DPI quality
  const maxDim = 2800;
  const scale = Math.min(1, maxDim / Math.max(1, img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  if (mode === 'front_only') {
    const clean = trimCanvasWhitespace(canvas, 0);
    return {
      frontDataUrl: clean.toDataURL('image/png'),
      backUprightDataUrl: '',
      backRawDataUrl: '',
      backWasInverted: false,
      layoutDetected: 'single_card',
      dpiExtracted: 300,
    };
  }

  const imgData = ctx.getImageData(0, 0, w, h).data;

  // 1. Check for two distinct CR80 cards stacked vertically
  const { bands: tightBands } = detectVerticalBands(imgData, w, h, 0.02);
  const cr80CandidateBands = tightBands.filter((b) => {
    const aspect = b.width / Math.max(1, b.height);
    return b.height >= h * 0.14 && b.width >= w * 0.34 && aspect >= 1.25 && aspect <= 1.98;
  });

  if (cr80CandidateBands.length >= 2) {
    const topTwo = [...cr80CandidateBands]
      .sort((a, b) => b.inkSum - a.inkSum)
      .slice(0, 2)
      .sort((a, b) => a.y0 - b.y0);

    const frontBand = topTwo[0];
    const backBand = topTwo[1];

    const frontClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, frontBand.minX, frontBand.y0, frontBand.width, frontBand.height, false),
      0
    );
    const backRawClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, backBand.minX, backBand.y0, backBand.width, backBand.height, false),
      0
    );
    const backFlippedClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, backBand.minX, backBand.y0, backBand.width, backBand.height, true),
      0
    );

    return {
      frontDataUrl: frontClean.toDataURL('image/png'),
      backUprightDataUrl: backRawClean.toDataURL('image/png'),
      backRawDataUrl: backFlippedClean.toDataURL('image/png'),
      backWasInverted: false,
      layoutDetected: 'stacked_separated',
      dpiExtracted: 300,
    };
  }

  // 2. Check for unified stacked fold slip OR side-by-side Front + Back
  const { rowInkCounts, bands } = detectVerticalBands(imgData, w, h, 0.032);
  const cardBand =
    bands.filter((b) => b.height >= h * 0.14).sort((a, b) => b.height - a.height)[0] || {
      y0: 0,
      y1: h - 1,
      minX: 0,
      maxX: w - 1,
      width: w,
      height: h,
      inkSum: 1,
    };

  const { minX, maxX, colInkCounts } = measureHorizontalBounds(imgData, w, cardBand.y0, cardBand.y1);
  const blockW = maxX - minX + 1;
  const blockH = cardBand.y1 - cardBand.y0 + 1;
  const aspectHOverW = blockH / Math.max(1, blockW);
  const aspectWOverH = blockW / Math.max(1, blockH);

  // Stacked fold slip (Front top, Back bottom inverted 180°)
  if (aspectHOverW >= 0.96 && aspectHOverW <= 1.68) {
    const midTarget = cardBand.y0 + Math.round(blockH * 0.5);
    const searchRadius = Math.max(5, Math.round(blockH * 0.032));
    let splitY = midTarget;
    let lowestScore = Number.POSITIVE_INFINITY;
    for (let y = midTarget - searchRadius; y <= midTarget + searchRadius; y += 1) {
      if (y > cardBand.y0 + 24 && y < cardBand.y1 - 24) {
        const score = rowInkCounts[y] + Math.abs(y - midTarget) * 0.55;
        if (score < lowestScore) {
          lowestScore = score;
          splitY = y;
        }
      }
    }

    const creaseGap = 1;
    const frontClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, minX, cardBand.y0, blockW, Math.max(20, splitY - cardBand.y0 - creaseGap), false),
      0
    );
    const backRawClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, minX, splitY + creaseGap, blockW, Math.max(20, cardBand.y1 - splitY - creaseGap), false),
      0
    );
    const backUprightClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, minX, splitY + creaseGap, blockW, Math.max(20, cardBand.y1 - splitY - creaseGap), true),
      0
    );

    return {
      frontDataUrl: frontClean.toDataURL('image/png'),
      backUprightDataUrl: backUprightClean.toDataURL('image/png'),
      backRawDataUrl: backRawClean.toDataURL('image/png'),
      backWasInverted: true,
      layoutDetected: 'stacked',
      dpiExtracted: 300,
    };
  }

  // Side-by-side Front (left) + Back (right)
  if (aspectWOverH >= 2.2) {
    const midXTarget = minX + Math.round(blockW / 2);
    const xSearchRadius = Math.max(6, Math.round(blockW * 0.05));
    let splitX = midXTarget;
    let lowestColScore = Number.POSITIVE_INFINITY;
    for (let x = midXTarget - xSearchRadius; x <= midXTarget + xSearchRadius; x += 1) {
      if (x > minX + 20 && x < maxX - 20) {
        const score = colInkCounts[x] + Math.abs(x - midXTarget) * 0.4;
        if (score < lowestColScore) {
          lowestColScore = score;
          splitX = x;
        }
      }
    }

    const frontClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, minX, cardBand.y0, splitX - minX, blockH, false),
      0
    );
    const backClean = trimCanvasWhitespace(
      cropCanvasRegion(canvas, splitX, cardBand.y0, maxX - splitX, blockH, false),
      0
    );
    const backFlipped = trimCanvasWhitespace(
      cropCanvasRegion(canvas, splitX, cardBand.y0, maxX - splitX, blockH, true),
      0
    );

    return {
      frontDataUrl: frontClean.toDataURL('image/png'),
      backUprightDataUrl: backClean.toDataURL('image/png'),
      backRawDataUrl: backFlipped.toDataURL('image/png'),
      backWasInverted: false,
      layoutDetected: 'side_by_side',
      dpiExtracted: 300,
    };
  }

  // Single card image -> keep exact untouched Front image; Back stays empty unless user attaches one
  const singleClean = trimCanvasWhitespace(
    cropCanvasRegion(canvas, minX, cardBand.y0, blockW, blockH, false),
    0
  );
  return {
    frontDataUrl: singleClean.toDataURL('image/png'),
    backUprightDataUrl: '',
    backRawDataUrl: '',
    backWasInverted: false,
    layoutDetected: 'single_card',
    dpiExtracted: 300,
  };
}

const imageBitmapCache = new Map<string, Promise<HTMLImageElement>>();

function loadImageCached(dataUrl: string): Promise<HTMLImageElement> {
  const existing = imageBitmapCache.get(dataUrl);
  if (existing) return existing;
  // Cap cache size cleanly for 100+ card batches to keep browser RAM light
  if (imageBitmapCache.size > 260) {
    const firstKey = imageBitmapCache.keys().next().value;
    if (firstKey) imageBitmapCache.delete(firstKey);
  }
  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      imageBitmapCache.delete(dataUrl);
      reject(err);
    };
    img.src = dataUrl;
  });
  imageBitmapCache.set(dataUrl, promise);
  return promise;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Scales the authentic cropped Front or Back artwork strictly to CR80 (85.6mm × 53.98mm)
 * while preserving exact aspect ratio — never stretching text, portrait photo, or 2D QR barcode.
 */
function buildCardToneFilter(layout: A4LayoutSettings): string {
  const b = Number.isFinite(layout.brightness) ? layout.brightness : 100;
  const c = Number.isFinite(layout.contrast) ? layout.contrast : 100;
  const s = Number.isFinite(layout.saturation) ? layout.saturation : 100;
  if (b === 100 && c === 100 && s === 100) return 'none';
  return `brightness(${b}%) contrast(${c}%) saturate(${s}%)`;
}

function drawCardImageFitted(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  zoom: number,
  cropXPercent: number,
  cropYPercent: number,
  cornerRadiusPx: number,
  toneFilter = 'none'
): void {
  ctx.save();
  drawRoundedRectPath(ctx, dx, dy, dw, dh, cornerRadiusPx);
  ctx.clip();

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(dx, dy, dw, dh);

  const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
  const slotAspect = dw / Math.max(1, dh); // CR80 = 1.5858

  // Strictly preserve true aspect ratio so portrait photos, typography, and 2D barcodes are NEVER distorted
  let baseW = dw;
  let baseH = dh;
  if (Math.abs(imgAspect - slotAspect) > 0.015) {
    if (imgAspect > slotAspect) {
      baseW = dw;
      baseH = dw / imgAspect;
    } else {
      baseH = dh;
      baseW = dh * imgAspect;
    }
  } else if (Math.abs(imgAspect - CR80_TARGET_ASPECT) <= 0.015) {
    baseW = dw;
    baseH = dh;
  }

  const drawW = baseW * zoom;
  const drawH = baseH * zoom;
  const shiftX = (cropXPercent / 100) * dw;
  const shiftY = (cropYPercent / 100) * dh;
  const drawX = dx + (dw - drawW) / 2 + shiftX;
  const drawY = dy + (dh - drawH) / 2 + shiftY;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (toneFilter !== 'none' && 'filter' in ctx) {
    ctx.filter = toneFilter;
  }
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
  if ('filter' in ctx) {
    ctx.filter = 'none';
  }
  ctx.restore();
}

function drawCropAndCutMarks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  pxPerMm: number,
  cornerRadiusPx: number
): void {
  ctx.save();

  // Subtle dashed cut border around CR80 card
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.55)';
  ctx.lineWidth = Math.max(1, pxPerMm * 0.22);
  ctx.setLineDash([pxPerMm * 1.4, pxPerMm * 1.1]);
  drawRoundedRectPath(ctx, x, y, w, h, cornerRadiusPx);
  ctx.stroke();

  // Precision corner crop ticks outside the card
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.72)';
  ctx.lineWidth = Math.max(1, pxPerMm * 0.24);
  const tickLen = pxPerMm * 2.2;
  const tickGap = pxPerMm * 0.7;

  const corners: Array<[number, number, number, number]> = [
    [x, y, -1, -1],
    [x + w, y, 1, -1],
    [x, y + h, -1, 1],
    [x + w, y + h, 1, 1],
  ];

  for (const [cx, cy, dirX, dirY] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + dirX * tickGap, cy);
    ctx.lineTo(cx + dirX * (tickGap + tickLen), cy);
    ctx.moveTo(cx, cy + dirY * tickGap);
    ctx.lineTo(cx, cy + dirY * (tickGap + tickLen));
    ctx.stroke();
  }

  ctx.restore();
}

export async function renderA4SheetToCanvas(
  canvas: HTMLCanvasElement,
  pageSlots: A4CardRenderSlot[],
  layout: A4LayoutSettings,
  options: {
    dpi: number;
    forExport?: boolean;
    pageNumber?: number;
  }
): Promise<void> {
  const pxPerMm = options.dpi / 25.4;
  const widthPx = Math.round(A4_WIDTH_MM * pxPerMm);
  const heightPx = Math.round(A4_HEIGHT_MM * pxPerMm);

  if (canvas.width !== widthPx) canvas.width = widthPx;
  if (canvas.height !== heightPx) canvas.height = heightPx;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const slotRects = computeA4SlotRectsMm(layout);
  const cornerRadiusPx = 2.4 * pxPerMm;

  const loadedEntries = await Promise.all(
    slotRects.map(async (rect, idx) => {
      const slot = pageSlots[idx];
      if (!slot?.artwork) return { rect, slot, frontImg: null, backImg: null };

      const shouldUseUprightBack =
        slot.flipBackOverride !== undefined ? slot.flipBackOverride : layout.autoFlipBack180;
      const backSrc = shouldUseUprightBack
        ? slot.artwork.backUprightDataUrl
        : slot.artwork.backRawDataUrl;

      try {
        const frontImg = slot.artwork.frontDataUrl
          ? await loadImageCached(slot.artwork.frontDataUrl)
          : null;
        const backImg = backSrc ? await loadImageCached(backSrc) : null;
        return { rect, slot, frontImg, backImg };
      } catch {
        return { rect, slot, frontImg: null, backImg: null };
      }
    })
  );

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, widthPx, heightPx);

  // Mirror horizontally for PVC heat-transfer / sublimation printing
  if (layout.mirrorPrint) {
    ctx.translate(widthPx, 0);
    ctx.scale(-1, 1);
  }

  for (const entry of loadedEntries) {
    const { rect, slot, frontImg, backImg } = entry;
    const fx = rect.front.x * pxPerMm;
    const fy = rect.front.y * pxPerMm;
    const fw = rect.front.w * pxPerMm;
    const fh = rect.front.h * pxPerMm;

    const bx = rect.back.x * pxPerMm;
    const by = rect.back.y * pxPerMm;
    const bw = rect.back.w * pxPerMm;
    const bh = rect.back.h * pxPerMm;

    if (frontImg) {
      const frontZoom = (slot?.frontZoomOverride ?? 1) * layout.frontZoom;
      const backZoom = (slot?.backZoomOverride ?? 1) * layout.backZoom;
      const toneFilter = buildCardToneFilter(layout);

      drawCardImageFitted(
        ctx,
        frontImg,
        fx,
        fy,
        fw,
        fh,
        frontZoom,
        layout.frontCropX,
        layout.frontCropY,
        cornerRadiusPx,
        toneFilter
      );

      if (layout.showCutMarks) {
        drawCropAndCutMarks(ctx, fx, fy, fw, fh, pxPerMm, cornerRadiusPx);
      }

      if (backImg) {
        drawCardImageFitted(
          ctx,
          backImg,
          bx,
          by,
          bw,
          bh,
          backZoom,
          layout.backCropX,
          layout.backCropY,
          cornerRadiusPx,
          toneFilter
        );
        if (layout.showCutMarks) {
          drawCropAndCutMarks(ctx, bx, by, bw, bh, pxPerMm, cornerRadiusPx);
        }
      } else if (!options.forExport) {
        ctx.save();
        drawRoundedRectPath(ctx, bx, by, bw, bh, cornerRadiusPx);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = Math.max(1, pxPerMm * 0.24);
        ctx.setLineDash([pxPerMm * 1.4, pxPerMm * 1.1]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'center';
        ctx.font = `600 ${Math.round(2.4 * pxPerMm)}px "Inter", Arial, sans-serif`;
        ctx.fillText('OPTIONAL BACK SIDE', bx + bw / 2, by + bh / 2);
        ctx.restore();
      }
    } else if (!options.forExport) {
      const slotNum = (slot?.slotIndex ?? rect.rowIndex) + 1;

      const drawEmptyBox = (x: number, y: number, w: number, h: number, title: string, sub: string) => {
        ctx.save();
        drawRoundedRectPath(ctx, x, y, w, h, cornerRadiusPx);
        ctx.fillStyle = '#F8FAFC';
        ctx.fill();
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = Math.max(1, pxPerMm * 0.28);
        ctx.setLineDash([pxPerMm * 1.5, pxPerMm * 1.2]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#334155';
        ctx.textAlign = 'center';
        ctx.font = `700 ${Math.round(3.0 * pxPerMm)}px "Inter", Arial, sans-serif`;
        ctx.fillText(title, x + w / 2, y + h / 2 - 1.2 * pxPerMm);

        ctx.fillStyle = '#64748B';
        ctx.font = `500 ${Math.round(2.3 * pxPerMm)}px "Inter", Arial, sans-serif`;
        ctx.fillText(sub, x + w / 2, y + h / 2 + 3.2 * pxPerMm);
        ctx.restore();
      };

      drawEmptyBox(
        fx,
        fy,
        fw,
        fh,
        `CARD ${slotNum} · FRONT (CR80)`,
        '85.6mm × 53.98mm · Premium Slip Auto-Crop'
      );
      drawEmptyBox(
        bx,
        by,
        bw,
        bh,
        `CARD ${slotNum} · BACK (QR / DISCLAIMER)`,
        'Extracted at 300 DPI from 3X Hub PDF'
      );
    }
  }

  if (!options.forExport) {
    ctx.fillStyle = '#94A3B8';
    ctx.textAlign = 'center';
    ctx.font = `600 ${Math.round(2.1 * pxPerMm)}px "Inter", Arial, sans-serif`;
    const mirrorTag = layout.mirrorPrint ? ' · MIRROR PRINT ON' : '';
    ctx.fillText(
      `3X HUB A4 5-CARD PLASTIC ID SHEET (210mm × 297mm · CR80 85.6×53.98mm · PAGE ${options.pageNumber ?? 1}${mirrorTag})`,
      widthPx / 2,
      heightPx - 2.2 * pxPerMm
    );
  }

  ctx.restore();
}

async function buildMultiPageA4PdfDocument(
  allSlots: A4CardRenderSlot[],
  layout: A4LayoutSettings,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<{ pdf: jsPDF; renderedPages: number }> {
  const totalRawPages = Math.max(1, Math.ceil(allSlots.length / CARDS_PER_A4_PAGE));
  const populatedPageIndices: number[] = [];
  for (let p = 0; p < totalRawPages; p += 1) {
    const slice = allSlots.slice(p * CARDS_PER_A4_PAGE, (p + 1) * CARDS_PER_A4_PAGE);
    if (slice.some((s) => Boolean(s.artwork))) {
      populatedPageIndices.push(p);
    }
  }

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [A4_WIDTH_MM, A4_HEIGHT_MM],
    compress: true,
  });

  if (populatedPageIndices.length === 0) {
    return { pdf, renderedPages: 0 };
  }

  const offscreen = document.createElement('canvas');
  let renderedPages = 0;

  for (let i = 0; i < populatedPageIndices.length; i += 1) {
    const p = populatedPageIndices[i];
    const pageSlots = allSlots.slice(p * CARDS_PER_A4_PAGE, (p + 1) * CARDS_PER_A4_PAGE);

    onProgress?.(i + 1, populatedPageIndices.length);

    await renderA4SheetToCanvas(offscreen, pageSlots, layout, {
      dpi: 300,
      forExport: true,
      pageNumber: i + 1,
    });

    const pageImgData = offscreen.toDataURL('image/jpeg', 0.96);
    if (renderedPages > 0) {
      pdf.addPage([A4_WIDTH_MM, A4_HEIGHT_MM], 'portrait');
    }
    pdf.addImage(pageImgData, 'JPEG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
    renderedPages += 1;

    // Yield briefly to keep UI responsive when exporting 20+ A4 pages (100+ cards)
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }

  return { pdf, renderedPages };
}

export async function exportA4SheetPdfWithBlob(
  allSlots: A4CardRenderSlot[],
  layout: A4LayoutSettings,
  filename = '3X-Hub-A4-Plastic-ID-Cards.pdf',
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<{ renderedPages: number; blob: Blob | null; filename: string }> {
  const { pdf, renderedPages } = await buildMultiPageA4PdfDocument(allSlots, layout, onProgress);
  if (renderedPages === 0) return { renderedPages: 0, blob: null, filename };
  const blob = pdf.output('blob');
  pdf.save(filename);
  return { renderedPages, blob, filename };
}

export async function exportA4SheetPdf(
  allSlots: A4CardRenderSlot[],
  layout: A4LayoutSettings,
  filename = '3X-Hub-A4-Plastic-ID-Cards.pdf',
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<number> {
  const { renderedPages } = await exportA4SheetPdfWithBlob(allSlots, layout, filename, onProgress);
  return renderedPages;
}

/**
 * Prints all populated 300-DPI A4 sheets cleanly via a sandboxed PDF Blob iframe
 * (safe for 20+ pages / 100+ cards and zero HTML string injection).
 */
export async function printA4SheetPages(
  allSlots: A4CardRenderSlot[],
  layout: A4LayoutSettings,
  onProgress?: (currentPage: number, totalPages: number) => void
): Promise<void> {
  const { pdf, renderedPages } = await buildMultiPageA4PdfDocument(allSlots, layout, onProgress);
  if (renderedPages === 0) return;

  const blob = pdf.output('blob');
  const blobUrl = URL.createObjectURL(blob);

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = blobUrl;
  document.body.appendChild(iframe);

  const cleanup = () => {
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      URL.revokeObjectURL(blobUrl);
    }, 60000);
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      cleanup();
    }
  };
}
